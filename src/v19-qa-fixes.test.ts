// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { standings } from './logic';
import { APP_BUILD, APP_VERSION } from './release';
import { createState, reducer, type State } from './state';
import type { Guess, MissionRecord, Player } from './types';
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

function makeGroupVoteState(): State {
  const base = createState('he', '425952');
  const players: Player[] = [
    makePlayer('you', 'חן', { isHost: true, doneCount: 1 }),
    makePlayer('p2', 'בדיקה2'),
    makePlayer('p3', 'QA-Dot'),
    makePlayer('p4', 'בדיקה 1', { doneCount: 2 }),
  ];
  const records: MissionRecord[] = [
    makeRecord('11111111-1111-4111-8111-111111111111', 'you', {
      difficulty: 'easy',
      resolvedAt: 1000,
      voteResult: 'approved',
    }),
    makeRecord('22222222-2222-4222-8222-222222222222', 'p4', {
      difficulty: 'medium',
      resolvedAt: 2000,
      voteResult: 'approved',
    }),
    makeRecord('33333333-3333-4333-8333-333333333333', 'p4', {
      difficulty: 'medium',
      resolvedAt: 3000,
    }),
  ];
  const guesses: Guess[] = [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      missionId: records[0].id,
      guesserId: 'p2',
      who: 'בדיקה 1',
      what: 'wrong guess',
      caught: false,
    },
    {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      missionId: records[1].id,
      guesserId: 'p2',
      who: 'בדיקה 1',
      what: 'right guess 1',
      caught: true,
    },
    {
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      missionId: records[2].id,
      guesserId: 'you',
      who: 'בדיקה 1',
      what: 'right guess 2 from Android',
      caught: null,
    },
  ];
  return {
    ...base,
    playMode: 'online',
    gameMode: 'group',
    role: 'host',
    screen: 'vote',
    votePhase: 'voting',
    voteIndex: 2,
    revealedSynced: true,
    liveRoomId: '99999999-9999-4999-8999-999999999999',
    liveSelfId: '10000000-0000-4000-8000-000000000001',
    players,
    records,
    guesses,
    ballots: [
      { voterId: 'you', itemIndex: 0, choice: 'approved' },
      { voterId: 'p2', itemIndex: 0, choice: 'approved' },
      { voterId: 'p3', itemIndex: 0, choice: 'approved' },
      { voterId: 'p4', itemIndex: 0, choice: 'approved' },
      { voterId: 'you', itemIndex: 1, choice: 'approved' },
      { voterId: 'p2', itemIndex: 1, choice: 'approved' },
      { voterId: 'p3', itemIndex: 1, choice: 'rejected' },
      { voterId: 'p4', itemIndex: 1, choice: 'approved' },
    ],
  };
}

