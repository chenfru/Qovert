import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, beforeEach } from 'vitest';
import { APP_BUILD, APP_VERSION } from './release';
import { createState, reducer, type State } from './state';
import { isCaught, standings } from './logic';
import { votingItems } from './voting';
import { GAME_SYNC_POLL_MS, LOBBY_POLL_MS, ROOM_POLL_MS } from './presence';
import { adService, clearAdLog, getAdLog, resetPodiumInterstitialGuard } from './admob';
import type { MissionRecord, Player } from './types';

function makePlayer(id: string, name: string, opts: Partial<Player> = {}): Player {
  return {
    id,
    isYou: id === 'you',
    isHost: opts.isHost ?? id === 'you',
    isSim: false,
    nameHe: name,
    nameEn: name,
    customName: name,
    avatar: opts.avatar ?? '🦊',
    joined: true,
    ready: true,
    left: false,
    score: opts.score ?? 0,
    doneCount: opts.doneCount ?? 0,
    skipsUsed: opts.skipsUsed ?? 0,
    finishReady: opts.finishReady ?? false,
  };
}

function makeMission(id: string, playerId: string, status: MissionRecord['status'], resolvedAt: number): MissionRecord {
  return {
    id,
    templateId: `t-${id}`,
    family: 'fam',
    playerId,
    targetId: null,
    kind: 'self',
    difficulty: 'easy',
    he: `משימה ${id}`,
    en: `Mission ${id}`,
    concept: false,
    status,
    receivedAt: resolvedAt - 10_000,
    resolvedAt,
  };
}

