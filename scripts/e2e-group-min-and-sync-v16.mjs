import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://imelwjktszvsyaxvuryq.supabase.co';
const SUPABASE_KEY = 'sb_publishable_jAfZXk-ZdDRjdogwhS3wQg_3auUnjCs';

const createdRooms = [];
const results = [];

function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} | ${name} — ${detail}`);
  if (!pass) throw new Error(`E2E check failed: ${name} (${detail})`);
}

function makeClient() {
  return createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

const pool = [];
async function playerSession(idx) {
  if (pool[idx]) return pool[idx];
  const client = makeClient();
  for (let i = 0; i < 3; i++) {
    const { data, error } = await client.auth.signInAnonymously();
    if (!error && data.user) {
      pool[idx] = { client, uid: data.user.id };
      return pool[idx];
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  throw new Error('Anonymous sign-in failed for player ' + idx);
}

function offer(playerId, tag) {
  const id = `v16-${tag}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    player_id: playerId,
    mission_id: id,
    mission_family: `fam-${id}`,
    mission_text: {
      he: `משימת בדיקה ${id}`,
      en: `Test mission ${id}`,
      difficulty: 'easy',
      concept: false,
      kind: 'self',
      targetId: null,
    },
    status: 'active',
  };
}

async function getRoomState(client, roomId) {
  const [{ data: room }, { data: missions }, { data: players }] = await Promise.all([
    client.from('rooms').select('id, code, status, game_mode').eq('id', roomId).single(),
    client.from('room_missions').select('id, player_id, status').eq('room_id', roomId),
    client.from('room_players').select('id, display_name, is_host, ready').eq('room_id', roomId),
  ]);
  return { room, missions: missions ?? [], players: players ?? [] };
}