describe('v19 QA fixes (1.0.17 / build 19)', () => {
  it('exposes visible version >= 1.0.17 build >= 19', () => {
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(APP_BUILD).toBeGreaterThanOrEqual(19);
  });

  it('Bug 1 (room 425952): marking "עלו עליו" on item 3/3 in online group voting keeps current mission visible and voteable', () => {
    const start = makeGroupVoteState();
    expect(votingItems(start.records)).toHaveLength(3);
    expect(votingItems(start.records)[2]?.id).toBe('33333333-3333-4333-8333-333333333333');

    const afterJudge = reducer(start, {
      type: 'judge-guess',
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      caught: true,
    });

    const g3 = afterJudge.guesses.find((g) => g.id === 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
    expect(g3?.caught).toBe(true);

    const items = votingItems(afterJudge.records);
    expect(items).toHaveLength(3);
    expect(items[afterJudge.voteIndex]?.id).toBe('33333333-3333-4333-8333-333333333333');

    // v22 (1.0.20): once marked "עלו עליו", approve/reject ballots MUST be blocked!
    const afterVote = reducer(afterJudge, { type: 'choose', choice: 'approve' });
    expect(afterVote.votePush).toBeNull();
    expect(afterVote.ballots.some((b) => b.voterId === 'you' && b.itemIndex === 2)).toBe(false);

    const caughtRecords = afterVote.records.map((r) =>
      r.id === '33333333-3333-4333-8333-333333333333' ? { ...r, voteResult: 'caught' as const } : r,
    );
    const board = standings(afterVote.players, caughtRecords, afterVote.guesses);
    const byId = new Map(board.map((s) => [s.playerId, s.score]));
    expect(byId.get('you')).toBe(2);
    expect(byId.get('p2')).toBe(0);
    expect(byId.get('p3')).toBe(0);
    expect(byId.get('p4')).toBe(-2);
  });

  it('Bug 1 (mid-queue): marking "עלו עליו" on item 2/3 does not shift item 3 into index 1', () => {
    const start: State = {
      ...makeGroupVoteState(),
      voteIndex: 1,
      guesses: makeGroupVoteState().guesses.map((g) =>
        g.id === 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' ? { ...g, caught: null } : g,
      ),
    };
    const afterJudge = reducer(start, {
      type: 'judge-guess',
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      caught: true,
    });
    const items = votingItems(afterJudge.records);
    expect(items).toHaveLength(3);
    expect(items[1]?.id).toBe('22222222-2222-4222-8222-222222222222');
    expect(items[2]?.id).toBe('33333333-3333-4333-8333-333333333333');
  });

  it('Bug 2 (room 604604): couple live score stays -1 after confirming catch, through in-flight pull and partner finish wait', () => {
    const base = createState('he', '604604');
    const completedId = '40d5dc89-e34a-453a-9305-b8ad0af152bf';
    const nextActiveId = 'a120524c-44ed-4905-8b01-7a09a44fbe38';
    const voteId = '23b2ee51-4227-45ac-9755-a0621a78086e';

    const stateBeforeVerdict: State = {
      ...base,
      playMode: 'online',
      gameMode: 'couple',
      role: 'player',
      screen: 'game',
      liveRoomId: '4806764a-cc34-4f65-9d7a-edf6c50a4ab6',
      liveSelfId: '2c63f4ee-8261-4772-b5ca-afd8526a4fd5',
      players: [
        makePlayer('partner', 'חן', { isHost: true, score: 0, doneCount: 0, finishReady: false }),
        makePlayer('you', 'QA-Dot', { isHost: false, score: 2, doneCount: 1, finishReady: false }),
      ],
      records: [
        makeRecord(completedId, 'you', {
          difficulty: 'medium',
          status: 'completed',
          resolvedAt: 1000,
          voteResult: 'approved',
        }),
        makeRecord(nextActiveId, 'you', {
          difficulty: 'hard',
          status: 'active',
          resolvedAt: undefined,
        }),
      ],
      coupleChallenge: {
        id: voteId,
        challengerId: 'partner',
        targetId: 'you',
        missionId: completedId,
        templateId: 'cat~solo-ask-item~plate~seat',
        he: 'לבקש צלחת',
        en: 'Ask for plate',
        status: 'pending',
        openedAt: 1500,
      },
    };

    const afterVerdict = reducer(stateBeforeVerdict, { type: 'couple-verdict', caught: true, now: 2000 });
    expect(afterVerdict.couplePush).toBe('verdict-caught');
    expect(afterVerdict.players.find((p) => p.isYou)?.score).toBe(-1);
    expect(afterVerdict.players.find((p) => !p.isYou)?.score).toBe(1);

    const duringInFlightPull = reducer(afterVerdict, {
      type: 'live-pull',
      status: 'playing',
      host: false,
      gameMode: 'couple',
      players: [
        makePlayer('partner', 'חן', { isHost: true, score: 0, doneCount: 0, finishReady: false }),
        makePlayer('you', 'QA-Dot', { isHost: false, score: 2, doneCount: 1, finishReady: false }),
      ],
      records: afterVerdict.records,
      guesses: afterVerdict.guesses,
    });
    expect(duringInFlightPull.players.find((p) => p.isYou)?.score).toBe(-1);
    expect(duringInFlightPull.players.find((p) => !p.isYou)?.score).toBe(1);

    const afterPushed = reducer(duringInFlightPull, { type: 'couple-pushed' });
    const afterPartnerFinish = reducer(afterPushed, {
      type: 'live-pull',
      status: 'playing',
      host: false,
      gameMode: 'couple',
      players: [
        makePlayer('partner', 'חן', { isHost: true, score: 1, doneCount: 0, finishReady: true }),
        makePlayer('you', 'QA-Dot', { isHost: false, score: -1, doneCount: 1, finishReady: false }),
      ],
      records: afterPushed.records,
      guesses: afterPushed.guesses,
    });
    expect(afterPartnerFinish.players.find((p) => p.isYou)?.score).toBe(-1);
    expect(afterPartnerFinish.players.find((p) => !p.isYou)?.score).toBe(1);
    expect(afterPartnerFinish.players.find((p) => !p.isYou)?.finishReady).toBe(true);
  });
});
