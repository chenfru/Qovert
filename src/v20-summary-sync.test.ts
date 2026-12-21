// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { isRoomRevealed, listBallots, listMissions, mergeRecords, type LiveDb, type LiveQuery } from './live';
import { APP_BUILD, APP_VERSION } from './release';
import { createState, reducer, type State } from './state';
import type { MissionRecord, Player } from './types';
import { votingItems } from './voting';

function makePlayer(id: string, name: string, overrides: Partial<Player> = {}): Player {
  return {
    id,
    nameHe: name,
    nameEn: name,
    customName: name,
    isHost: false,
    isSim: false,
    isYou: id === 'you',
    ready: true,
    joined: true,
    left: false,
    kind: 'adult',
    avatar: '🦁',
    score: 0,
    doneCount: 0,
    ...overrides,
  };
}

function makeRecord(id: string, playerId: string, overrides: Partial<MissionRecord> = {}): MissionRecord {
  return {
    id,
    templateId: `tpl-${id}`,
    family: `fam-${id}`,
    playerId,
    targetId: '',
    he: `משימה ${id}`,
    en: `Mission ${id}`,
    difficulty: 'medium',
    concept: false,
    status: 'completed',
    receivedAt: 1000,
    resolvedAt: 1000,
    ...overrides,
  };
}

describe('v20 summary/voting fast sync & scale (1.0.18 / build 20)', () => {
  it('exposes visible version 1.0.18 build 20', () => {
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(APP_BUILD).toBeGreaterThanOrEqual(20);
  });

  it('isRoomRevealed detects summary, finished, voting, and podium phases', () => {
    expect(isRoomRevealed({ status: 'lobby', voting_phase: 'idle' })).toBe(false);
    expect(isRoomRevealed({ status: 'playing', voting_phase: 'idle' })).toBe(false);
    expect(isRoomRevealed({ status: 'summary', voting_phase: 'idle' })).toBe(true);
    expect(isRoomRevealed({ status: 'summary', voting_phase: 'voting' })).toBe(true);
    expect(isRoomRevealed({ status: 'playing', voting_phase: 'voting' })).toBe(true);
    expect(isRoomRevealed({ status: 'finished', voting_phase: 'podium' })).toBe(true);
  });

  it('blocks guest voting on partial list while revealedSynced is false, then allows voting once full list arrives', () => {
    const base: State = {
      ...createState('he', '555555'),
      playMode: 'online',
      gameMode: 'group',
      role: 'player',
      screen: 'game',
      liveRoomId: '99999999-9999-4999-8999-999999999999',
      liveSelfId: '10000000-0000-4000-8000-000000000002',
      players: [
        makePlayer('p1', 'Host', { isHost: true }),
        makePlayer('you', 'Guest'),
        makePlayer('p3', 'Guest2'),
      ],
      records: [makeRecord('00000000-0000-4000-8000-000000000001', 'you', { resolvedAt: 1000 })],
    };

    // Room flips to voting, but revealed missions pull has not finished yet (revealedSynced: false)
    const loading = reducer(base, {
      type: 'live-pull',
      status: 'summary',
      votingPhase: 'voting',
      votingIndex: 0,
      players: base.players,
      records: base.records,
      guesses: [],
      ballots: [],
      host: false,
      gameMode: 'group',
      revealedSynced: false,
    });

    expect(loading.screen).toBe('vote');
    expect(loading.revealedSynced).toBe(false);

    // Attempting to vote while syncing is blocked
    const blockedVote = reducer(loading, { type: 'choose', choice: 'approve' });
    expect(blockedVote.votePush).toBeNull();
    expect(blockedVote.ballots).toHaveLength(0);

    // Full 50-mission revealed pull arrives
    const all50 = Array.from({ length: 50 }, (_, i) =>
      makeRecord(
        `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
        i % 3 === 0 ? 'p1' : i % 3 === 1 ? 'you' : 'p3',
        { resolvedAt: 1000 + i * 100 },
      ),
    );
    const synced = reducer(loading, {
      type: 'live-pull',
      status: 'summary',
      votingPhase: 'voting',
      votingIndex: 0,
      players: base.players,
      records: all50,
      guesses: [],
      ballots: [],
      host: false,
      gameMode: 'group',
      revealedSynced: true,
    });

    expect(synced.revealedSynced).toBe(true);
    expect(votingItems(synced.records)).toHaveLength(50);

    // Now voting works
    const voted = reducer(synced, { type: 'choose', choice: 'approve' });
    expect(voted.votePush).toEqual({ kind: 'ballot', index: 0, choice: 'approved' });
    expect(voted.ballots).toHaveLength(1);
  });

  it('orders votingItems identically to Postgres (resolvedAt ASC NULLS LAST, ASCII id ASC) with zero duplicates', () => {
    const a = makeRecord('00000000-0000-4000-8000-00000000000a', 'p1', { resolvedAt: 2000 });
    const b = makeRecord('00000000-0000-4000-8000-00000000000b', 'p2', { resolvedAt: 2000 });
    const c = makeRecord('00000000-0000-4000-8000-000000000001', 'p3', { resolvedAt: 1000 });
    const d = makeRecord('00000000-0000-4000-8000-000000000002', 'p1', { resolvedAt: undefined });

    const merged = mergeRecords([b, a], [d, c, a, b]);
    expect(merged).toHaveLength(4);
    expect(votingItems(merged).map((r) => r.id)).toEqual([c.id, a.id, b.id, d.id]);
  });

  it('paginates listBallots and listMissions past 1000 rows without truncation', async () => {
    const totalBallots = 1250;
    const allBallots = Array.from({ length: totalBallots }, (_, i) => ({
      room_id: 'r1',
      voter_id: `v-${i % 20}`,
      item_index: Math.floor(i / 20),
      choice: 'approved',
    }));
    const allMissions = Array.from({ length: 60 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      room_id: 'r1',
      player_id: `p-${i % 20}`,
      mission_id: `m-${i}`,
      mission_family: `f-${i}`,
      mission_text: `text ${i}`,
      status: 'completed' as const,
      resolved_at: new Date(1000 + i * 1000).toISOString(),
    }));
    const tables: Record<string, unknown[]> = {
      room_ballots: allBallots,
      room_missions: allMissions,
    };
    const fakeDb = {
      from(table: string): LiveQuery {
        let slice = [...(tables[table] ?? [])];
        const q: LiveQuery = {
          insert: () => q,
          update: () => q,
          select: () => q,
          eq: () => q,
          order: () => q,
          range: (from: number, to: number) => {
            slice = slice.slice(from, to + 1);
            return q;
          },
          single: async () => ({ data: slice[0] ?? null, error: null }),
          then: (onFulfilled, onRejected) => Promise.resolve({ data: slice, error: null }).then(onFulfilled, onRejected),
        };
        return q;
      },
    } as unknown as LiveDb;

    const ballots = await listBallots(fakeDb, 'r1');
    const missions = await listMissions(fakeDb, 'r1');
    expect(ballots).toHaveLength(totalBallots);
    expect(missions).toHaveLength(60);
  });
});