describe('v22 QA fixes (1.0.20 / build 22)', () => {
  beforeEach(() => {
    resetPodiumInterstitialGuard();
    clearAdLog();
    if (typeof window !== 'undefined') delete window.__QOVERT_AD_TEST_BRIDGE__;
  });

  it('exposes version >= 1.0.20 build >= 22', () => {
    expect(APP_VERSION).toMatch(/^1\.0\.(2[0-9]|[3-9][0-9])$/);
    expect(APP_BUILD).toBeGreaterThanOrEqual(22);
  });

  it('Issue 1 (room 656551): marking "עלו עליו" on last item keeps card visible, blocks "אשר" & "דחה", and preserves exact one-time scoring (Chen -2, בדיקה -2)', () => {
    const base = createState('he', '656551');
    const mId = '2fa3ba50-6b02-43c2-8459-66a716e0a3b6';
    const guessId = '2f4692a0-56b1-4198-8974-0de22c557501';

    const state: State = {
      ...base,
      playMode: 'online',
      gameMode: 'group',
      role: 'host',
      screen: 'vote',
      liveRoomId: '3c6f5bb7-bf2a-4d3a-86d2-09cc036f8362',
      liveSelfId: '61f17c7e-434a-4d8c-bd1b-6f394f7716a2',
      revealedSynced: true,
      voteIndex: 0,
      players: [
        makePlayer('you', 'חן', { isHost: true }),
        makePlayer('p2', 'בדיקה', { isHost: false }),
        makePlayer('p3', 'QA-Dot', { isHost: false }),
      ],
      records: [
        makeMission('s1', 'you', 'skipped', 1000),
        makeMission('s2', 'you', 'skipped', 2000),
        makeMission('s3', 'you', 'skipped', 3000),
        makeMission('s4', 'p2', 'skipped', 4000),
        makeMission(mId, 'p2', 'completed', 5000),
      ],
      guesses: [
        { id: guessId, missionId: mId, guesserId: 'you', who: 'בדיקה', what: 'שאלה על מזגן', caught: null },
      ],
      ballots: [],
    };

    // Mark "עלו עליו" on item 1/1
    const afterVote = reducer(state, { type: 'judge-guess', id: guessId, caught: true });
    // In v23, single vote queues catchVotePush; simulate server confirmation once all N-1 eligible voters voted:
    const afterCaught: State = {
      ...afterVote,
      guesses: afterVote.guesses.map((g) => (g.id === guessId ? { ...g, caught: true } : g)),
    };
    const items = votingItems(afterCaught.records);
    expect(items).toHaveLength(1);
    expect(items[0]?.id).toBe(mId);
    expect(isCaught(items[0]!, afterCaught.guesses)).toBe(true);

    // Attempting "אשר" or "דחה" MUST be blocked in reducer
    const tryApprove = reducer(afterCaught, { type: 'choose', choice: 'approve' });
    expect(tryApprove.ballots).toHaveLength(0);
    expect(tryApprove.votePush).toBeNull();

    const tryReject = reducer(afterCaught, { type: 'choose', choice: 'reject' });
    expect(tryReject.ballots).toHaveLength(0);
    expect(tryReject.votePush).toBeNull();

    // Host can advance without any ballot
    const tryAdvance = reducer(afterCaught, { type: 'next-vote' });
    expect(tryAdvance.votePush).toEqual({ kind: 'advance' });

    // Exact room 656551 scoring: Chen = -3 skips + 1 catch = -2; בדיקה = -1 skip - 1 caught = -2
    const board = standings(afterCaught.players, afterCaught.records, afterCaught.guesses);
    const byId = new Map(board.map((s) => [s.playerId, s.score]));
    expect(byId.get('you')).toBe(-2);
    expect(byId.get('p2')).toBe(-2);
    expect(byId.get('p3')).toBe(0);
  });

  it('Issue 1 SQL migration blocks cast_ballot on caught missions and auto-advances via judge_group_guess', () => {
    const sql = readFileSync(
      resolve(__dirname, '../supabase/migrations/20261221210000_fix_caught_vote_block_and_advance.sql'),
      'utf8',
    );
    expect(sql).toContain("raise exception 'mission_caught: cannot vote on a caught mission'");
    expect(sql).toContain('create or replace function public.judge_group_guess(p_vote_id uuid, p_caught boolean)');
    expect(sql).toContain('grant execute on function public.judge_group_guess(uuid, boolean) to authenticated');
    expect(sql).toContain('revoke execute on function public.judge_group_guess(uuid, boolean) from anon');
    expect(sql).toContain('perform public.qovert_try_advance(v_room_id)');
  });

  it('Issue 2: fast lobby/game sync intervals & strict completion alert deduplication (zero double alerts)', () => {
    expect(LOBBY_POLL_MS).toBeLessThanOrEqual(3_000);
    expect(GAME_SYNC_POLL_MS).toBeLessThanOrEqual(3_000);
    expect(ROOM_POLL_MS).toBeGreaterThanOrEqual(10_000);

    const base = createState('he', '656551');
    const gameState: State = {
      ...base,
      playMode: 'online',
      gameMode: 'group',
      role: 'host',
      screen: 'game',
      liveRoomId: 'room-1',
      liveSelfId: 'p1',
      players: [
        makePlayer('you', 'חן', { isHost: true }),
        makePlayer('p2', 'בדיקה', { isHost: false, doneCount: 0 }),
      ],
      records: [],
      alerts: [],
    };

    // 1. Broadcast arrives first
    const afterBroadcast = reducer(gameState, { type: 'remote-done', missionId: 'm-99', playerId: 'p2' });
    expect(afterBroadcast.alerts).toHaveLength(1);
    expect(afterBroadcast.announcedMissionIds).toContain('m-99');

    // 2. Duplicate broadcast is ignored
    const afterDupBroadcast = reducer(afterBroadcast, { type: 'remote-done', missionId: 'm-99', playerId: 'p2' });
    expect(afterDupBroadcast.alerts).toHaveLength(1);

    // 3. User dismisses alert, then live-pull arrives with same lastCompletedMissionId -> MUST NOT pop up again
    const afterDismiss = reducer(afterDupBroadcast, { type: 'dismiss-alert', now: Date.now() });
    expect(afterDismiss.alerts).toHaveLength(0);

    const afterPull = reducer(afterDismiss, {
      type: 'live-pull',
      status: 'playing',
      players: [
        makePlayer('you', 'חן', { isHost: true }),
        makePlayer('p2', 'בדיקה', { isHost: false, doneCount: 1 }),
      ],
      records: [makeMission('m-99', 'p2', 'completed', 5000)],
      guesses: [],
      host: true,
      gameMode: 'group',
      lastCompletedMissionId: 'm-99',
      lastCompletedBy: 'p2',
      lastCompletedSeq: 1,
    });
    expect(afterPull.alerts).toHaveLength(0);
  });

  it('Issue 3: podium interstitial opens immediately when preloaded, logs open/close, and fails open when failed', async () => {
    const g = globalThis as unknown as { window?: Partial<Window> };
    const hadWindow = typeof g.window !== 'undefined';
    if (!hadWindow) g.window = {};
    try {
      g.window!.__QOVERT_AD_TEST_BRIDGE__ = {
        interstitial: 'loaded',
        interstitialDurationMs: 20,
      };
      const preloaded = await adService.preloadInterstitial();
      expect(preloaded).toBe(true);

      const t0 = Date.now();
      const res = await adService.showPodiumInterstitial('room-group-fast');
      const elapsed = Date.now() - t0;
      expect(res).toBe('shown');
      expect(elapsed).toBeLessThan(250);

      const events = getAdLog().map((e) => e.event);
      expect(events).toContain('interstitial_opened');
      expect(events).toContain('interstitial_closed');

      // Duplicate call for same room is skipped
      const dup = await adService.showPodiumInterstitial('room-group-fast');
      expect(dup).toBe('skipped');

      // Fail-open when interstitial fails to load
      g.window!.__QOVERT_AD_TEST_BRIDGE__ = { interstitial: 'failed' };
      const tFail = Date.now();
      const failRes = await adService.showPodiumInterstitial('room-group-fail');
      expect(failRes).toBe('failed');
      expect(Date.now() - tFail).toBeLessThan(100);
    } finally {
      if (!hadWindow) delete g.window;
      else delete g.window!.__QOVERT_AD_TEST_BRIDGE__;
    }
  });
});
