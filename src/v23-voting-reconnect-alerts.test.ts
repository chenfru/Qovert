/** @vitest-environment happy-dom */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setIntroDismissed } from './guide';
import { createState, reducer, type State } from './state';
import { APP_BUILD, APP_VERSION } from './release';
import { votersForItem, everyoneVoted } from './voting';
import { guessesFromVotes, readRoom, type LiveDb, type VoteRow } from './live';
import { buzzPhone, STRONG_VIBRATION_PATTERN, collectCompletionBuzzIds } from './haptics';
import { MISSION_ALERT_CHANNEL_ID, readAlertLedger } from './alerts';
import { Screens } from './ui';
import type { Guess, MissionRecord, Player } from './types';

function makePlayers(count: number): Player[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: idx === 0 ? 'you' : `p-${idx + 1}`,
    nameHe: idx === 0 ? 'חן' : `שחקן-${idx + 1}`,
    nameEn: idx === 0 ? 'Chen' : `Player-${idx + 1}`,
    customName: idx === 0 ? 'חן' : `שחקן-${idx + 1}`,
    isHost: idx === 0,
    isSim: false,
    isYou: idx === 0,
    ready: true,
    joined: true,
    left: false,
    kind: 'adult',
    score: 0,
    doneCount: 0,
    skipsUsed: 0,
  }));
}

function makeMission(id: string, playerId: string, overrides: Partial<MissionRecord> = {}): MissionRecord {
  return {
    id,
    templateId: 'tpl-1',
    family: 'fam-1',
    playerId,
    targetId: null,
    difficulty: 'easy',
    he: 'משימה סודית',
    en: 'Secret mission',
    concept: false,
    status: 'completed',
    receivedAt: 100,
    resolvedAt: 200,
    ...overrides,
  };
}

function mount(state: State, dispatch: (a: any) => void = () => {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => {
    root.render(
      createElement(Screens, {
        state,
        now: 1000,
        scanning: false,
        dispatch,
        onScan: () => {},
        onComplete: () => {},
      }) as ReactNode,
    );
  });
  return {
    host,
    unmount() {
      act(() => root.unmount());
      host.remove();
    },
  };
}

