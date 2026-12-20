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

function offer(playerId, tag, difficulty = 'easy') {
  const id = `v17-${tag}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    player_id: playerId,
    mission_id: id,
    mission_family: `fam-${id}`,
    mission_text: {
      he: `משימת בדיקה ${id}`,
      en: `Test mission ${id}`,
      difficulty,
      concept: false,
      kind: 'self',
      targetId: null,
    },
    status: 'active',
  };
}

function randomCode() {
  return String(Math.floor(100000 + Math.random() * 899999));
}

async function createTestRoom(hostClient, gameMode, hostName) {
  const code = randomCode();
  const { data: room, error: rErr } = await hostClient
    .from('rooms')
    .insert({ code, concept_text: '', spice_level: 'family', language: 'he', vip_ad_free: false, game_mode: gameMode, status: 'lobby' })
    .select('*')
    .single();
  if (rErr) throw new Error(`create room failed: ${rErr.message}`);
  createdRooms.push({ id: room.id, hostClient });
  const { data: host, error: hErr } = await hostClient
    .from('room_players')
    .insert({ room_id: room.id, display_name: hostName, plan: 'free', player_type: 'adult', avatar: '🦊' })
    .select('*')
    .single();
  if (hErr) throw new Error(`host join failed: ${hErr.message}`);
  return { room, host };
}

async function joinTestRoom(client, roomId, name) {
  const { data: p, error } = await client
    .from('room_players')
    .insert({ room_id: roomId, display_name: name, plan: 'free', player_type: 'adult', avatar: '🐱' })
    .select('*')
    .single();
  if (error) throw new Error(`join failed: ${error.message}`);
  return p;
}

async function main() {
  const [s0, s1, s2, s3] = await Promise.all([
    playerSession(0),
    playerSession(1),
    playerSession(2),
    playerSession(3),
  ]);

  // =========================================================================
  // SCENARIO 1: GROUP LOBBY GATE + COMPLETION ALERT + GUESSES + 2:2 TIE + PODIUM
  // =========================================================================
  const { room: gRoom, host: gHost } = await createTestRoom(s0.client, 'group', 'חן');
  record('G1.1 Host starts ready', gHost.ready === true && gHost.is_host === true, `ready=${gHost.ready}`);

  // 1 player -> blocked
  const start1 = await s0.client.rpc('start_room_game', { p_room_id: gRoom.id, p_offers: [offer(gHost.id, 'g1')] });
  record('G1.2 Group 1 player blocked', Boolean(start1.error), start1.error?.message ?? 'unexpected ok');

  // 2 ready players -> blocked
  const gP2 = await joinTestRoom(s1.client, gRoom.id, 'בדיקה 1');
  record('G1.3 Group guest starts unready', gP2.ready === false, `ready=${gP2.ready}`);
  await s1.client.from('room_players').update({ ready: true }).eq('id', gP2.id);
  const start2 = await s0.client.rpc('start_room_game', { p_room_id: gRoom.id, p_offers: [offer(gHost.id, 'g2a'), offer(gP2.id, 'g2b')] });
  record('G1.4 Group 2 ready players blocked', Boolean(start2.error), start2.error?.message ?? 'unexpected ok');

  // 3 players, 3rd unready -> blocked
  const gP3 = await joinTestRoom(s2.client, gRoom.id, 'בדיקה 2');
  record('G1.5 Group 3rd guest starts unready', gP3.ready === false, `ready=${gP3.ready}`);
  const start3Unready = await s0.client.rpc('start_room_game', { p_room_id: gRoom.id, p_offers: [offer(gHost.id, 'g3a'), offer(gP2.id, 'g3b'), offer(gP3.id, 'g3c')] });
  record('G1.6 Group 3 players with 1 unready blocked', Boolean(start3Unready.error), start3Unready.error?.message ?? 'unexpected ok');

  // 4th player joins & both mark ready -> atomic start succeeds
  const gP4 = await joinTestRoom(s3.client, gRoom.id, 'QA-Dot');
  await s2.client.from('room_players').update({ ready: true }).eq('id', gP3.id);
  await s3.client.from('room_players').update({ ready: true }).eq('id', gP4.id);
  const start4 = await s0.client.rpc('start_room_game', {
    p_room_id: gRoom.id,
    p_offers: [offer(gHost.id, 'g4a'), offer(gP2.id, 'g4b'), offer(gP3.id, 'g4c'), offer(gP4.id, 'g4d')],
  });
  record('G1.7 Group 4 ready players atomic start succeeds', !start4.error && start4.data?.status === 'playing' && start4.data?.missions?.length === 4, `missions=${start4.data?.missions?.length}`);

  // Non-host reads room & own mission
  const { data: gP2Room } = await s1.client.from('rooms').select('status, last_completed_seq').eq('id', gRoom.id).single();
  const { data: gP2Missions } = await s1.client.from('room_missions').select('*').eq('room_id', gRoom.id);
  record('G1.8 Non-host sees playing + own active mission', gP2Room?.status === 'playing' && gP2Missions?.some((m) => m.player_id === gP2.id && m.status === 'active'), `status=${gP2Room?.status}, visibleMissions=${gP2Missions?.length}`);

  // Host completes mission -> non-host sees last_completed_seq=1 & real mission UUID
  const hostActive = start4.data.missions.find((m) => m.player_id === gHost.id);
  const compHost = await s0.client.rpc('complete_mission', {
    p_room_id: gRoom.id,
    p_mission_id: hostActive.id,
    p_client_action_id: `comp-${hostActive.id}`,
    p_offers: [offer(gHost.id, 'g4a-next')],
  });
  record('G2.1 Host complete_mission succeeds', !compHost.error && compHost.data?.ok === true, `next=${Boolean(compHost.data?.next_mission)}`);

  const { data: gRoomAfterComp } = await s1.client.from('rooms').select('last_completed_mission_id, last_completed_by, last_completed_seq').eq('id', gRoom.id).single();
  record(
    'G2.2 Non-host sees completion alert metadata via rooms.last_completed_*',
    gRoomAfterComp?.last_completed_seq === 1 && gRoomAfterComp?.last_completed_mission_id === hostActive.id && gRoomAfterComp?.last_completed_by === gHost.id,
    `seq=${gRoomAfterComp?.last_completed_seq}, by=${gRoomAfterComp?.last_completed_by?.slice(0, 8)}`,
  );

  // Non-host P2 submits RIGHT guess (confirmed -> +1 to P2, -1 to Host) & P3 submits WRONG guess (rejected -> -1 to P3)
  const rightGuess = await s1.client.rpc('submit_group_guess', {
    p_room_id: gRoom.id,
    p_suspect_id: gHost.id,
    p_who: 'חן',
    p_what: 'משימת בדיקה',
    p_mission_id: gRoomAfterComp.last_completed_mission_id,
  });
  record('G2.3 Non-host submits right guess via submit_group_guess', !rightGuess.error && Boolean(rightGuess.data), `voteId=${rightGuess.data}`);

  // Also test fallback with p_mission_id = null (wrong guess by P3)
  const wrongGuess = await s2.client.rpc('submit_group_guess', {
    p_room_id: gRoom.id,
    p_suspect_id: gP4.id,
    p_who: 'QA-Dot',
    p_what: 'ניחוש שגוי',
    p_mission_id: null,
  });
  record('G2.4 Non-host submits wrong guess with null missionId fallback', !wrongGuess.error && Boolean(wrongGuess.data), `voteId=${wrongGuess.data}`);

  // Confirm right guess & reject wrong guess
  await s0.client.from('room_catch_votes').update({ status: 'confirmed' }).eq('id', rightGuess.data);
  await s0.client.from('room_missions').update({ vote_result: 'caught' }).eq('id', hostActive.id);
  await s0.client.from('room_catch_votes').update({ status: 'rejected' }).eq('id', wrongGuess.data);

  // P2 completes a mission (will be approved), P3 completes a mission (will get 2:2 tie -> rejected), P4 skips (-1)
  const p2Active = start4.data.missions.find((m) => m.player_id === gP2.id);
  const p3Active = start4.data.missions.find((m) => m.player_id === gP3.id);
  const p4Active = start4.data.missions.find((m) => m.player_id === gP4.id);
  await s1.client.rpc('complete_mission', { p_room_id: gRoom.id, p_mission_id: p2Active.id, p_client_action_id: `comp-${p2Active.id}`, p_offers: [offer(gP2.id, 'p2n')] });
  await s2.client.rpc('complete_mission', { p_room_id: gRoom.id, p_mission_id: p3Active.id, p_client_action_id: `comp-${p3Active.id}`, p_offers: [offer(gP3.id, 'p3n')] });
  await s3.client.rpc('skip_mission', { p_room_id: gRoom.id, p_mission_id: p4Active.id, p_client_action_id: `skip-${p4Active.id}`, p_offers: [offer(gP4.id, 'p4n')] });

  // Move to summary -> voting -> determine exact sorted index of P2 & P3 completed missions (ordered by resolved_at, id)
  await s0.client.from('rooms').update({ status: 'summary' }).eq('id', gRoom.id);
  await s0.client.rpc('set_vote_phase', { p_room_id: gRoom.id, p_phase: 'voting' });
  const { data: compRows } = await s0.client
    .from('room_missions')
    .select('id, player_id, status, resolved_at, assigned_at')
    .eq('room_id', gRoom.id)
    .in('status', ['completed', 'impossible'])
    .or('vote_result.is.null,vote_result.neq.caught')
    .order('resolved_at', { ascending: true })
    .order('id', { ascending: true });
  const idxP2 = (compRows ?? []).findIndex((m) => m.id === p2Active.id);
  const idxP3 = (compRows ?? []).findIndex((m) => m.id === p3Active.id);
  // Cast ballots: P2 approved (3-1), P3 2:2 tie (rejected -> 0 pts)
  for (let i = 0; i < (compRows ?? []).length; i++) {
    if (i === idxP2) {
      await s0.client.rpc('cast_ballot', { p_room_id: gRoom.id, p_index: i, p_choice: 'approved' });
      await s1.client.rpc('cast_ballot', { p_room_id: gRoom.id, p_index: i, p_choice: 'approved' });
      await s2.client.rpc('cast_ballot', { p_room_id: gRoom.id, p_index: i, p_choice: 'approved' });
      await s3.client.rpc('cast_ballot', { p_room_id: gRoom.id, p_index: i, p_choice: 'rejected' });
    } else if (i === idxP3) {
      await s0.client.rpc('cast_ballot', { p_room_id: gRoom.id, p_index: i, p_choice: 'approved' });
      await s1.client.rpc('cast_ballot', { p_room_id: gRoom.id, p_index: i, p_choice: 'approved' });
      await s2.client.rpc('cast_ballot', { p_room_id: gRoom.id, p_index: i, p_choice: 'rejected' });
      await s3.client.rpc('cast_ballot', { p_room_id: gRoom.id, p_index: i, p_choice: 'rejected' });
    }
    const { data: vr } = await s0.client.from('rooms').select('voting_index, voting_phase').eq('id', gRoom.id).single();
    if (vr?.voting_phase === 'voting' && vr?.voting_index === i) {
      await s0.client.rpc('advance_vote', { p_room_id: gRoom.id });
    }
  }

  const [pod0, pod1] = await Promise.all([
    s0.client.rpc('get_room_podium', { p_room_id: gRoom.id }),
    s1.client.rpc('get_room_podium', { p_room_id: gRoom.id }),
  ]);
  const st0 = pod0.data?.standings ?? [];
  const byId = Object.fromEntries(st0.map((r) => [r.player_id, r]));
  // Expected:
  // Host: caught (-1) => -1
  // P2: 1 approved (+1) + 1 catch (+1) => +2
  // P3: 2:2 tie rejected (0) + 1 wrong guess (-1) => -1
  // P4: 1 skip (-1) => -1
  record(
    'G2.5 Group guesses (right & wrong), 2:2 tie reject, approved +1, skip -1 & podium match',
    JSON.stringify(pod0.data?.standings) === JSON.stringify(pod1.data?.standings) &&
      byId[gHost.id]?.score === -1 &&
      byId[gP2.id]?.score === 2 &&
      byId[gP3.id]?.score === -1 &&
      byId[gP4.id]?.score === -1,
    `host=${byId[gHost.id]?.score}, p2=${byId[gP2.id]?.score}, p3=${byId[gP3.id]?.score}, p4=${byId[gP4.id]?.score}`,
  );

  // =========================================================================
  // SCENARIO 2: COUPLE LOBBY GATE + CATCH LIVE SCORE (+1 / -1) + CLEAN FINISH
  // =========================================================================
  const { room: cRoom, host: cHost } = await createTestRoom(s0.client, 'couple', 'חן');
  const cStart1 = await s0.client.rpc('start_room_game', { p_room_id: cRoom.id, p_offers: [offer(cHost.id, 'c1')] });
  record('C1.1 Couple 1 player blocked', Boolean(cStart1.error), cStart1.error?.message ?? 'unexpected ok');

  const cGuest = await joinTestRoom(s1.client, cRoom.id, 'QA-Dot');
  record('C1.2 Couple guest starts NOT ready (fixes 178792)', cGuest.ready === false, `ready=${cGuest.ready}`);

  const cStartUnready = await s0.client.rpc('start_room_game', { p_room_id: cRoom.id, p_offers: [offer(cHost.id, 'c2a'), offer(cGuest.id, 'c2b')] });
  record('C1.3 Couple start blocked while guest unready', Boolean(cStartUnready.error), cStartUnready.error?.message ?? 'unexpected ok');

  await s1.client.from('room_players').update({ ready: true }).eq('id', cGuest.id);
  const cStartOk = await s0.client.rpc('start_room_game', { p_room_id: cRoom.id, p_offers: [offer(cHost.id, 'c2a'), offer(cGuest.id, 'c2b')] });
  record('C1.4 Couple 2 ready players atomic start succeeds', !cStartOk.error && cStartOk.data?.status === 'playing' && cStartOk.data?.missions?.length === 2, `missions=${cStartOk.data?.missions?.length}`);

  // Catch flow: Host challenges Guest -> Guest confirms caught -> BOTH read +1 / -1 live!
  const chal = await s0.client.rpc('couple_challenge', { p_room_id: cRoom.id });
  record('C3.1 couple_challenge created', !chal.error && Boolean(chal.data), `voteId=${chal.data}`);

  const verd = await s1.client.rpc('couple_verdict', { p_vote_id: chal.data, p_caught: true });
  record('C3.2 couple_verdict(caught=true) succeeds', !verd.error, verd.error?.message ?? 'ok');

  const [{ data: pViewHost }, { data: pViewGuest }] = await Promise.all([
    s0.client.from('room_players').select('id, display_name, score').eq('room_id', cRoom.id),
    s1.client.from('room_players').select('id, display_name, score').eq('room_id', cRoom.id),
  ]);
  const hs = Object.fromEntries((pViewHost ?? []).map((p) => [p.id, p.score]));
  const gs = Object.fromEntries((pViewGuest ?? []).map((p) => [p.id, p.score]));
  record(
    'C3.3 Both screens see identical live score (+1 catcher, -1 caught)',
    hs[cHost.id] === 1 && hs[cGuest.id] === -1 && gs[cHost.id] === 1 && gs[cGuest.id] === -1,
    `hostView=(${hs[cHost.id]},${hs[cGuest.id]}) guestView=(${gs[cHost.id]},${gs[cGuest.id]})`,
  );

  // Host completes 1 easy mission (+1 -> Host score becomes +2)
  const cHostActive = cStartOk.data.missions.find((m) => m.player_id === cHost.id);
  const cComp = await s0.client.rpc('complete_mission', {
    p_room_id: cRoom.id,
    p_mission_id: cHostActive.id,
    p_client_action_id: `ccomp-${cHostActive.id}`,
    p_offers: [offer(cHost.id, 'c2a-next')],
  });
  record('C4.1 Couple complete_mission succeeds', !cComp.error && cComp.data?.player_score === 2, `hostScore=${cComp.data?.player_score}`);

  // Finish step 1: Device 1 sets wants_finish = true -> room stays playing!
  await s0.client.from('room_players').update({ wants_finish: true }).eq('id', cHost.id);
  const { data: cRoomWait } = await s0.client.from('rooms').select('status, voting_phase').eq('id', cRoom.id).single();
  record('C4.2 After 1st finish click, room waits in playing', cRoomWait?.status === 'playing', `status=${cRoomWait?.status}`);

  // Premature status='finished' while only 1 clicked finish -> blocked by guard trigger!
  const premFin = await s0.client.from('rooms').update({ status: 'finished' }).eq('id', cRoom.id);
  record('C4.3 Premature couple finish blocked by server', Boolean(premFin.error), premFin.error?.message ?? 'unexpected ok');

  // Finish step 2: Device 2 sets wants_finish = true -> server auto-transitions to finished/podium!
  await s1.client.from('room_players').update({ wants_finish: true }).eq('id', cGuest.id);
  const { data: cRoomFin } = await s1.client.from('rooms').select('status, voting_phase').eq('id', cRoom.id).single();
  const [cPod0, cPod1] = await Promise.all([
    s0.client.rpc('get_room_podium', { p_room_id: cRoom.id }),
    s1.client.rpc('get_room_podium', { p_room_id: cRoom.id }),
  ]);
  record(
    'C4.4 After 2nd finish click, both reach identical podium without group voting',
    cRoomFin?.status === 'finished' &&
      cRoomFin?.voting_phase === 'podium' &&
      JSON.stringify(cPod0.data?.standings) === JSON.stringify(cPod1.data?.standings),
    `status=${cRoomFin?.status}, phase=${cRoomFin?.voting_phase}, scores=${(cPod0.data?.standings ?? []).map((x) => `${x.name}:${x.score}`).join(',')}`,
  );

  // =========================================================================
  // SCENARIO 3: COUPLE FINISH WITH OPEN IMPOSSIBLE-MISSION REPORT
  // =========================================================================
  const { room: ciRoom, host: ciHost } = await createTestRoom(s0.client, 'couple', 'חן');
  const ciGuest = await joinTestRoom(s1.client, ciRoom.id, 'QA-Dot');
  await s1.client.from('room_players').update({ ready: true }).eq('id', ciGuest.id);
  const ciStart = await s0.client.rpc('start_room_game', { p_room_id: ciRoom.id, p_offers: [offer(ciHost.id, 'ci1'), offer(ciGuest.id, 'ci2')] });
  const ciHostActive = ciStart.data.missions.find((m) => m.player_id === ciHost.id);

  // Host reports impossible mission -> gets replacement mission
  const ciImp = await s0.client.rpc('report_impossible_mission', {
    p_room_id: ciRoom.id,
    p_mission_id: ciHostActive.id,
    p_client_action_id: `imp-${ciHostActive.id}`,
    p_offers: [offer(ciHost.id, 'ci1-rep')],
  });
  record('CI.1 Couple impossible report gives replacement mission', !ciImp.error && Boolean(ciImp.data?.next_mission), `next=${ciImp.data?.next_mission?.id?.slice(0, 8)}`);

  // Both click finish -> room enters voting_phase='voting' (NOT finished!), and Guest CAN read Host's impossible mission!
  await s0.client.from('room_players').update({ wants_finish: true }).eq('id', ciHost.id);
  await s1.client.from('room_players').update({ wants_finish: true }).eq('id', ciGuest.id);
  const { data: ciRoomVote } = await s1.client.from('rooms').select('status, voting_phase').eq('id', ciRoom.id).single();
  const { data: ciGuestVisible } = await s1.client.from('room_missions').select('id, status').eq('room_id', ciRoom.id);
  record(
    'CI.2 Couple finish with open impossible enters voting & reveals impossible mission to partner',
    ciRoomVote?.status === 'playing' &&
      ciRoomVote?.voting_phase === 'voting' &&
      (ciGuestVisible ?? []).some((m) => m.id === ciHostActive.id && m.status === 'impossible'),
    `status=${ciRoomVote?.status}, phase=${ciRoomVote?.voting_phase}`,
  );

  // Guest rejects impossible report -> Host gets -1 penalty & room auto-transitions to finished/podium!
  const settle = await s1.client.rpc('settle_couple_impossible', {
    p_room_id: ciRoom.id,
    p_mission_id: ciHostActive.id,
    p_confirm: false,
  });
  record('CI.3 Partner settles impossible (rejected -> -1 penalty)', !settle.error, settle.error?.message ?? 'ok');

  const { data: ciRoomDone } = await s0.client.from('rooms').select('status, voting_phase').eq('id', ciRoom.id).single();
  const ciPod = await s0.client.rpc('get_room_podium', { p_room_id: ciRoom.id });
  const ciHostRow = (ciPod.data?.standings ?? []).find((r) => r.player_id === ciHost.id);
  record(
    'CI.4 After settling impossible, room finishes with -1 penalty on podium',
    ciRoomDone?.status === 'finished' && ciRoomDone?.voting_phase === 'podium' && ciHostRow?.score === -1,
    `status=${ciRoomDone?.status}, hostScore=${ciHostRow?.score}`,
  );

  console.log(`\nALL ${results.length} LIVE SUPABASE E2E CHECKS PASSED!`);
}

async function cleanup() {
  for (const { id, hostClient } of createdRooms) {
    try {
      await hostClient.from('rooms').delete().eq('id', id);
    } catch {
      /* ignore */
    }
  }
  console.log(`Cleaned up ${createdRooms.length} temporary E2E test rooms.`);
}

main()
  .catch((err) => {
    console.error('E2E FAILED:', err);
    process.exitCode = 1;
  })
  .finally(cleanup);
