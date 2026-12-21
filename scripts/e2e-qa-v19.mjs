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
  const id = `v19-${tag}-${Math.random().toString(36).slice(2, 8)}`;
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
    .insert({ room_id: room.id, display_name: hostName, plan: 'free', player_type: 'adult', avatar: '🦁' })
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
  if (error) throw new Error(`join room failed: ${error.message}`);
  return p;
}

async function setReady(client, playerId, ready) {
  const { error } = await client.from('room_players').update({ ready }).eq('id', playerId);
  if (error) throw new Error(`setReady failed: ${error.message}`);
}

async function cleanup() {
  for (const { id, hostClient } of createdRooms) {
    try {
      await hostClient.from('rooms').delete().eq('id', id);
    } catch {
      // best effort
    }
  }
}

async function run() {
  const [s0, s1, s2, s3] = await Promise.all([
    playerSession(0),
    playerSession(1),
    playerSession(2),
    playerSession(3),
  ]);

  // =========================================================================
  // SCENARIO 1: Bug 1 (room 425952) — 4-player group voting 3/3 + "עלו עליו"
  // =========================================================================
  console.log('\n=== Scenario 1: Group 4-player voting 3/3 with "עלו עליו" on last mission ===');
  const { room: gRoom, host: gHost } = await createTestRoom(s0.client, 'group', 'חן');
  const gP2 = await joinTestRoom(s1.client, gRoom.id, 'בדיקה2');

  // Regression check: 2 players both ready must be blocked
  await setReady(s0.client, gHost.id, true);
  await setReady(s1.client, gP2.id, true);
  const { error: block2Err } = await s0.client.rpc('start_room_game', {
    p_room_id: gRoom.id,
    p_offers: [offer(gHost.id, 'b2-0'), offer(gP2.id, 'b2-1')],
  });
  record('group-block-2-players', Boolean(block2Err), block2Err ? block2Err.message : 'unexpectedly started');

  const gP3 = await joinTestRoom(s2.client, gRoom.id, 'QA-Dot');
  const gP4 = await joinTestRoom(s3.client, gRoom.id, 'בדיקה 1');

  // Regression check: 2 of 4 ready must be blocked
  const { error: blockPartialErr } = await s0.client.rpc('start_room_game', {
    p_room_id: gRoom.id,
    p_offers: [offer(gHost.id, 'bp-0'), offer(gP2.id, 'bp-1'), offer(gP3.id, 'bp-2'), offer(gP4.id, 'bp-3')],
  });
  record('group-block-2-of-4-ready', Boolean(blockPartialErr), blockPartialErr ? blockPartialErr.message : 'unexpectedly started');

  // 4 of 4 ready -> start game
  await setReady(s2.client, gP3.id, true);
  await setReady(s3.client, gP4.id, true);
  const { error: startErr } = await s0.client.rpc('start_room_game', {
    p_room_id: gRoom.id,
    p_offers: [
      offer(gHost.id, 'g-h1', 'easy'),
      offer(gP2.id, 'g-p2', 'easy'),
      offer(gP3.id, 'g-p3', 'easy'),
      offer(gP4.id, 'g-p4-m1', 'medium'),
    ],
  });
  record('group-start-4-of-4', !startErr, startErr ? startErr.message : 'started cleanly');

  const { data: initMissions } = await s0.client
    .from('room_missions')
    .select('id, player_id, status')
    .eq('room_id', gRoom.id)
    .eq('status', 'active');
  const hostM1 = initMissions.find((m) => m.player_id === gHost.id);
  const p4M1 = initMissions.find((m) => m.player_id === gP4.id);

  // Mission 1: Host completes easy (+1), P2 submits wrong guess
  const { error: c1Err } = await s0.client.rpc('complete_mission', {
    p_room_id: gRoom.id,
    p_mission_id: hostM1.id,
    p_client_action_id: `v19-c1-${Date.now()}`,
    p_offers: [offer(gHost.id, 'g-h2', 'easy')],
  });
  record('group-m1-complete', !c1Err, c1Err ? c1Err.message : 'host completed m1');

  const { data: guess1Id, error: g1Err } = await s1.client.rpc('submit_group_guess', {
    p_room_id: gRoom.id,
    p_suspect_id: gP4.id,
    p_who: 'בדיקה 1',
    p_what: 'wrong guess on m1',
    p_mission_id: hostM1.id,
  });
  record('group-wrong-guess-m1', !g1Err && Boolean(guess1Id), g1Err ? g1Err.message : `vote ${guess1Id}`);

  // Mission 2: P4 completes medium (+2), P2 submits right guess
  const { data: c2Data, error: c2Err } = await s3.client.rpc('complete_mission', {
    p_room_id: gRoom.id,
    p_mission_id: p4M1.id,
    p_client_action_id: `v19-c2-${Date.now()}`,
    p_offers: [offer(gP4.id, 'g-p4-m2', 'medium')],
  });
  record('group-m2-complete', !c2Err && Boolean(c2Data?.next_mission?.id), c2Err ? c2Err.message : 'p4 completed m2');

  const { data: guess2Id, error: g2Err } = await s1.client.rpc('submit_group_guess', {
    p_room_id: gRoom.id,
    p_suspect_id: gP4.id,
    p_who: 'בדיקה 1',
    p_what: 'right guess on m2',
    p_mission_id: p4M1.id,
  });
  record('group-right-guess-m2', !g2Err && Boolean(guess2Id), g2Err ? g2Err.message : `vote ${guess2Id}`);

  // Mission 3: P4 completes second medium (+2), Host (Android) submits right guess
  const p4M2Id = c2Data.next_mission.id;
  const { error: c3Err } = await s3.client.rpc('complete_mission', {
    p_room_id: gRoom.id,
    p_mission_id: p4M2Id,
    p_client_action_id: `v19-c3-${Date.now()}`,
    p_offers: [offer(gP4.id, 'g-p4-m3', 'easy')],
  });
  record('group-m3-complete', !c3Err, c3Err ? c3Err.message : 'p4 completed m3');

  const { data: guess3Id, error: g3Err } = await s0.client.rpc('submit_group_guess', {
    p_room_id: gRoom.id,
    p_suspect_id: gP4.id,
    p_who: 'בדיקה 1',
    p_what: 'right guess on m3 from Android',
    p_mission_id: p4M2Id,
  });
  record('group-right-guess-m3', !g3Err && Boolean(guess3Id), g3Err ? g3Err.message : `vote ${guess3Id}`);

  // Start voting
  const { error: vpErr } = await s0.client.rpc('set_vote_phase', { p_room_id: gRoom.id, p_phase: 'voting' });
  record('group-enter-voting', !vpErr, vpErr ? vpErr.message : 'voting_phase=voting');

  // Item 0: reject wrong guess, all 4 approve
  await s0.client.from('room_catch_votes').update({ status: 'rejected' }).eq('id', guess1Id);
  for (const s of [s0, s1, s2, s3]) {
    const { error } = await s.client.rpc('cast_ballot', { p_room_id: gRoom.id, p_index: 0, p_choice: 'approved' });
    if (error) throw new Error(`item 0 ballot failed: ${error.message}`);
  }

  // Item 1: confirm right guess ("עלו עליו"), all 4 vote
  await s1.client.from('room_catch_votes').update({ status: 'confirmed' }).eq('id', guess2Id);
  for (const s of [s0, s1, s2, s3]) {
    const { error } = await s.client.rpc('cast_ballot', { p_room_id: gRoom.id, p_index: 1, p_choice: 'approved' });
    if (error) throw new Error(`item 1 ballot failed: ${error.message}`);
  }

  // Check we are on item 2 (3 of 3)
  const { data: roomAt2 } = await s0.client.from('rooms').select('voting_index, voting_phase').eq('id', gRoom.id).single();
  record('group-at-item-3-of-3', roomAt2.voting_index === 2 && roomAt2.voting_phase === 'voting', JSON.stringify(roomAt2));

  // Item 2 (last mission): mark "עלו עליו" on Android's right guess
  const { error: mark3Err } = await s0.client.from('room_catch_votes').update({ status: 'confirmed' }).eq('id', guess3Id);
  record('group-mark-caught-item-3', !mark3Err, mark3Err ? mark3Err.message : 'confirmed guess3');

  // Verify voting queue STILL has 3 items (not shrunk) and item 2 is voteable
  const { data: voteMissions } = await s0.client
    .from('room_missions')
    .select('id, status, vote_result')
    .eq('room_id', gRoom.id)
    .in('status', ['completed', 'impossible'])
    .or('vote_result.is.null,vote_result.neq.caught');
  record('group-voting-queue-preserved', voteMissions.length === 3, `voting queue len=${voteMissions.length}`);

  // All 4 players vote "approved" once -> should advance automatically to podium
  for (const s of [s0, s1, s2, s3]) {
    const { error } = await s.client.rpc('cast_ballot', { p_room_id: gRoom.id, p_index: 2, p_choice: 'approved' });
    if (error) throw new Error(`item 2 ballot failed: ${error.message}`);
  }

  const { data: roomAfter3 } = await s0.client.from('rooms').select('status, voting_phase, voting_index').eq('id', gRoom.id).single();
  record(
    'group-auto-advance-podium',
    roomAfter3.status === 'finished' && roomAfter3.voting_phase === 'podium',
    JSON.stringify(roomAfter3),
  );

  // Verify BOTH room_players.score AND get_room_podium match: חן +2, בדיקה2 0, QA-Dot 0, בדיקה 1 -2
  const { data: gPlayers } = await s0.client.from('room_players').select('id, display_name, score').eq('room_id', gRoom.id);
  const { data: gPodium, error: gPodErr } = await s0.client.rpc('get_room_podium', { p_room_id: gRoom.id });
  const liveByName = Object.fromEntries(gPlayers.map((p) => [p.display_name, p.score]));
  const podByName = Object.fromEntries((gPodium?.standings ?? []).map((p) => [p.name, p.score]));
  const expectedGroup = { 'חן': 2, 'בדיקה2': 0, 'QA-Dot': 0, 'בדיקה 1': -2 };
  const groupMatch =
    !gPodErr &&
    Object.entries(expectedGroup).every(([k, v]) => liveByName[k] === v && podByName[k] === v);
  record(
    'group-live-and-podium-scores-match',
    groupMatch,
    `live=${JSON.stringify(liveByName)} podium=${JSON.stringify(podByName)}`,
  );

  // =========================================================================
  // SCENARIO 2: Bug 2 (room 604604) — Couple medium mission + catch + "סיימנו" wait
  // =========================================================================
  console.log('\n=== Scenario 2: Couple medium mission + catch + "סיימנו" waiting live score ===');
  const { room: cRoom, host: cHost } = await createTestRoom(s0.client, 'couple', 'חן');
  const cGuest = await joinTestRoom(s1.client, cRoom.id, 'QA-Dot');
  await setReady(s0.client, cHost.id, true);
  await setReady(s1.client, cGuest.id, true);

  const { error: cStartErr } = await s0.client.rpc('start_room_game', {
    p_room_id: cRoom.id,
    p_offers: [offer(cHost.id, 'c-h1', 'easy'), offer(cGuest.id, 'c-g1', 'medium')],
  });
  record('couple-start', !cStartErr, cStartErr ? cStartErr.message : 'started couple game');

  const { data: cMissions } = await s0.client
    .from('room_missions')
    .select('id, player_id, status')
    .eq('room_id', cRoom.id)
    .eq('status', 'active');
  const guestMed = cMissions.find((m) => m.player_id === cGuest.id);

  // QA-Dot completes medium mission (+2)
  const { data: cComp, error: cCompErr } = await s1.client.rpc('complete_mission', {
    p_room_id: cRoom.id,
    p_mission_id: guestMed.id,
    p_client_action_id: `v19-cc-${Date.now()}`,
    p_offers: [offer(cGuest.id, 'c-g2', 'hard')],
  });
  record('couple-guest-complete-medium', !cCompErr && cComp?.player_score === 2, `score=${cComp?.player_score}`);

  // חן taps "עליתי עליך" targeting the completed mission
  const { data: cVoteId, error: cChalErr } = await s0.client.rpc('couple_challenge', {
    p_room_id: cRoom.id,
    p_mission_id: guestMed.id,
  });
  record('couple-challenge-targets-completed', !cChalErr && Boolean(cVoteId), cChalErr ? cChalErr.message : `vote ${cVoteId}`);

  // QA-Dot confirms "אוי לא, עלו עליי"
  const { error: cVerdErr } = await s1.client.rpc('couple_verdict', {
    p_vote_id: cVoteId,
    p_caught: true,
  });
  record('couple-verdict-caught', !cVerdErr, cVerdErr ? cVerdErr.message : 'verdict confirmed');

  // Verify immediately: QA-Dot=-1, חן=+1, mission vote_result='caught' & awarded=false, next active mission untouched
  const { data: afterCatchPlayers } = await s1.client.from('room_players').select('display_name, score').eq('room_id', cRoom.id);
  const { data: afterCatchMission } = await s1.client.from('room_missions').select('status, awarded, vote_result').eq('id', guestMed.id).single();
  const { data: activeAfterCatch } = await s1.client.from('room_missions').select('id').eq('room_id', cRoom.id).eq('player_id', cGuest.id).eq('status', 'active');
  const catchScores = Object.fromEntries(afterCatchPlayers.map((p) => [p.display_name, p.score]));
  record(
    'couple-score-immediately-after-catch',
    catchScores['QA-Dot'] === -1 && catchScores['חן'] === 1 && afterCatchMission.vote_result === 'caught' && afterCatchMission.awarded === false && activeAfterCatch.length === 1,
    `scores=${JSON.stringify(catchScores)} mission=${JSON.stringify(afterCatchMission)} active=${activeAfterCatch.length}`,
  );

  // חן taps "סיימנו" -> waiting state. Live score MUST stay QA-Dot=-1, חן=+1 (never revert to +2!)
  const { error: hostFinErr } = await s0.client.from('room_players').update({ wants_finish: true }).eq('id', cHost.id);
  record('couple-host-wants-finish', !hostFinErr, hostFinErr ? hostFinErr.message : 'wants_finish=true');

  const { data: waitPlayers } = await s1.client.from('room_players').select('display_name, score, wants_finish').eq('room_id', cRoom.id);
  const { data: waitRoom } = await s1.client.from('rooms').select('status, voting_phase').eq('id', cRoom.id).single();
  const waitScores = Object.fromEntries(waitPlayers.map((p) => [p.display_name, p.score]));
  record(
    'couple-score-stays-minus1-during-finish-wait',
    waitRoom.status === 'playing' && waitScores['QA-Dot'] === -1 && waitScores['חן'] === 1,
    `room=${JSON.stringify(waitRoom)} scores=${JSON.stringify(waitScores)}`,
  );

  // Regression check: host is locked from gameplay actions while waiting
  const { error: lockErr } = await s0.client.rpc('couple_challenge', { p_room_id: cRoom.id });
  record('couple-finish-lock-enforced', Boolean(lockErr), lockErr ? lockErr.message : 'unexpectedly allowed');

  // QA-Dot also taps "סיימנו" -> both move to podium with matching scores (-1 / +1)
  const { error: guestFinErr } = await s1.client.from('room_players').update({ wants_finish: true }).eq('id', cGuest.id);
  record('couple-guest-wants-finish', !guestFinErr, guestFinErr ? guestFinErr.message : 'wants_finish=true');

  const { data: finRoom } = await s1.client.from('rooms').select('status, voting_phase').eq('id', cRoom.id).single();
  const { data: cPodium, error: cPodErr } = await s1.client.rpc('get_room_podium', { p_room_id: cRoom.id });
  const cPodScores = Object.fromEntries((cPodium?.standings ?? []).map((p) => [p.name, p.score]));
  record(
    'couple-podium-matches-live-score',
    !cPodErr && finRoom.status === 'finished' && finRoom.voting_phase === 'podium' && cPodScores['QA-Dot'] === -1 && cPodScores['חן'] === 1,
    `room=${JSON.stringify(finRoom)} podium=${JSON.stringify(cPodScores)}`,
  );

  console.log(`\nALL ${results.length} LIVE E2E CHECKS PASSED!`);
}

run()
  .catch((err) => {
    console.error('E2E FAILED:', err);
    process.exitCode = 1;
  })
  .finally(cleanup);
