import { createClient } from '@supabase/supabase-js';
import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const SUPABASE_URL = 'https://imelwjktszvsyaxvuryq.supabase.co';
const SUPABASE_KEY = 'sb_publishable_jAfZXk-ZdDRjdogwhS3wQg_3auUnjCs';

const createdRoomIds = [];
const metrics = {
  joinRoom: [],
  firstMission: [],
  completeMission: [],
  nextMission: [],
  skipReplacement: [],
  notificationBroadcast: [],
  scoreSync: [],
  podiumLoad: [],
};

function stats(arr) {
  if (!arr.length) return { count: 0, avg: 0, p95: 0, max: 0 };
  const s = [...arr].sort((a, b) => a - b);
  const avg = Math.round(s.reduce((a, b) => a + b, 0) / s.length);
  const p95 = Math.round(s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]);
  const max = Math.round(s[s.length - 1]);
  return { count: s.length, avg, p95, max };
}

function makeClient() {
  return createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

const clientPool = [];
async function getPooledPlayer(index) {
  if (clientPool[index]) return clientPool[index];
  const client = makeClient();
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await client.auth.signInAnonymously();
    if (!error && data.user) {
      clientPool[index] = { client, uid: data.user.id };
      return clientPool[index];
    }
    lastErr = error;
    await new Promise(r => setTimeout(r, 1500));
  }
  throw new Error('Anon sign-in failed: ' + lastErr?.message);
}

function makeOffer(playerId, seq, diff = 'easy', prefix = 'e2e') {
  const id = `${prefix}-m-${seq}-${Math.random().toString(36).slice(2, 7)}`;
  return {
    player_id: playerId,
    mission_id: id,
    mission_family: `fam-${id}`,
    mission_text: {
      he: `משימת בדיקה ${seq} (${id})`,
      en: `Test mission ${seq} (${id})`,
      difficulty: diff,
      concept: prefix.includes('concept'),
      kind: 'self',
      targetId: null,
    },
    status: 'active',
  };
}

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERTION FAILED: ' + msg);
}

async function createRoomWithPlayers({ mode = 'group', concept = '', count = 2, tag = 'e2e' }) {
  const code = 'E2E' + Math.floor(10000 + Math.random() * 89999);
  const players = [];
  const { client: hostClient, uid: hostUid } = await getPooledPlayer(0);

  const { data: room, error: rErr } = await hostClient
    .from('rooms')
    .insert({ code, concept_text: concept, spice_level: 'family', language: 'he', vip_ad_free: false, game_mode: mode })
    .select('*')
    .single();
  if (rErr) throw new Error('Create room failed: ' + rErr.message);
  createdRoomIds.push({ roomId: room.id, hostClient });

  const tJoin0 = performance.now();
  const { data: hp, error: hpErr } = await hostClient
    .from('room_players')
    .insert({ room_id: room.id, session_id: hostUid, display_name: `${tag}-Host`, avatar: '🦁', plan: 'free' })
    .select('*')
    .single();
  if (hpErr) throw new Error('Host join failed: ' + hpErr.message);
  metrics.joinRoom.push(performance.now() - tJoin0);
  players.push({ client: hostClient, uid: hostUid, row: hp, name: hp.display_name });

  for (let i = 1; i < count; i++) {
    const { client: c, uid } = await getPooledPlayer(i);
    const t0 = performance.now();
    const { data: pRow, error: pErr } = await c
      .from('room_players')
      .insert({ room_id: room.id, session_id: uid, display_name: `${tag}-P${i + 1}`, avatar: '🦋', plan: 'free' })
      .select('*')
      .single();
    if (pErr) throw new Error(`Player ${i + 1} join failed: ${pErr.message}`);
    metrics.joinRoom.push(performance.now() - t0);
    players.push({ client: c, uid, row: pRow, name: pRow.display_name });
  }

  // Host assigns initial missions & starts game
  const tFirst0 = performance.now();
  const initOffers = players.map((p, idx) => makeOffer(p.row.id, idx + 1, idx % 3 === 0 ? 'easy' : idx % 3 === 1 ? 'medium' : 'hard', tag));
  const { data: fillRes, error: fErr } = await hostClient.rpc('fill_room_missions', { p_room_id: room.id, p_offers: initOffers });
  if (fErr) throw new Error('Initial fill failed: ' + fErr.message);
  assert((fillRes?.inserted?.length ?? 0) === count, `Expected ${count} initial missions, got ${fillRes?.inserted?.length}`);
  await hostClient.from('rooms').update({ status: 'playing' }).eq('id', room.id);
  metrics.firstMission.push(performance.now() - tFirst0);

  return { room, players, hostClient };
}