async function run() {
  const p1 = await playerSession(0);
  const p2 = await playerSession(1);
  const p3 = await playerSession(2);

  // =========================================================================
  // 1. GROUP MODE: 1 player -> 2 ready players -> 3 players (3rd unready) -> 3 ready players
  // =========================================================================
  const groupCode = String(Math.floor(800000 + Math.random() * 190000));
  const { data: gRoom, error: gRoomErr } = await p1.client
    .from('rooms')
    .insert({ code: groupCode, concept_text: '', spice_level: 'friends', language: 'he', vip_ad_free: false, game_mode: 'group' })
    .select('*')
    .single();
  if (gRoomErr) throw gRoomErr;
  createdRooms.push({ id: gRoom.id, client: p1.client });

  const { data: gp1, error: gp1Err } = await p1.client
    .from('room_players')
    .insert({ room_id: gRoom.id, display_name: 'QA-Host', plan: 'free', player_type: 'adult', avatar: '🦊' })
    .select('*')
    .single();
  if (gp1Err) throw gp1Err;
  record('Group 1P host auto-ready', gp1.is_host === true && gp1.ready === true, `is_host=${gp1.is_host}, ready=${gp1.ready}`);

  // Attempt start with 1 player
  const start1 = await p1.client.from('rooms').update({ status: 'playing' }).eq('id', gRoom.id);
  const fill1 = await p1.client.rpc('fill_room_missions', { p_room_id: gRoom.id, p_offers: [offer(gp1.id, 'g1')] });
  const state1 = await getRoomState(p1.client, gRoom.id);
  record(
    'Group 1P blocked on server',
    Boolean(start1.error) && Boolean(fill1.error) && state1.room.status === 'lobby' && state1.missions.length === 0,
    `startErr=${start1.error?.message?.slice(0, 48)} | status=${state1.room.status} | missions=${state1.missions.length}`,
  );

  // Player 2 joins (must default ready=false) and marks ready=true
  const { data: gp2, error: gp2Err } = await p2.client
    .from('room_players')
    .insert({ room_id: gRoom.id, display_name: 'QA-Web2', plan: 'free', player_type: 'adult', avatar: '🦉' })
    .select('*')
    .single();
  if (gp2Err) throw gp2Err;
  record('Group guest starts unready', gp2.ready === false, `ready=${gp2.ready}`);

  const ready2 = await p2.client.from('room_players').update({ ready: true }).eq('id', gp2.id);
  if (ready2.error) throw ready2.error;

  // Attempt start with 2 ready players (reproduces QA room 206457)
  const start2 = await p1.client.from('rooms').update({ status: 'playing' }).eq('id', gRoom.id);
  const fill2 = await p1.client.rpc('fill_room_missions', { p_room_id: gRoom.id, p_offers: [offer(gp1.id, 'g2a'), offer(gp2.id, 'g2b')] });
  const state2 = await getRoomState(p1.client, gRoom.id);
  record(
    'Group 2P ready blocked on server',
    Boolean(start2.error) && Boolean(fill2.error) && state2.room.status === 'lobby' && state2.missions.length === 0,
    `startErr=${start2.error?.message?.slice(0, 48)} | status=${state2.room.status} | missions=${state2.missions.length}`,
  );

  // Player 3 joins (unready) -> attempt start must fail with players_not_ready
  const { data: gp3, error: gp3Err } = await p3.client
    .from('room_players')
    .insert({ room_id: gRoom.id, display_name: 'QA-Web3', plan: 'free', player_type: 'adult', avatar: '🐼' })
    .select('*')
    .single();
  if (gp3Err) throw gp3Err;
  const start3Unready = await p1.client.from('rooms').update({ status: 'playing' }).eq('id', gRoom.id);
  const fill3Unready = await p1.client.rpc('fill_room_missions', {
    p_room_id: gRoom.id,
    p_offers: [offer(gp1.id, 'g3a'), offer(gp2.id, 'g3b'), offer(gp3.id, 'g3c')],
  });
  const state3Unready = await getRoomState(p1.client, gRoom.id);
  record(
    'Group 3P with 3rd unready blocked on server',
    Boolean(start3Unready.error) &&
      /players_not_ready/.test(start3Unready.error.message) &&
      Boolean(fill3Unready.error) &&
      state3Unready.room.status === 'lobby' &&
      state3Unready.missions.length === 0,
    `startErr=${start3Unready.error?.message?.slice(0, 52)} | status=${state3Unready.room.status} | missions=${state3Unready.missions.length}`,
  );

  // Player 3 marks ready -> 3 ready players -> starts normally!
  const ready3 = await p3.client.from('room_players').update({ ready: true }).eq('id', gp3.id);
  if (ready3.error) throw ready3.error;

  const fill3 = await p1.client.rpc('fill_room_missions', {
    p_room_id: gRoom.id,
    p_offers: [offer(gp1.id, 'ok1'), offer(gp2.id, 'ok2'), offer(gp3.id, 'ok3')],
  });
  const start3 = await p1.client.from('rooms').update({ status: 'playing' }).eq('id', gRoom.id);
  const state3 = await getRoomState(p1.client, gRoom.id);
  record(
    'Group 3P all ready starts normally with 3 missions',
    !fill3.error && !start3.error && state3.room.status === 'playing' && state3.missions.length === 3,
    `status=${state3.room.status} | missions=${state3.missions.length}`,
  );

  // =========================================================================
  // 2. BACKGROUNDED WEB TAB SIMULATION (Player 2 had no live WS during start)
  //    Simulates visibilitychange/focus/SUBSCRIBED immediate pull('play')
  // =========================================================================
  const p2Pull = await getRoomState(p2.client, gRoom.id);
  const p2OwnMission = p2Pull.missions.find((m) => m.player_id === gp2.id && m.status === 'active');
  record(
    'Backgrounded Web client foreground-pull transitions to playing with own mission',
    p2Pull.room.status === 'playing' && Boolean(p2OwnMission),
    `status=${p2Pull.room.status} | ownMissionId=${p2OwnMission?.id}`,
  );

  // =========================================================================
  // 3. COUPLE MODE: 2 players -> auto-ready -> starts normally with 2 missions
  // =========================================================================
  const coupleCode = String(Math.floor(800000 + Math.random() * 190000));
  const { data: cRoom, error: cRoomErr } = await p1.client
    .from('rooms')
    .insert({ code: coupleCode, concept_text: '', spice_level: 'friends', language: 'he', vip_ad_free: false, game_mode: 'couple' })
    .select('*')
    .single();
  if (cRoomErr) throw cRoomErr;
  createdRooms.push({ id: cRoom.id, client: p1.client });

  const { data: cp1, error: cp1Err } = await p1.client
    .from('room_players')
    .insert({ room_id: cRoom.id, display_name: 'QA-Couple1', plan: 'free', player_type: 'adult', avatar: '🦊' })
    .select('*')
    .single();
  if (cp1Err) throw cp1Err;

  // Couple with 1 player must still be blocked
  const cStart1 = await p1.client.from('rooms').update({ status: 'playing' }).eq('id', cRoom.id);
  record('Couple 1P blocked on server', Boolean(cStart1.error), `err=${cStart1.error?.message?.slice(0, 48)}`);

  const { data: cp2, error: cp2Err } = await p2.client
    .from('room_players')
    .insert({ room_id: cRoom.id, display_name: 'QA-Couple2', plan: 'free', player_type: 'adult', avatar: '🦉' })
    .select('*')
    .single();
  if (cp2Err) throw cp2Err;
  record('Couple 2P both auto-ready', cp1.ready === true && cp2.ready === true, `p1=${cp1.ready}, p2=${cp2.ready}`);

  const cFill = await p1.client.rpc('fill_room_missions', {
    p_room_id: cRoom.id,
    p_offers: [offer(cp1.id, 'c1'), offer(cp2.id, 'c2')],
  });
  const cStart2 = await p1.client.from('rooms').update({ status: 'playing' }).eq('id', cRoom.id);
  const cState = await getRoomState(p1.client, cRoom.id);
  record(
    'Couple 2P starts normally with 2 missions',
    !cFill.error && !cStart2.error && cState.room.status === 'playing' && cState.missions.length === 2,
    `status=${cState.room.status} | missions=${cState.missions.length}`,
  );

  console.log(`\nALL ${results.length}/${results.length} LIVE SUPABASE E2E CHECKS PASSED!`);
}

try {
  await run();
} finally {
  for (const { id, client } of createdRooms) {
    await client.from('rooms').delete().eq('id', id);
  }
  console.log(`Cleaned up ${createdRooms.length} temporary test rooms.`);
}