describe('v23 fixes (1.0.21 / build 23): group N-1 voting, reconnect, alerts & strong vibration', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    setIntroDismissed(true);
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it('exposes version 1.0.21 build 23', () => {
    expect(APP_VERSION).toBe('1.0.21');
    expect(APP_BUILD).toBe(23);
  });

  it('Req 1a: votersForItem excludes mission owner (19 eligible out of 20) for completed AND impossible missions', () => {
    const players = makePlayers(20);
    const completed = makeMission('m-1', 'you', { status: 'completed' });
    const impossible = makeMission('m-2', 'p-5', { status: 'impossible' });

    const eligibleCompleted = votersForItem(players, completed);
    expect(eligibleCompleted).toHaveLength(19);
    expect(eligibleCompleted).not.toContain('you');

    const eligibleImpossible = votersForItem(players, impossible);
    expect(eligibleImpossible).toHaveLength(19);
    expect(eligibleImpossible).not.toContain('p-5');

    // All 19 eligible ballots satisfy everyoneVoted
    const ballots = eligibleCompleted.map((voterId) => ({ voterId, itemIndex: 0, choice: 'approved' as const }));
    expect(everyoneVoted(eligibleCompleted, ballots, 0)).toBe(true);
    expect(everyoneVoted(eligibleCompleted, ballots.slice(0, 18), 0)).toBe(false);
  });

  it('Req 1b: mission owner cannot vote on own mission (UI hides buttons & reducer blocks choose + judge-guess)', () => {
    const players = makePlayers(4);
    const ownMission = makeMission('11111111-1111-4111-8111-111111111111', 'you');
    const guess: Guess = {
      id: '22222222-2222-4222-8222-222222222222',
      missionId: ownMission.id,
      guesserId: 'p-2',
      who: 'חן',
      what: 'משימה סודית',
      caught: null,
      votes: {},
    };
    const state: State = {
      ...createState('he'),
      playMode: 'online',
      gameMode: 'group',
      screen: 'vote',
      role: 'host',
      liveRoomId: 'room-1',
      liveSelfId: 'self-1',
      revealedSynced: true,
      votePhase: 'voting',
      voteIndex: 0,
      players,
      records: [ownMission],
      guesses: [guess],
      ballots: [],
    };

    // Reducer blocks mission owner from voting on catch or approval
    const afterJudge = reducer(state, { type: 'judge-guess', id: guess.id, caught: true });
    expect(afterJudge.catchVotePush).toBeNull();
    expect(afterJudge.guesses[0]?.caught).toBeNull();

    const afterChoose = reducer({ ...state, guesses: [] }, { type: 'choose', choice: 'approve' });
    expect(afterChoose.votePush).toBeNull();
    expect(afterChoose.ballots).toHaveLength(0);

    // UI hides approve/reject & catch buttons for mission owner and shows waiting message
    const view = mount(state);
    expect(view.host.querySelector('[data-testid=approve-btn]')).toBeNull();
    expect(view.host.querySelector('[data-testid=reject-btn]')).toBeNull();
    expect(view.host.querySelector(`[data-testid="caught-${guess.id}"]`)).toBeNull();
    expect(view.host.querySelector('[data-testid=owner-catch-wait]')).not.toBeNull();
    view.unmount();
  });

  it('Req 1c: single click on "עלו עליו" records only caller vote and does NOT resolve early; pending catch blocks approve/reject', () => {
    const players = makePlayers(4);
    const otherMission = makeMission('11111111-1111-4111-8111-111111111111', 'p-2');
    const guess: Guess = {
      id: '22222222-2222-4222-8222-222222222222',
      missionId: otherMission.id,
      guesserId: 'you',
      who: 'שחקן-2',
      what: 'משימה סודית',
      caught: null,
      votes: {},
    };
    const state: State = {
      ...createState('he'),
      playMode: 'online',
      gameMode: 'group',
      screen: 'vote',
      role: 'host',
      liveRoomId: 'room-1',
      liveSelfId: 'self-1',
      revealedSynced: true,
      votePhase: 'voting',
      voteIndex: 0,
      players,
      records: [otherMission],
      guesses: [guess],
      ballots: [],
    };

    // Pending catch vote blocks approve/reject in reducer
    const blockedChoose = reducer(state, { type: 'choose', choice: 'approve' });
    expect(blockedChoose.votePush).toBeNull();

    // Single click on "עלו עליו" sets catchVotePush & votes['you'] = 'caught', but leaves guess.caught === null!
    const afterOneVote = reducer(state, { type: 'judge-guess', id: guess.id, caught: true });
    expect(afterOneVote.catchVotePush).toEqual({ voteId: guess.id, caught: true });
    expect(afterOneVote.guesses[0]?.caught).toBeNull();
    expect(afterOneVote.guesses[0]?.votes?.you).toBe('caught');
    expect(afterOneVote.screen).toBe('vote');

    // guessesFromVotes maps server votes JSONB cleanly
    const voteRows: VoteRow[] = [{
      id: guess.id,
      room_id: 'room-1',
      target_mission_id: otherMission.id,
      accuser_player_id: 'self-1',
      suspect_player_id: 'p-2',
      guess_text: JSON.stringify({ who: 'שחקן-2', what: 'משימה סודית' }),
      status: 'voting',
      votes: { 'self-1': 'caught', 'p-3': 'clear' },
    }];
    const mapped = guessesFromVotes(voteRows, 'self-1');
    expect(mapped[0]?.caught).toBeNull();
    expect(mapped[0]?.votes).toEqual({ you: 'caught', 'p-3': 'clear' });
  });

  it('Req 2: readRoom throws on transient network/DB errors instead of returning null (preventing false "החיבור לחדר נקטע")', async () => {
    const failingDb = {
      from: () => ({
        select: () => ({
          eq: async () => ({ data: null, error: { message: 'Failed to fetch' } }),
        }),
      }),
    } as unknown as LiveDb;
    await expect(readRoom(failingDb, 'room-1')).rejects.toThrow('Failed to fetch');

    const emptyDb = {
      from: () => ({
        select: () => ({
          eq: async () => ({ data: [], error: null }),
        }),
      }),
    } as unknown as LiveDb;
    await expect(readRoom(emptyDb, 'room-1')).resolves.toBeNull();
  });

  it('Req 3a: unread completion alert is recovered on resume/pull without duplicates, and mission owner never gets self-alert', () => {
    const players = makePlayers(2);
    const base: State = {
      ...createState('he'),
      playMode: 'online',
      gameMode: 'couple',
      screen: 'game',
      role: 'host',
      liveRoomId: 'room-alert-1',
      liveSelfId: 'self-uuid',
      players,
      records: [makeMission('m-self', 'you', { status: 'active' })],
      alerts: [],
      lastCompletedSeq: 0,
      announcedMissionIds: [],
    };

    // 1. Mission owner completes their own mission -> lastCompletedBy === selfId -> ZERO self-alert!
    const afterOwn = reducer(base, {
      type: 'live-pull',
      status: 'playing',
      players,
      records: base.records,
      guesses: [],
      host: true,
      lastCompletedSeq: 1,
      lastCompletedBy: 'self-uuid',
      lastCompletedMissionId: 'm-self-done',
    });
    expect(afterOwn.alerts).toHaveLength(0);

    // 2. Partner completes a mission while user was backgrounded -> returning & pulling recovers alert ONCE
    const afterPartner = reducer(afterOwn, {
      type: 'live-pull',
      status: 'playing',
      players,
      records: base.records,
      guesses: [],
      host: true,
      lastCompletedSeq: 2,
      lastCompletedBy: 'partner-uuid',
      lastCompletedMissionId: 'm-partner-done',
    });
    expect(afterPartner.alerts).toHaveLength(1);
    expect(afterPartner.alerts[0]?.missionId).toBe('m-partner-done');

    // 3. Subsequent pull or live-resume with same seq does NOT duplicate the alert
    const afterDismiss = reducer(afterPartner, { type: 'dismiss-alert', now: 2000 });
    expect(afterDismiss.alerts).toHaveLength(0);
    expect(readAlertLedger('room-alert-1').handledIds).toContain('m-partner-done');

    const afterRepeatPull = reducer(afterDismiss, {
      type: 'live-pull',
      status: 'playing',
      players,
      records: base.records,
      guesses: [],
      host: true,
      lastCompletedSeq: 2,
      lastCompletedBy: 'partner-uuid',
      lastCompletedMissionId: 'm-partner-done',
    });
    expect(afterRepeatPull.alerts).toHaveLength(0);

    // 4. Full live-resume when a NEW mission completed while app was killed/backgrounded recovers it ONCE
    const coldStart = createState('he');
    const afterResume = reducer(coldStart, {
      type: 'live-resume',
      status: 'playing',
      code: '123456',
      roomId: 'room-alert-1',
      selfId: 'self-uuid',
      userId: 'auth-1',
      players,
      records: base.records,
      guesses: [],
      gameMode: 'couple',
      spice: 'friends',
      concept: '',
      votingIndex: 0,
      votingPhase: 'idle',
      ballots: [],
      adFree: false,
      lastCompletedSeq: 3,
      lastCompletedBy: 'partner-uuid',
      lastCompletedMissionId: 'm-partner-done-2',
    });
    expect(afterResume.alerts).toHaveLength(1);
    expect(afterResume.alerts[0]?.missionId).toBe('m-partner-done-2');

    // collectCompletionBuzzIds returns the recovered alert once and deduplicates on repeat
    const buzzed = new Set<string>();
    const seededRoom = { current: null as string | null };
    const firstBuzz = collectCompletionBuzzIds({
      screen: 'game',
      roomKey: 'room-alert-1',
      records: afterResume.records,
      alerts: afterResume.alerts,
      buzzed,
      seededRoom,
    });
    expect(firstBuzz).toEqual(['m-partner-done-2']);
    const secondBuzz = collectCompletionBuzzIds({
      screen: 'game',
      roomKey: 'room-alert-1',
      records: afterResume.records,
      alerts: afterResume.alerts,
      buzzed,
      seededRoom,
    });
    expect(secondBuzz).toEqual([]);
  });

  it('Req 3b: buzzPhone uses strong vibration pattern and MainActivity wires VibratorManager + QovertAlerts background monitor', async () => {
    const vibrateMock = vi.fn();
    Object.defineProperty(navigator, 'vibrate', { value: vibrateMock, configurable: true });
    await buzzPhone();
    expect(vibrateMock).toHaveBeenCalledWith([...STRONG_VIBRATION_PATTERN]);

    const mainActivity = readFileSync(
      resolve(__dirname, '../android/app/src/main/java/com/qovert/app/MainActivity.java'),
      'utf8',
    );
    expect(mainActivity).toContain(MISSION_ALERT_CHANNEL_ID);
    expect(mainActivity).toContain('VibratorManager');
    expect(mainActivity).toContain('USAGE_NOTIFICATION');
    expect(mainActivity).toContain('QovertAlerts');
    expect(mainActivity).toContain('pollRoomOnceInBackground');
    expect(mainActivity).toContain('POST_NOTIFICATIONS');
  });

  it('Req 1 SQL migration enforces owner_cannot_vote and N-1 eligible voters on server', () => {
    const sql = readFileSync(
      resolve(__dirname, '../supabase/migrations/20261222080000_group_voting_exclude_owner_and_catch_majority.sql'),
      'utf8',
    );
    expect(sql).toContain('owner_cannot_vote');
    expect(sql).toContain('catch_vote_pending');
    expect(sql).toContain('cast_catch_vote');
    expect(sql).toContain('pg_advisory_xact_lock');
    expect(sql).toContain('and id is distinct from owner');
    expect(sql).toContain('grant execute on function public.judge_group_guess(uuid, boolean) to authenticated');
  });
});