async function getActiveMission(client, roomId, playerId) {
  const { data, error } = await client
    .from('room_missions')
    .select('*')
    .eq('room_id', roomId)
    .eq('player_id', playerId)
    .eq('status', 'active');
  if (error) throw new Error('getActiveMission failed: ' + error.message);
  return data?.[0] ?? null;
}

const results = {};

async function runScenario(name, fn) {
  const t0 = performance.now();
  try {
    const detail = await fn();
    results[name] = { pass: true, ms: Math.round(performance.now() - t0), detail };
    console.log(`[PASS] ${name} (${results[name].ms}ms)`, detail ? JSON.stringify(detail) : '');
  } catch (err) {
    results[name] = { pass: false, ms: Math.round(performance.now() - t0), error: String(err?.message || err) };
    console.error(`[FAIL] ${name}:`, err?.message || err);
  }
}

async function cleanupRooms() {
  for (const { roomId, hostClient } of createdRoomIds) {
    try {
      await hostClient.from('rooms').delete().eq('id', roomId);
    } catch {}
  }
}

try {
  // 1. Standard Duo: >= 20 sequential completes & skips + identical podium + zero duplicates
  await runScenario('1_standard_duo_20_actions', async () => {
    const { room, players } = await createRoomWithPlayers({ mode: 'couple', count: 2, tag: 'duo-std' });
    const seenMissionIds = new Set();
    let seq = 100;
    for (let i = 0; i < 20; i++) {
      const p = players[i % 2];
      const active = await getActiveMission(p.client, room.id, p.row.id);
      assert(active, `No active mission at step ${i}`);
      assert(!seenMissionIds.has(active.mission_id), `Duplicate mission_id ${active.mission_id}`);
      seenMissionIds.add(active.mission_id);

      const isSkip = i % 3 === 2;
      const rpc = isSkip ? 'skip_mission' : 'complete_mission';
      const offers = [makeOffer(p.row.id, ++seq, i % 3 === 0 ? 'easy' : i % 3 === 1 ? 'medium' : 'hard', 'duo-std')];
      const t0 = performance.now();
      const { data, error } = await p.client.rpc(rpc, {
        p_room_id: room.id,
        p_mission_id: active.id,
        p_client_action_id: randomUUID(),
        p_offers: offers,
      });
      const dt = performance.now() - t0;
      if (error) throw new Error(`${rpc} failed at step ${i}: ${error.message}`);
      assert(data?.ok && data?.next_mission?.id, `${rpc} did not return next_mission at step ${i}`);
      if (isSkip) metrics.skipReplacement.push(dt);
      else {
        metrics.completeMission.push(dt);
        metrics.nextMission.push(dt);
      }
      metrics.scoreSync.push(dt);
    }
    // Verify identical podium on both clients
    const tPod0 = performance.now();
    const [{ data: pod0 }, { data: pod1 }] = await Promise.all([
      players[0].client.rpc('get_room_podium', { p_room_id: room.id }),
      players[1].client.rpc('get_room_podium', { p_room_id: room.id }),
    ]);
    metrics.podiumLoad.push(performance.now() - tPod0);
    assert(JSON.stringify(pod0) === JSON.stringify(pod1), 'Duo podium mismatch between clients!');
    return { actions: 20, uniqueMissions: seenMissionIds.size, scores: pod0.standings.map(s => [s.name, s.score, s.skips]) };
  });

  // 2. Concept Duo: >= 20 actions
  await runScenario('2_concept_duo_20_actions', async () => {
    const { room, players } = await createRoomWithPlayers({ mode: 'couple', concept: 'יום הולדת לאורן שאוהב לטייל, לרוץ ולרכוב על אופניים', count: 2, tag: 'duo-concept' });
    let seq = 200;
    for (let i = 0; i < 20; i++) {
      const p = players[i % 2];
      const active = await getActiveMission(p.client, room.id, p.row.id);
      assert(active, `No active mission at step ${i}`);
      const rpc = i % 4 === 3 ? 'skip_mission' : 'complete_mission';
      const { data, error } = await p.client.rpc(rpc, {
        p_room_id: room.id,
        p_mission_id: active.id,
        p_client_action_id: randomUUID(),
        p_offers: [makeOffer(p.row.id, ++seq, 'medium', 'duo-concept')],
      });
      if (error) throw new Error(error.message);
      assert(data?.next_mission?.id, 'Missing next_mission');
    }
    return { actions: 20 };
  });

  // 3. Standard Group (3 players): >= 20 actions + zero 403s
  await runScenario('3_standard_group_20_actions', async () => {
    const { room, players } = await createRoomWithPlayers({ mode: 'group', count: 3, tag: 'grp-std' });
    let seq = 300;
    for (let i = 0; i < 20; i++) {
      const p = players[i % 3];
      const active = await getActiveMission(p.client, room.id, p.row.id);
      assert(active, `No active mission for player ${i % 3} at step ${i}`);
      const rpc = i % 3 === 1 ? 'skip_mission' : 'complete_mission';
      const t0 = performance.now();
      const { data, error } = await p.client.rpc(rpc, {
        p_room_id: room.id,
        p_mission_id: active.id,
        p_client_action_id: randomUUID(),
        p_offers: [makeOffer(p.row.id, ++seq, 'easy', 'grp-std')],
      });
      const dt = performance.now() - t0;
      if (error) throw new Error(error.message);
      assert(data?.next_mission?.id, 'Missing next_mission in group');
      if (rpc === 'skip_mission') metrics.skipReplacement.push(dt);
      else metrics.completeMission.push(dt);
    }
    const pods = await Promise.all(players.map(p => p.client.rpc('get_room_podium', { p_room_id: room.id })));
    const first = JSON.stringify(pods[0].data);
    for (const p of pods) assert(JSON.stringify(p.data) === first, 'Group podium mismatch!');
    return { actions: 20, podiumMatch: true };
  });

  // 4. Concept Group (3 players): >= 20 actions
  await runScenario('4_concept_group_20_actions', async () => {
    const { room, players } = await createRoomWithPlayers({
      mode: 'group',
      concept: 'חוגגים יום הולדת 50 ליואב. הוא אוהב לטייל, לרוץ, לרכוב על אופניים ולראות את הסדרה פאודה.',
      count: 3,
      tag: 'grp-concept',
    });
    let seq = 400;
    for (let i = 0; i < 20; i++) {
      const p = players[i % 3];
      const active = await getActiveMission(p.client, room.id, p.row.id);
      assert(active, `Missing active mission at step ${i}`);
      const rpc = i % 5 === 4 ? 'skip_mission' : 'complete_mission';
      const { data, error } = await p.client.rpc(rpc, {
        p_room_id: room.id,
        p_mission_id: active.id,
        p_client_action_id: randomUUID(),
        p_offers: [makeOffer(p.row.id, ++seq, 'hard', 'grp-concept')],
      });
      if (error) throw new Error(error.message);
      assert(data?.next_mission?.id, 'Missing next_mission');
    }
    return { actions: 20 };
  });

  // 5 & 6. Correct & Wrong Accusation + Skip Isolation (zero accusation side-effects)
  await runScenario('5_6_accusations_and_skip_isolation', async () => {
    const { room, players } = await createRoomWithPlayers({ mode: 'couple', count: 2, tag: 'accuse' });
    const [p0, p1] = players;
    // Skip by p0: must deduct -1, increment skips_used, and create 0 catch votes
    const m0 = await getActiveMission(p0.client, room.id, p0.row.id);
    const { data: skipRes } = await p0.client.rpc('skip_mission', {
      p_room_id: room.id,
      p_mission_id: m0.id,
      p_client_action_id: randomUUID(),
      p_offers: [makeOffer(p0.row.id, 501, 'easy', 'accuse')],
    });
    assert(skipRes.player_score === -1 && skipRes.skips_used === 1, `Skip score/count mismatch: ${JSON.stringify(skipRes)}`);
    const { data: votesAfterSkip } = await p0.client.from('room_catch_votes').select('*').eq('room_id', room.id);
    assert(votesAfterSkip.length === 0, 'Skip created a catch vote!');

    // Wrong accusation by p0 against p1 -> p0 gets -1 (total -2), p1 unchanged (0)
    const { data: voteId1, error: cErr1 } = await p0.client.rpc('couple_challenge', { p_room_id: room.id });
    if (cErr1) throw new Error(cErr1.message);
    const { error: vErr1 } = await p1.client.rpc('couple_verdict', { p_vote_id: voteId1, p_caught: false });
    if (vErr1) throw new Error(vErr1.message);

    // Correct accusation by p1 against p0 -> p1 gets +1, p0 gets -1 (total -3)
    const { data: voteId2, error: cErr2 } = await p1.client.rpc('couple_challenge', { p_room_id: room.id });
    if (cErr2) throw new Error(cErr2.message);
    const { error: vErr2 } = await p0.client.rpc('couple_verdict', { p_vote_id: voteId2, p_caught: true });
    if (vErr2) throw new Error(vErr2.message);

    const { data: pod } = await p0.client.rpc('get_room_podium', { p_room_id: room.id });
    const s0 = pod.standings.find(s => s.player_id === p0.row.id);
    const s1 = pod.standings.find(s => s.player_id === p1.row.id);
    assert(s0.score === -3 && s0.skips === 1 && s0.misses === 1 && s0.caught === 1, `p0 wrong stats: ${JSON.stringify(s0)}`);
    assert(s1.score === 1 && s1.catches === 1 && s1.misses === 0, `p1 wrong stats: ${JSON.stringify(s1)}`);
    return { p0: s0.score, p1: s1.score };
  });

  // 7. Concurrent actions + Idempotency (duplicate client_action_id is a no-op)
  await runScenario('7_concurrent_and_idempotency', async () => {
    const { room, players } = await createRoomWithPlayers({ mode: 'group', count: 3, tag: 'conc' });
    const active0 = await getActiveMission(players[0].client, room.id, players[0].row.id);
    const actionId = randomUUID();
    const sharedOffer = makeOffer(players[0].row.id, 701, 'medium', 'conc');
    // Fire same client_action_id 3 times concurrently!
    const [r1, r2, r3] = await Promise.all([
      players[0].client.rpc('complete_mission', { p_room_id: room.id, p_mission_id: active0.id, p_client_action_id: actionId, p_offers: [sharedOffer] }),
      players[0].client.rpc('complete_mission', { p_room_id: room.id, p_mission_id: active0.id, p_client_action_id: actionId, p_offers: [sharedOffer] }),
      players[0].client.rpc('complete_mission', { p_room_id: room.id, p_mission_id: active0.id, p_client_action_id: actionId, p_offers: [sharedOffer] }),
    ]);
    assert(!r1.error && !r2.error && !r3.error, 'Concurrent idempotent calls errored');
    assert(r1.data.player_score === r2.data.player_score && r2.data.player_score === r3.data.player_score, 'Double-scored on concurrent retry!');
    assert(r1.data.done_count === 1 && r2.data.done_count === 1 && r3.data.done_count === 1, 'Double done_count!');

    // Fire all 3 players completing in parallel
    const actives = await Promise.all(players.map(p => getActiveMission(p.client, room.id, p.row.id)));
    const parallel = await Promise.all(players.map((p, idx) =>
      p.client.rpc('complete_mission', {
        p_room_id: room.id,
        p_mission_id: actives[idx].id,
        p_client_action_id: randomUUID(),
        p_offers: [makeOffer(p.row.id, 710 + idx, 'easy', 'conc')],
      })
    ));
    for (const res of parallel) assert(!res.error && res.data?.next_mission?.id, 'Parallel complete failed');
    return { idempotentScore: r1.data.player_score, parallelOk: true };
  });

  // 8. Reconnect / State Restoration + Realtime Broadcast Latency
  await runScenario('8_reconnect_and_realtime_broadcast', async () => {
    const { room, players } = await createRoomWithPlayers({ mode: 'group', count: 2, tag: 'reconn' });
    const [p0, p1] = players;
    // Measure Realtime broadcast latency between p0 and p1
    const ch1 = p1.client.channel(`qovert-presence-${room.id}`);
    const ch0 = p0.client.channel(`qovert-presence-${room.id}`);
    const gotBroadcast = new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error('Broadcast timeout')), 5000);
      ch1.on('broadcast', { event: 'mission-done' }, ({ payload }) => {
        clearTimeout(to);
        resolve(payload);
      });
    });
    await Promise.all([
      new Promise(res => ch1.subscribe(st => { if (st === 'SUBSCRIBED') res(); })),
      new Promise(res => ch0.subscribe(st => { if (st === 'SUBSCRIBED') res(); })),
    ]);
    const tB0 = performance.now();
    await ch0.send({ type: 'broadcast', event: 'mission-done', payload: { missionId: 'test-m-1', playerId: p0.row.id } });
    const payload = await gotBroadcast;
    metrics.notificationBroadcast.push(performance.now() - tB0);
    assert(payload.missionId === 'test-m-1', 'Wrong broadcast payload');
    await Promise.all([p0.client.removeChannel(ch0), p1.client.removeChannel(ch1)]);

    // Simulate reload: re-query room, players, missions, podium using p1's persisted session
    const [{ data: rRows }, { data: pRows }, { data: mRows }, { data: pod }] = await Promise.all([
      p1.client.from('rooms').select('*').eq('id', room.id).single(),
      p1.client.from('room_players').select('*').eq('room_id', room.id),
      p1.client.from('room_missions').select('*').eq('room_id', room.id),
      p1.client.rpc('get_room_podium', { p_room_id: room.id }),
    ]);
    assert(rRows.id === room.id && pRows.length === 2 && mRows.some(m => m.player_id === p1.row.id && m.status === 'active'), 'Reconnect restoration failed');
    assert(pod.standings.length === 2, 'Reconnect podium failed');
    return { broadcastMs: Math.round(metrics.notificationBroadcast[0]) };
  });

  // 9. Load tests: 2, 3, 5, 10, 20 concurrent players
  for (const n of [2, 3, 5, 10, 20]) {
    await runScenario(`load_${n}_players`, async () => {
      const { room, players } = await createRoomWithPlayers({ mode: 'group', count: n, tag: `load${n}` });
      const actives = await Promise.all(players.map(p => getActiveMission(p.client, room.id, p.row.id)));
      const t0 = performance.now();
      const ops = await Promise.all(players.map((p, idx) =>
        p.client.rpc(idx % 3 === 0 ? 'skip_mission' : 'complete_mission', {
          p_room_id: room.id,
          p_mission_id: actives[idx].id,
          p_client_action_id: randomUUID(),
          p_offers: [
            makeOffer(p.row.id, 1000 * n + idx * 2, 'easy', `load${n}`),
            makeOffer(p.row.id, 1000 * n + idx * 2 + 1, 'medium', `load${n}`),
          ],
        })
      ));
      const elapsed = Math.round(performance.now() - t0);
      for (const op of ops) {
        if (op.error) throw new Error(op.error.message);
        assert(op.data?.ok && op.data?.next_mission?.id, 'Load op missing next_mission');
      }
      const tPod0 = performance.now();
      const [podFirst, podLast] = await Promise.all([
        players[0].client.rpc('get_room_podium', { p_room_id: room.id }),
        players[n - 1].client.rpc('get_room_podium', { p_room_id: room.id }),
      ]);
      metrics.podiumLoad.push(performance.now() - tPod0);
      assert(JSON.stringify(podFirst.data) === JSON.stringify(podLast.data), `Load ${n} podium mismatch`);
      return { players: n, parallelWaveMs: elapsed, allAssignedNext: true };
    });
  }
} finally {
  await cleanupRooms();
}

const summary = {
  timestamp: new Date().toISOString(),
  results,
  metrics: Object.fromEntries(Object.entries(metrics).map(([k, v]) => [k, stats(v)])),
  allPassed: Object.values(results).every(r => r.pass),
};
writeFileSync('/workspace/qovert-p0-v15-backup/e2e-report.json', JSON.stringify(summary, null, 2));
console.log('\n=== PERFORMANCE METRICS (ms) ===');
console.table(summary.metrics);
console.log('ALL PASSED:', summary.allPassed);
process.exit(summary.allPassed ? 0 : 1);
