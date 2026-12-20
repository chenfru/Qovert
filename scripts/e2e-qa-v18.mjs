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
  const id = `v18-${tag}-${Math.random().toString(36).slice(2, 8)}`;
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
  // SCENARIO 1: GROUP — 2 READY BLOCKED, BUG 1 (WRONG GUESS), BUG 2 (NO DUP),
  //             SKIP REGRESSION, CLOSE/REJOIN REGRESSION
  // =========================================================================
  const { room: gRoom, host: gHost } = await createTestRoom(s0.client, 'group', 'חן');
  const gP2 = await joinTestRoom(s1.client, gRoom.id, 'בדיקה 1');
  await s1.client.from('room_players').update({ ready: true }).eq('id', gP2.id);

  // Regression: Group with 2 ready players MUST be blocked, stay in lobby, 0 missions
  const start2 = await s0.client.rpc('start_room_game', {
    p_room_id: gRoom.id,
    p_offers: [offer(gHost.id, 'g2a'), offer(gP2.id, 'g2b')],
  });
  record('R1.1 Group 2 ready players blocked on server', Boolean(start2.error), start2.error?.message ?? 'unexpected ok');
  const { data: gRoomAfter2 } = await s0.client.from('rooms').select('status').eq('id', gRoom.id).single();
  const { data: gMissionsAfter2 } = await s0.client.from('room_missions').select('id').eq('room_id', gRoom.id);
  record('R1.2 Blocked 2-player group stays in lobby with 0 missions', gRoomAfter2.status === 'lobby' && gMissionsAfter2.length === 0, `status=${gRoomAfter2.status}, missions=${gMissionsAfter2.length}`);

  // Add 3rd & 4th players and start
  const gP3 = await joinTestRoom(s2.client, gRoom.id, 'בדיקה 2');
  const gP4 = await joinTestRoom(s3.client, gRoom.id, 'QA-Dot');
  await s2.client.from('room_players').update({ ready: true }).eq('id', gP3.id);
  await s3.client.from('room_players').update({ ready: true }).eq('id', gP4.id);

  const start4 = await s0.client.rpc('start_room_game', {
    p_room_id: gRoom.id,
    p_offers: [offer(gHost.id, 'g4a'), offer(gP2.id, 'g4b'), offer(gP3.id, 'g4c'), offer(gP4.id, 'g4d')],
  });
  record('G1.3 Group 4/4 ready starts cleanly', !start4.error && start4.data?.ok === true, JSON.stringify(start4.error ?? 'ok'));

  // בדיקה 1 completes mission
  const { data: p2Active } = await s1.client.from('room_missions').select('*').eq('room_id', gRoom.id).eq('player_id', gP2.id).eq('status', 'active').single();
  const compP2 = await s1.client.rpc('complete_mission', {
    p_room_id: gRoom.id,
    p_mission_id: p2Active.id,
    p_client_action_id: `comp-${p2Active.id}`,
    p_offers: [offer(gP2.id, 'g4b-next')],
  });
  record('G1.4 בדיקה 1 completes mission', !compP2.error && compP2.data?.ok === true, JSON.stringify(compP2.error ?? 'ok'));

  // Non-host בדיקה 2 sees rooms.last_completed_mission_id (UUID) and submits WRONG guess on חן
  const { data: roomMeta } = await s2.client.from('rooms').select('last_completed_mission_id, last_completed_seq').eq('id', gRoom.id).single();
  record('G1.5 Non-host sees last_completed_mission_id', roomMeta.last_completed_mission_id === p2Active.id && roomMeta.last_completed_seq === 1, `seq=${roomMeta.last_completed_seq}`);

  const wrongGuess1 = await s2.client.rpc('submit_group_guess', {
    p_room_id: gRoom.id,
    p_suspect_id: gHost.id,
    p_who: 'חן',
    p_what: 'למחוא כפיים',
    p_mission_id: roomMeta.last_completed_mission_id,
  });
  record('Bug1.1 Non-host wrong guess submits cleanly', !wrongGuess1.error && typeof wrongGuess1.data === 'string', String(wrongGuess1.data ?? wrongGuess1.error?.message));

  // Idempotency / Bug 2: submitting the exact same guess again returns the SAME vote ID (no duplicate row)
  const wrongGuessDup = await s2.client.rpc('submit_group_guess', {
    p_room_id: gRoom.id,
    p_suspect_id: gHost.id,
    p_who: 'חן',
    p_what: 'למחוא כפיים',
    p_mission_id: roomMeta.last_completed_mission_id,
  });
  record('Bug2.1 Duplicate guess submission returns same vote ID', !wrongGuessDup.error && wrongGuessDup.data === wrongGuess1.data, `id1=${wrongGuess1.data?.slice(0,8)}, id2=${wrongGuessDup.data?.slice(0,8)}`);

  // Rule wrong guess as rejected -> verify בדיקה 2 gets -1 point
  await s0.client.from('room_catch_votes').update({ status: 'rejected' }).eq('id', wrongGuess1.data);
  await s0.client.rpc('apply_room_scores', { p_room_id: gRoom.id });
  const { data: p3AfterWrong } = await s0.client.from('room_players').select('score').eq('id', gP3.id).single();
  record('Bug1.2 Wrong guess ruled rejected deducts 1 point from guesser', p3AfterWrong.score === -1, `score=${p3AfterWrong.score}`);

  // Regression: Normal skip on QA-Dot -> -1 score, 1 skip, new active mission
  const { data: p4Active } = await s3.client.from('room_missions').select('*').eq('room_id', gRoom.id).eq('player_id', gP4.id).eq('status', 'active').single();
  const skipP4 = await s3.client.rpc('skip_mission', {
    p_room_id: gRoom.id,
    p_mission_id: p4Active.id,
    p_client_action_id: `skip-${p4Active.id}`,
    p_offers: [offer(gP4.id, 'g4d-next')],
  });
  record('R2.1 Normal skip deducts 1 point, increments skips_used=1, deals next mission', !skipP4.error && skipP4.data?.player_score === -1 && skipP4.data?.skips_used === 1 && Boolean(skipP4.data?.next_mission), `score=${skipP4.data?.player_score}, skips=${skipP4.data?.skips_used}`);

  // Regression: Close/rejoin — fresh fetch for QA-Dot preserves active mission & -1 score
  const { data: p4RejoinPlayer } = await s3.client.from('room_players').select('score, skips_used').eq('id', gP4.id).single();
  const { data: p4RejoinMission } = await s3.client.from('room_missions').select('id, status').eq('room_id', gRoom.id).eq('player_id', gP4.id).eq('status', 'active').single();
  record('R3.1 Rejoin preserves active mission & score', p4RejoinPlayer.score === -1 && p4RejoinMission.id === skipP4.data.next_mission.id, `score=${p4RejoinPlayer.score}, active=${p4RejoinMission.id.slice(0,8)}`);

  // =========================================================================
  // SCENARIO 2: COUPLE — BUG 3 (CATCH COMPLETED MISSION), BUG 5 (FINISH LOCK +
  //             RETURN TO GAME), BUG 4 (POST-END ACTIONS BLOCKED)
  // =========================================================================
  const { room: cRoom, host: cHost } = await createTestRoom(s0.client, 'couple', 'חן');
  const cPartner = await joinTestRoom(s1.client, cRoom.id, 'QA-Dot');
  await s1.client.from('room_players').update({ ready: true }).eq('id', cPartner.id);

  const cStart = await s0.client.rpc('start_room_game', {
    p_room_id: cRoom.id,
    p_offers: [offer(cHost.id, 'c-host-1', 'easy'), offer(cPartner.id, 'c-part-1', 'medium')],
  });
  record('C2.1 Couple 2/2 ready starts cleanly', !cStart.error && cStart.data?.ok === true, 'ok');

  // QA-Dot completes medium mission (+2) and receives new active mission
  const { data: cpActive1 } = await s1.client.from('room_missions').select('*').eq('room_id', cRoom.id).eq('player_id', cPartner.id).eq('status', 'active').single();
  const cpComp = await s1.client.rpc('complete_mission', {
    p_room_id: cRoom.id,
    p_mission_id: cpActive1.id,
    p_client_action_id: `comp-${cpActive1.id}`,
    p_offers: [offer(cPartner.id, 'c-part-2', 'easy')],
  });
  const cpActive2 = cpComp.data.next_mission;
  const { data: cRoomBeforeCatch } = await s0.client.from('rooms').select('last_completed_mission_id, last_completed_seq').eq('id', cRoom.id).single();
  record('C2.2 QA-Dot completes medium mission (+2), gets new active mission', cpComp.data.player_score === 2 && cpComp.data.done_count === 1 && cRoomBeforeCatch.last_completed_mission_id === cpActive1.id, `score=${cpComp.data.player_score}, done=${cpComp.data.done_count}`);

  // Bug 3: Chen clicks "עליתי עליך" from completion alert (passing cpActive1.id)
  const challengeRes = await s0.client.rpc('couple_challenge', {
    p_room_id: cRoom.id,
    p_mission_id: cpActive1.id,
  });
  record('Bug3.1 couple_challenge succeeds', !challengeRes.error && typeof challengeRes.data === 'string', String(challengeRes.data ?? challengeRes.error?.message));

  const { data: voteRow } = await s0.client.from('room_catch_votes').select('*').eq('id', challengeRes.data).single();
  record('Bug3.2 Catch attaches to COMPLETED mission (NOT newly dealt active mission)', voteRow.target_mission_id === cpActive1.id && voteRow.target_mission_id !== cpActive2.id, `target=${voteRow.target_mission_id.slice(0,8)}, completed=${cpActive1.id.slice(0,8)}, active=${cpActive2.id.slice(0,8)}`);

  // QA-Dot answers "אוי לא, עלו עליי" (p_caught = true)
  const verdictRes = await s1.client.rpc('couple_verdict', {
    p_vote_id: challengeRes.data,
    p_caught: true,
  });
  record('Bug3.3 couple_verdict confirms catch cleanly', !verdictRes.error, verdictRes.error?.message ?? 'ok');

  // Verify: active mission UNTOUCHED, done_count stayed 1 (NOT 2), last_completed_seq UNCHANGED, scores consistent (+1 Chen, -1 QA-Dot)
  const { data: cRoomAfterCatch } = await s0.client.from('rooms').select('last_completed_seq').eq('id', cRoom.id).single();
  const { data: cpMissionsAfter } = await s1.client.from('room_missions').select('*').eq('room_id', cRoom.id).eq('player_id', cPartner.id);
  const { data: cPlayersAfter } = await s0.client.from('room_players').select('id, score, done_count').eq('room_id', cRoom.id);
  const chenRow = cPlayersAfter.find((p) => p.id === cHost.id);
  const dotRow = cPlayersAfter.find((p) => p.id === cPartner.id);
  const stillActive2 = cpMissionsAfter.find((m) => m.id === cpActive2.id);
  const caught1 = cpMissionsAfter.find((m) => m.id === cpActive1.id);

  record('Bug3.4 Catch did NOT increment done_count, did NOT replace active mission, did NOT bump last_completed_seq',
    dotRow.done_count === 1 &&
    cpMissionsAfter.length === 2 &&
    stillActive2?.status === 'active' &&
    caught1?.vote_result === 'caught' &&
    cRoomAfterCatch.last_completed_seq === cRoomBeforeCatch.last_completed_seq,
    `done=${dotRow.done_count}, missions=${cpMissionsAfter.length}, active2=${stillActive2?.status}, seq=${cRoomAfterCatch.last_completed_seq}`,
  );
  record('Bug3.5 Live scores after catch match podium rules (+1 catcher, -1 caught)', chenRow.score === 1 && dotRow.score === -1, `chen=${chenRow.score}, dot=${dotRow.score}`);

  // Bug 5: Chen clicks "סיימנו" -> server MUST block complete/skip/impossible/catch while wants_finish=true
  await s0.client.from('room_players').update({ wants_finish: true }).eq('id', cHost.id);
  const { data: chActive } = await s0.client.from('room_missions').select('*').eq('room_id', cRoom.id).eq('player_id', cHost.id).eq('status', 'active').single();

  const blockedComp = await s0.client.rpc('complete_mission', {
    p_room_id: cRoom.id,
    p_mission_id: chActive.id,
    p_client_action_id: 'blocked-comp-1',
    p_offers: [offer(cHost.id, 'c-host-blocked')],
  });
  record('Bug5.1 Server blocks complete_mission_atomic while wants_finish=true', Boolean(blockedComp.error) && blockedComp.error.message.includes('player_finished_locked'), blockedComp.error?.message ?? 'unexpected ok');

  const blockedSkip = await s0.client.rpc('skip_mission', {
    p_room_id: cRoom.id,
    p_mission_id: chActive.id,
    p_client_action_id: 'blocked-skip-1',
    p_offers: [offer(cHost.id, 'c-host-blocked-s')],
  });
  record('Bug5.2 Server blocks skip_mission_atomic while wants_finish=true', Boolean(blockedSkip.error) && blockedSkip.error.message.includes('player_finished_locked'), blockedSkip.error?.message ?? 'unexpected ok');

  const blockedCatch = await s0.client.rpc('couple_challenge', { p_room_id: cRoom.id });
  record('Bug5.3 Server blocks couple_challenge while wants_finish=true', Boolean(blockedCatch.error) && blockedCatch.error.message.includes('player_finished_locked'), blockedCatch.error?.message ?? 'unexpected ok');

  // Chen clicks "חזרה למשחק" -> wants_finish=false -> gameplay unlocked!
  const unfinRes = await s0.client.from('room_players').update({ wants_finish: false }).eq('id', cHost.id);
  record('Bug5.4 "חזרה למשחק" clears wants_finish=false on server', !unfinRes.error, unfinRes.error?.message ?? 'ok');

  const unlockedComp = await s0.client.rpc('complete_mission', {
    p_room_id: cRoom.id,
    p_mission_id: chActive.id,
    p_client_action_id: 'unlocked-comp-1',
    p_offers: [offer(cHost.id, 'c-host-2')],
  });
  record('Bug5.5 Completing mission succeeds after "חזרה למשחק"', !unlockedComp.error && unlockedComp.data?.ok === true, `score=${unlockedComp.data?.player_score}`);

  // Both click "סיימנו" -> room finishes automatically -> post-end gameplay blocked (Bug 4 server guard)
  await s0.client.from('room_players').update({ wants_finish: true }).eq('id', cHost.id);
  await s1.client.from('room_players').update({ wants_finish: true }).eq('id', cPartner.id);
  const { data: cRoomEnded } = await s0.client.from('rooms').select('status, voting_phase').eq('id', cRoom.id).single();
  record('Bug5.6 Both clicking "סיימנו" transitions couple room to finished/podium', cRoomEnded.status === 'finished' && cRoomEnded.voting_phase === 'podium', `status=${cRoomEnded.status}, phase=${cRoomEnded.voting_phase}`);

  const postEndAction = await s1.client.rpc('complete_mission', {
    p_room_id: cRoom.id,
    p_mission_id: cpActive2.id,
    p_client_action_id: 'post-end-1',
    p_offers: [offer(cPartner.id, 'c-part-postend')],
  });
  record('Bug4.1 Server rejects gameplay actions after game ended', Boolean(postEndAction.error) && postEndAction.error.message.includes('game_not_playing'), postEndAction.error?.message ?? 'unexpected ok');

  // =========================================================================
  // SCENARIO 3: COUPLE IMPOSSIBLE MISSION REGRESSION (approved=0, rejected=-1 & 1 skip)
  // =========================================================================
  const { room: impRoom, host: impHost } = await createTestRoom(s0.client, 'couple', 'חן');
  const impPartner = await joinTestRoom(s1.client, impRoom.id, 'QA-Dot');
  await s1.client.from('room_players').update({ ready: true }).eq('id', impPartner.id);
  await s0.client.rpc('start_room_game', {
    p_room_id: impRoom.id,
    p_offers: [offer(impHost.id, 'imp-h1'), offer(impPartner.id, 'imp-p1')],
  });
  const { data: ih1 } = await s0.client.from('room_missions').select('*').eq('room_id', impRoom.id).eq('player_id', impHost.id).eq('status', 'active').single();
  const imp1 = await s0.client.rpc('report_impossible_mission', {
    p_room_id: impRoom.id, p_mission_id: ih1.id, p_client_action_id: 'imp-1', p_offers: [offer(impHost.id, 'imp-h2')],
  });
  const ih2 = imp1.data.next_mission;
  const imp2 = await s0.client.rpc('report_impossible_mission', {
    p_room_id: impRoom.id, p_mission_id: ih2.id, p_client_action_id: 'imp-2', p_offers: [offer(impHost.id, 'imp-h3')],
  });
  record('R4.1 Two impossible reports give replacements without immediate penalty', imp1.data.player_score === 0 && imp2.data.player_score === 0 && imp2.data.skips_used === 0, `score=${imp2.data.player_score}, skips=${imp2.data.skips_used}`);

  await s0.client.from('room_players').update({ wants_finish: true }).eq('id', impHost.id);
  await s1.client.from('room_players').update({ wants_finish: true }).eq('id', impPartner.id);
  await s1.client.rpc('settle_couple_impossible', { p_room_id: impRoom.id, p_mission_id: ih1.id, p_confirm: true });
  await s1.client.rpc('settle_couple_impossible', { p_room_id: impRoom.id, p_mission_id: ih2.id, p_confirm: false });
  const { data: impFinal } = await s0.client.from('room_players').select('id, score, skips_used').eq('room_id', impRoom.id);
  const impHFinal = impFinal.find((p) => p.id === impHost.id);
  const impPFinal = impFinal.find((p) => p.id === impPartner.id);
  record('R4.2 Settling 1 approved (0) + 1 rejected (-1, 1 skip) yields exact podium scores', impHFinal.score === -1 && impHFinal.skips_used === 1 && impPFinal.score === 0, `host=${impHFinal.score}/skips=${impHFinal.skips_used}, partner=${impPFinal.score}`);

  console.log(`\nALL ${results.length}/${results.length} LIVE SUPABASE E2E CHECKS PASSED!`);
}

main()
  .catch((err) => {
    console.error('E2E FAILED:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const r of createdRooms) {
      try {
        await r.hostClient.from('rooms').delete().eq('id', r.id);
      } catch {}
    }
    console.log(`Cleaned up ${createdRooms.length} temporary test rooms.`);
  });
