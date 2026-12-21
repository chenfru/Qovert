import { beforeEach, describe, expect, it } from 'vitest';
import { copy } from './i18n';
import { PROTOTYPE_MODE, withSkipBypass } from './config';
import { canStart, completedMissions, displayName, missionText, pointsFor, scorePlayer, standings, summaryMark } from './logic';
import { isSelfMission } from './themes';
import { CONCEPT_PROMPTS, NAME_HINTS, pickPromptIndexes } from './prompts';
import { clearPlan, readPlan } from './plan';
import { clearMissionHistory, publicJoinLink, roomUrl } from './safe';
import { createState, demoCatch, reducer, type State } from './state';
import { asLocal, withTestRoster } from './test-roster';
import { POINTS, SKIP_LOCK_MS } from './types';

const CONCEPT = 'יום הולדת, 12 חברים של יעל, אוהבים לרוץ, לטייל ולבשל';
const BANNED = /אורן|חן|Oren|Chen|יום הולדת 50|50th birthday/;

function hostInGame() {
  let state = asLocal(createState('he'));
  state = reducer(state, { type: 'create' });
  state = reducer(state, { type: 'concept-text', value: CONCEPT });
  state = reducer(state, { type: 'confirm-concept' });
  state = reducer(state, { type: 'name-draft', value: 'נועם' });
  state = reducer(state, { type: 'submit-name' });
  state = withTestRoster(state);
  expect(canStart(state.players)).toBe(false);
  state = reducer(state, { type: 'start', now: 1_000_000 });
  expect(state.screen).toBe('lobby');
  state = reducer(state, { type: 'mark-all' });
  expect(canStart(state.players)).toBe(true);
  state = reducer(state, { type: 'start', now: 1_000_000 });
  expect(state.screen).toBe('game');
  return state;
}

beforeEach(() => {
  clearMissionHistory();
  clearPlan();
});

function finishRoom(state: State, now: number) {
  let next = reducer(state, { type: 'confirm-finish', now });
  if (next.screen === 'interstitial') next = reducer(next, { type: 'dismiss-interstitial' });
  return next;
}

describe('room flow', () => {
  it('deals a concept mission and charges a point for every skip', () => {
    const state = hostInGame();
    const first = state.records.find((record) => record.playerId === 'you' && record.status === 'active');
    expect(first?.concept).toBe(true);
    const opening = [...state.records, ...Object.values(state.queues).flat()];
    expect(opening.some((item) => /12|ריצה|בישול|יעל|יום הולדת|טיול/.test(item.he))).toBe(true);
    const open = reducer(state, { type: 'skip', now: first!.receivedAt });
    const skipped = open.records.find((record) => record.id === first?.id);
    expect(skipped?.status).toBe('skipped');
    expect(pointsFor(skipped!)).toBe(-1);
    const next = open.records.find((record) => record.playerId === 'you' && record.status === 'active');
    expect(next?.templateId).not.toBe(first?.templateId);
    expect(next?.family).not.toBe(first?.family);
    const second = reducer(open, { type: 'skip', now: next!.receivedAt });
    expect(pointsFor(second.records.find((record) => record.id === next?.id)!)).toBe(-1);
    const third = second.records.find((record) => record.playerId === 'you' && record.status === 'active');
    const charged = reducer(second, { type: 'skip', now: third!.receivedAt + SKIP_LOCK_MS });
    expect(charged.records.find((record) => record.id === third?.id)?.status).toBe('skipped');
    expect(pointsFor(charged.records.find((record) => record.id === third?.id)!)).toBe(-1);
    expect(scorePlayer(charged.records, 'you', charged.guesses).score).toBe(-3);
  });

  it('plays a birthday in the park without repeating a mission, a family, or the holder’s own name', () => {
    let state = asLocal(createState('he'));
    state = reducer(state, { type: 'create' });
    state = reducer(state, { type: 'concept-text', value: 'יום הולדת של חן בפארק עם פיקניק' });
    state = reducer(state, { type: 'confirm-concept' });
    state = reducer(state, { type: 'name-draft', value: 'חן' });
    state = reducer(state, { type: 'submit-name' });
    state = withTestRoster(state);
    state = reducer(state, { type: 'mark-all' });
    state = reducer(state, { type: 'start', now: 3_000_000 });
    expect(state.screen).toBe('game');

    const assertUnique = (current: State) => {
      const deals = [...current.records, ...Object.values(current.queues).flat()];
      expect(new Set(deals.map((item) => item.id)).size).toBe(deals.length);
      expect(new Set(deals.map((item) => item.templateId)).size).toBe(deals.length);
      expect(new Set(deals.map((item) => item.family)).size).toBe(deals.length);
      const shown = deals.map((item) => {
        const target = current.players.find((player) => player.id === item.targetId);
        return missionText(item, 'he', target ? displayName(target, 'he') : '');
      });
      expect(new Set(shown).size).toBe(shown.length);
      expect(deals.filter((item) => item.family === 'toast')).toHaveLength(deals.some((item) => item.family === 'toast') ? 1 : 0);
      const themes = deals.map((item) => item.theme || item.family);
      expect(new Set(themes).size).toBe(themes.length);
      for (const item of deals) {
        if (isSelfMission(item)) {
          expect(item.targetId).toBeNull();
          continue;
        }
        expect(item.targetId).not.toBe(item.playerId);
        const holder = current.players.find((player) => player.id === item.playerId);
        const target = current.players.find((player) => player.id === item.targetId);
        expect(target).toBeTruthy();
        expect(displayName(holder!, 'he')).not.toBe(displayName(target!, 'he'));
      }
    };

    assertUnique(state);
    for (let round = 0; round < 4; round += 1) {
      state = reducer(state, { type: 'fast-forward' });
      state = reducer(state, { type: 'skip', now: 3_000_000 + round });
      state = reducer(state, { type: 'complete', now: 3_100_000 + round });
      state = reducer(state, { type: 'dismiss-alert', now: 3_100_000 + round });
      const sim = state.plans[0]?.playerId;
      if (sim) state = reducer(state, { type: 'demo-catch', playerId: sim, now: 3_200_000 + round });
      assertUnique(state);
    }
    expect(state.conceptText.length).toBeLessThanOrEqual(500);
  });

  it('deals the next room from missions the previous room did not use', () => {
    const first = hostInGame();
    const firstDeals = [...first.records, ...Object.values(first.queues).flat()];
    expect(new Set(firstDeals.map((item) => item.family)).size).toBe(firstDeals.length);
    const second = hostInGame();
    const seen = new Set(first.usedIds);
    expect(second.usedIds.length).toBeGreaterThan(0);
    for (const id of second.usedIds) expect(seen.has(id)).toBe(false);
  });

  it('shows the same anonymous alert to the completer and then deals a new mission', () => {
    const state = hostInGame();
    const before = state.records.find((record) => record.playerId === 'you' && record.status === 'active');
    const done = reducer(state, { type: 'complete', now: 1_100_000 });
    expect(done.alerts).toEqual([{ source: 'user', missionId: before?.id }]);
    expect(done.records.find((record) => record.playerId === 'you' && record.status === 'active')).toBeUndefined();
    const next = reducer(done, { type: 'dismiss-alert', now: 1_100_500 });
    expect(next.alerts).toEqual([]);
    const active = next.records.find((record) => record.playerId === 'you' && record.status === 'active');
    expect(active).toBeTruthy();
    expect(active?.templateId).not.toBe(before?.templateId);
    const ids = next.records.map((record) => record.templateId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('lets the host close the room into a vote and a scored podium', () => {
    let state = hostInGame();
    state = reducer(state, { type: 'complete', now: 1_200_000 });
    state = reducer(state, { type: 'dismiss-alert', now: 1_200_100 });
    state = reducer(state, { type: 'ask-finish' });
    expect(state.confirm).toBe('close');
    state = reducer(state, { type: 'confirm-finish', now: 1_300_000 });
    expect(state.screen).toBe('summary');
    expect(state.records.filter((record) => record.playerId !== 'you' && record.status !== 'active').length).toBe(12);
    state = reducer(state, { type: 'start-voting' });
    expect(state.screen).toBe('vote');
    let guard = 0;
    while (state.screen === 'vote' && guard < 40) {
      state = reducer(state, { type: 'choose', choice: guard % 4 === 0 ? 'reject' : 'approve' });
      state = reducer(state, { type: 'next-vote' });
      guard += 1;
    }
    expect(state.screen).toBe('podium');
    expect(completedMissions(state.records).every((record) => record.voteResult)).toBe(true);
    const board = standings(state.players, state.records);
    expect(board[0].rank).toBe(1);
    expect(board.some((row) => row.skips > 0)).toBe(true);
    expect(board.some((row) => row.score !== 0)).toBe(true);
  });

  it('lets a joined player leave without closing the room', () => {
    let state = createState('en');
    state = reducer(state, { type: 'open-join' });
    state = reducer(state, { type: 'join-draft', value: '12ab4821' });
    expect(state.joinDraft).toBe('124821');
    state = reducer(state, { type: 'submit-join' });
    state = reducer(state, { type: 'name-draft', value: 'Noam' });
    state = reducer(state, { type: 'submit-name' });
    expect(state.players.some((player) => player.isSim)).toBe(false);
    state = withTestRoster(state);
    expect(state.players.find((player) => player.isHost)?.isSim).toBe(true);
    state = reducer(state, { type: 'mark-all' });
    state = reducer(state, { type: 'start', now: 50 });
    expect(state.screen).toBe('lobby');
    state = reducer(state, { type: 'start', now: 50, auto: true });
    expect(state.screen).toBe('game');
    state = reducer(state, { type: 'ask-finish' });
    expect(state.confirm).toBe('ready');
    state = reducer(state, { type: 'confirm-finish', now: 80 });
    expect(state.screen).toBe('game');
    expect(state.players.find((player) => player.isYou)?.finishReady).toBe(true);
    state = reducer(state, { type: 'ask-leave' });
    expect(state.confirm).toBe('leave');
    state = reducer(state, { type: 'confirm-finish', now: 90 });
    expect(state.screen).toBe('left');
    expect(state.players.find((player) => player.isYou)?.left).toBe(true);
    expect(state.players.some((player) => player.isSim && !player.left)).toBe(true);
  });

  it('does not enter the lobby without a name', () => {
    let state = createState('he');
    state = reducer(state, { type: 'create' });
    state = reducer(state, { type: 'skip-concept' });
    state = reducer(state, { type: 'submit-name' });
    expect(state.screen).toBe('name');
  });
});

describe('back navigation', () => {
  it('walks the host back a step and keeps the name they typed', () => {
    let state = reducer(createState('he'), { type: 'create' });
    state = reducer(state, { type: 'concept-text', value: 'ערב משחקים' });
    state = reducer(state, { type: 'back' });
    expect(state.screen).toBe('home');

    state = reducer(createState('he'), { type: 'create' });
    state = reducer(state, { type: 'concept-text', value: 'ערב משחקים' });
    state = reducer(state, { type: 'confirm-concept' });
    state = reducer(state, { type: 'name-draft', value: 'נועם' });
    state = reducer(state, { type: 'back' });
    expect(state.screen).toBe('concept');
    expect(state.conceptText).toBe('ערב משחקים');
    expect(state.nameDraft).toBe('נועם');

    state = reducer(state, { type: 'confirm-concept' });
    state = reducer(state, { type: 'submit-name' });
    expect(state.screen).toBe('lobby');
    expect(state.players.every((player) => !player.isSim)).toBe(true);
    state = reducer(state, { type: 'back' });
    expect(state.screen).toBe('name');
    expect(state.nameDraft).toBe('נועם');
    expect(state.players).toEqual([]);

    state = reducer(state, { type: 'submit-name' });
    state = withTestRoster(state);
    state = reducer(state, { type: 'mark-all' });
    state = reducer(state, { type: 'start', now: 10 });
    state = reducer(state, { type: 'back' });
    expect(state.screen).toBe('game');
    expect(state.confirm).toBe('back-lobby');
    state = reducer(state, { type: 'confirm-finish', now: 11 });
    expect(state.screen).toBe('lobby');
    expect(state.records).toEqual([]);
    expect(state.players.find((player) => player.isYou)?.customName).toBe('נועם');
  });

  it('returns a joining player home, and confirms before leaving a vote', () => {
    let state = reducer(createState('en'), { type: 'open-join' });
    state = reducer(state, { type: 'back' });
    expect(state.screen).toBe('home');

    state = reducer(state, { type: 'open-join' });
    state = reducer(state, { type: 'join-draft', value: '482913' });
    state = reducer(state, { type: 'submit-join' });
    state = reducer(state, { type: 'name-draft', value: 'Noam' });
    state = reducer(state, { type: 'back' });
    expect(state.screen).toBe('home');

    state = hostInGame();
    state = reducer(state, { type: 'ask-finish' });
    state = finishRoom(state, 2_000_000);
    expect(state.screen).toBe('summary');
    state = reducer(state, { type: 'start-voting' });
    state = reducer(state, { type: 'back' });
    expect(state.confirm).toBe('back-summary');
    state = reducer(state, { type: 'confirm-finish', now: 2_000_000 });
    expect(state.screen).toBe('summary');
    state = reducer(state, { type: 'back' });
    expect(state.confirm).toBe('back-home');
    state = reducer(state, { type: 'confirm-finish', now: 2_000_000 });
    expect(state.screen).toBe('home');
  });
});

describe('lobby roster', () => {
  it('removes a guest who steps back and brings them back not ready', () => {
    let state = createState('he');
    state = reducer(state, { type: 'open-join' });
    state = reducer(state, { type: 'join-draft', value: '482913' });
    state = reducer(state, { type: 'submit-join' });
    state = reducer(state, { type: 'name-draft', value: 'נועם' });
    state = reducer(state, { type: 'submit-name' });
    expect(state.screen).toBe('lobby');
    expect(state.players.find((player) => player.isYou)).toMatchObject({ joined: true, ready: false, customName: 'נועם' });
    state = reducer(state, { type: 'ready' });
    expect(state.players.find((player) => player.isYou)?.ready).toBe(true);
    state = reducer(state, { type: 'back' });
    expect(state.screen).toBe('name');
    expect(state.players).toEqual([]);
    expect(state.nameDraft).toBe('נועם');
    state = reducer(state, { type: 'submit-name' });
    expect(state.screen).toBe('lobby');
    expect(state.players.find((player) => player.isYou)).toMatchObject({ joined: true, ready: false, customName: 'נועם' });
  });

  it('readies the host on entry and drops them from the list until they come back', () => {
    let state = createState('he');
    state = reducer(state, { type: 'create' });
    state = reducer(state, { type: 'skip-concept' });
    state = reducer(state, { type: 'name-draft', value: 'נועם' });
    state = reducer(state, { type: 'submit-name' });
    expect(state.players.find((player) => player.isYou)).toMatchObject({ isHost: true, joined: true, ready: true });
    expect(state.players.every((player) => !player.isSim)).toBe(true);
    expect(canStart(state.players)).toBe(false);
    const seated = withTestRoster(state).players;
    const othersWaiting = seated.map((player) => (player.isSim ? { ...player, joined: true, ready: false } : player));
    expect(canStart(othersWaiting)).toBe(false);
    const othersReady = othersWaiting.map((player) => (player.isSim ? { ...player, ready: true } : player));
    expect(canStart(othersReady)).toBe(true);
    state = reducer(state, { type: 'back' });
    expect(state.screen).toBe('name');
    expect(state.players).toEqual([]);
    expect(state.nameDraft).toBe('נועם');
    state = reducer(state, { type: 'submit-name' });
    expect(state.players.find((player) => player.isYou)).toMatchObject({ joined: true, ready: true, customName: 'נועם' });
  });
});

describe('completion popup and guesses', () => {
  it('clears a stacked popup in one dismiss and deals exactly one new mission', () => {
    let state = hostInGame();
    const yours = state.records.find((record) => record.playerId === 'you' && record.status === 'active')!;
    const sim = state.records.find((record) => record.playerId === 'sim-yossi' && record.status === 'active')!;
    state = {
      ...state,
      records: state.records.map((record) =>
        record.id === yours.id || record.id === sim.id ? { ...record, status: 'completed', resolvedAt: 5 } : record,
      ),
      alerts: [
        { source: 'sim', missionId: sim.id },
        { source: 'user', missionId: yours.id },
        { source: 'sim', missionId: sim.id },
      ],
    };
    const next = reducer(state, { type: 'dismiss-alert', now: 6 });
    expect(next.alerts).toEqual([]);
    expect(next.records.filter((record) => record.playerId === 'you' && record.status === 'active')).toHaveLength(1);
    const again = reducer(next, { type: 'dismiss-alert', now: 7 });
    expect(again.records.filter((record) => record.playerId === 'you' && record.status === 'active')).toHaveLength(1);
  });

  it('clears a simulated popup without dealing the player another mission', () => {
    const state = hostInGame();
    const activeId = state.records.find((record) => record.playerId === 'you' && record.status === 'active')!.id;
    const next = reducer(
      { ...state, alerts: [{ source: 'sim', missionId: 'a' }, { source: 'sim', missionId: 'b' }] },
      { type: 'dismiss-alert', now: 8 },
    );
    expect(next.alerts).toEqual([]);
    expect(next.records.find((record) => record.playerId === 'you' && record.status === 'active')?.id).toBe(activeId);
  });

  it('approves the missions still waiting and keeps a vote that already landed', () => {
    let state = hostInGame();
    state = reducer(state, { type: 'ask-finish' });
    state = finishRoom(state, 9_000_000);
    state = reducer(state, { type: 'start-voting' });
    const first = completedMissions(state.records)[0];
    state = reducer(state, { type: 'choose', choice: 'reject' });
    state = reducer(state, { type: 'next-vote' });
    const kept = state.records.find((record) => record.id === first.id)?.voteResult;
    expect(kept).toBeTruthy();
    state = reducer(state, { type: 'approve-all' });
    expect(state.screen).toBe('podium');
    expect(state.records.find((record) => record.id === first.id)?.voteResult).toBe(kept);
    expect(completedMissions(state.records).filter((record) => record.id !== first.id).every((record) => record.voteResult === 'approved')).toBe(true);
    expect(state.records.filter((record) => record.status === 'skipped').every((record) => pointsFor(record) === -1)).toBe(true);
  });

  it('stores a free-text guess that does not copy the mission, and the prototype trigger is gated', () => {
    const state = hostInGame();
    const yossi = state.records.find((record) => record.playerId === 'sim-yossi' && record.status === 'active')!;
    const yours = state.records.find((record) => record.playerId === 'you' && record.status === 'active')!;
    const phrase = 'דניאל היה צריך להגיד 17';
    expect(phrase).not.toBe(yossi.he);
    expect(phrase).not.toBe(yossi.en);
    expect(demoCatch(state, 'sim-yossi', 50, false)).toBe(state);
    const lobby = reducer(createState('he'), { type: 'create' });
    expect(reducer(lobby, { type: 'demo-catch', playerId: 'sim-yossi', now: 1 })).toBe(lobby);

    const caught = reducer(state, { type: 'demo-catch', playerId: 'sim-yossi', now: 50 });
    expect(caught.alerts).toEqual([{ source: 'sim', missionId: yossi.id }]);
    expect(caught.records.find((record) => record.id === yossi.id)?.status).toBe('completed');
    expect(caught.records.find((record) => record.id === yours.id)?.status).toBe('active');
    expect(caught.records.some((record) => record.playerId === 'sim-yossi' && record.status === 'active' && record.id !== yossi.id)).toBe(true);

    let next = reducer(caught, { type: 'submit-guess', missionId: yossi.id, who: 'יוסי', what: phrase, now: 60 });
    expect(next.guesses[0]).toMatchObject({ who: 'יוסי', what: phrase, caught: null });
    next = reducer(next, { type: 'ask-finish' });
    next = finishRoom(next, 90);
    next = reducer(next, { type: 'start-voting' });
    next = { ...next, voteIndex: completedMissions(next.records).findIndex((record) => record.id === yossi.id) };
    expect(summaryMark(next.records.find((record) => record.id === yossi.id)!, next.guesses)).toBe('guessed');
    next = reducer(next, { type: 'judge-guess', id: next.guesses[0].id, caught: true });
    expect(next.records.find((record) => record.id === yossi.id)?.voteResult).toBe('caught');
    expect(next.pendingChoice).toBeNull();
    next = reducer(next.screen === 'vote' ? next : { ...next, screen: 'vote' }, { type: 'approve-all' });
    const mission = next.records.find((record) => record.id === yossi.id)!;
    expect(mission.voteResult).toBe('caught');
    expect(pointsFor(mission, next.guesses)).toBe(-1);
    const row = scorePlayer(next.records, 'sim-yossi', next.guesses);
    const rest = scorePlayer(next.records.filter((record) => record.id !== yossi.id), 'sim-yossi', next.guesses);
    expect(row.caught).toBe(rest.caught + 1);
    expect(row.approved).toBe(rest.approved);
    expect(row.score).toBe(rest.score - 1);
    expect(scorePlayer(next.records, 'you', next.guesses).score).toBe(scorePlayer(next.records, 'you', next.guesses.map((guess) => ({ ...guess, caught: null }))).score + 1);
    expect(summaryMark(mission, next.guesses)).toBe('caught');
  });

  it('keeps the fast-forward behind the prototype flag', () => {
    const state = hostInGame();
    expect(PROTOTYPE_MODE).toBe(true);
    expect(withSkipBypass(state, false).skipBypass).toBe(false);
    expect(reducer(state, { type: 'fast-forward' }).skipBypass).toBe(true);
  });

  it('stores an "I know who it is" guess and deducts −1 only after the room marks them caught', () => {
    let state = hostInGame();
    const sim = state.records.find((record) => record.playerId === 'sim-yossi' && record.status === 'active')!;
    state = {
      ...state,
      records: state.records.map((record) => (record.id === sim.id ? { ...record, status: 'completed', resolvedAt: 1 } : record)),
      alerts: [{ source: 'sim', missionId: sim.id }],
    };
    const blank = reducer(state, { type: 'submit-guess', missionId: sim.id, who: '   ', what: 'לחיים', now: 2 });
    expect(blank.guesses).toHaveLength(0);
    expect(blank.alerts).toHaveLength(1);
    state = reducer(state, { type: 'submit-guess', missionId: sim.id, who: 'יוסי', what: 'לחיים על יוסי', now: 2 });
    expect(state.alerts).toEqual([]);
    expect(state.guesses[0]).toMatchObject({ who: 'יוסי', what: 'לחיים על יוסי', caught: null, missionId: sim.id, guesserId: 'you' });
    const active = state.records.find((record) => record.playerId === 'you' && record.status === 'active');
    expect(active).toBeTruthy();
    expect(active?.id).not.toBe(sim.id);

    state = reducer(state, { type: 'ask-finish' });
    state = finishRoom(state, 9_000_000);
    state = reducer(state, { type: 'start-voting' });
    const index = completedMissions(state.records).findIndex((record) => record.id === sim.id);
    state = { ...state, voteIndex: index };
    const blocked = reducer(state, { type: 'choose', choice: 'approve' });
    expect(blocked.pendingChoice).toBeNull();
    const released = reducer(state, { type: 'judge-guess', id: state.guesses[0].id, caught: false });
    expect(scorePlayer(released.records, 'sim-yossi', released.guesses).caught).toBe(0);
    expect(scorePlayer(released.records, 'you', released.guesses).score).toBe(scorePlayer(state.records, 'you', state.guesses).score - 1);
    expect(reducer(released, { type: 'choose', choice: 'approve' }).pendingChoice).toBe('approve');
    state = reducer(state, { type: 'judge-guess', id: state.guesses[0].id, caught: true });
    const mission = state.records.find((record) => record.id === sim.id)!;
    expect(state.screen).toBe('vote');
    expect(state.voteIndex).toBe(index);
    expect(mission.voteResult).toBe('caught');
    expect(pointsFor(mission, state.guesses)).toBe(-1);
    expect(copy.he.catchVoteLine(5, 5)).toBe('5/5 הצביעו: עלו עליו');
    expect(copy.en.catchVoteLine(5, 5)).toBe('5/5 voted: Caught');
    expect(copy.he.statusCaught).toBe('עלו עליו · −1');
    expect(copy.en.statusCaught).toBe('Caught · −1');
    expect(pointsFor(mission, state.guesses)).not.toBe(POINTS[mission.difficulty]);
    expect(state.pendingChoice).toBeNull();
    state = reducer(state.screen === 'vote' ? state : { ...state, screen: 'vote' }, { type: 'approve-all' });
    expect(state.screen).toBe('podium');
    expect(state.guesses[0].caught).toBe(true);
    expect(state.records.find((record) => record.id === sim.id)?.voteResult).toBe('caught');
    const row = scorePlayer(state.records, 'sim-yossi', state.guesses);
    const rest = scorePlayer(state.records.filter((record) => record.id !== sim.id), 'sim-yossi', state.guesses);
    expect(row.caught).toBe(rest.caught + 1);
    expect(row.approved).toBe(rest.approved);
    expect(row.score).toBe(rest.score - 1);
  });

  it('confirms a pending catch when the host approves every mission', () => {
    let state = hostInGame();
    const sim = state.records.find((record) => record.playerId === 'sim-noa' && record.status === 'active')!;
    state = {
      ...state,
      records: state.records.map((record) => (record.id === sim.id ? { ...record, status: 'completed', resolvedAt: 1 } : record)),
      alerts: [{ source: 'sim', missionId: sim.id }],
    };
    state = reducer(state, { type: 'submit-guess', missionId: sim.id, who: 'נועה', what: 'שיר', now: 2 });
    state = reducer(state, { type: 'ask-finish' });
    state = finishRoom(state, 9_000_000);
    state = reducer(state, { type: 'start-voting' });
    state = reducer(state, { type: 'approve-all' });
    expect(state.screen).toBe('podium');
    expect(state.guesses[0].caught).toBe(true);
    const charged = scorePlayer(state.records, 'sim-noa', state.guesses);
    expect(charged.caught).toBe(1);
    expect(state.records.find((record) => record.id === sim.id)?.voteResult).toBe('caught');
  });
});

describe('generic prompts', () => {
  it('offers only generic themes and names', () => {
    const text = [
      ...CONCEPT_PROMPTS.flatMap((prompt) => [prompt.he, prompt.en]),
      ...NAME_HINTS.he,
      ...NAME_HINTS.en,
      ...Object.values(copy.he).filter((value): value is string => typeof value === 'string'),
      ...Object.values(copy.en).filter((value): value is string => typeof value === 'string'),
    ].join('\n');
    expect(text).not.toMatch(BANNED);
    expect(copy.he.tagline).toBe('המשחק שבונה משימות על האירוע שלך ועל החברים שלך');
    expect(copy.en.tagline).toBe('The party game that builds secret missions around your event and your friends');
    expect(copy.he.guessOf('יעל')).toBe('ניחוש של יעל:');
    expect(copy.en.guessOf('Yael')).toBe('Yael guessed:');
    expect(NAME_HINTS.he).toHaveLength(NAME_HINTS.en.length);
    expect(CONCEPT_PROMPTS.length).toBeGreaterThanOrEqual(8);
    const picked = pickPromptIndexes(4, () => 0.5);
    expect(picked).toHaveLength(4);
    expect(new Set(picked).size).toBe(4);
  });

  it('still builds a room link from a sandboxed or file URL', () => {
    expect(roomUrl('about:srcdoc', '482913')).toBe('about:srcdoc?room=482913');
    expect(roomUrl('file:///tmp/qovert.html', '482913')).toContain('room=482913');
    expect(roomUrl('not a url', '482913')).toBe('?room=482913');
    expect(publicJoinLink('482913')).toBe('https://chenfru.github.io/Qovert/?room=482913');
  });

  it('opens the join screen with a room code from the link', () => {
    const state = createState('he', '482913');
    expect(state.screen).toBe('join');
    expect(state.joinDraft).toBe('482913');
    expect(state.roomCode).toBe('482913');
    expect(state.role).toBe('player');
  });
});

describe('plans and skip penalties', () => {
  function penalties(tier: 'free' | 'premium' | 'vip', count: number) {
    let state = hostInGame();
    if (tier !== 'free') state = reducer(state, { type: 'purchase', tier });
    const scores: number[] = [];
    for (let step = 0; step < count; step += 1) {
      const active = state.records.find((record) => record.playerId === 'you' && record.status === 'active');
      expect(active).toBeTruthy();
      state = reducer(state, { type: 'skip', now: active!.receivedAt + step * SKIP_LOCK_MS });
      const skipped = state.records.find((record) => record.id === active!.id)!;
      scores.push(pointsFor(skipped));
      expect(summaryMark(skipped, [])).toBe('skipped');
    }
    return scores;
  }

  it('charges a point from the first skip on every plan', () => {
    expect(penalties('free', 3)).toEqual([-1, -1, -1]);
    clearPlan();
    expect(penalties('premium', 3)).toEqual([-1, -1, -1]);
    clearPlan();
    expect(penalties('vip', 5)).toEqual([-1, -1, -1, -1, -1]);
  });

  function burnFreeSkips(start: ReturnType<typeof hostInGame>, count: number) {
    let state = start;
    for (let step = 0; step < count; step += 1) {
      const active = state.records.find((record) => record.playerId === 'you' && record.status === 'active');
      expect(active).toBeTruthy();
      state = reducer(state, { type: 'skip', now: active!.receivedAt + step * SKIP_LOCK_MS });
      expect(state.records.find((record) => record.id === active!.id)?.status).toBe('skipped');
    }
    return state;
  }

  it('lets the next skip happen immediately', () => {
    const free = burnFreeSkips(hostInGame(), 1);
    const second = free.records.find((record) => record.playerId === 'you' && record.status === 'active')!;
    const opened = reducer(free, { type: 'skip', now: second.receivedAt });
    expect(opened.records.find((record) => record.id === second.id)?.status).toBe('skipped');
    expect(pointsFor(opened.records.find((record) => record.id === second.id)!)).toBe(-1);
  });

  it('does not skip a mission when a rewarded ad finishes', () => {
    const state = hostInGame();
    const active = state.records.find((record) => record.playerId === 'you' && record.status === 'active')!;
    const early = reducer(state, { type: 'reward-skip', completed: false, now: active.receivedAt + 1000 });
    expect(early.records.find((record) => record.id === active.id)?.status).toBe('active');
    const done = reducer(state, { type: 'reward-skip', completed: true, now: active.receivedAt + 1000 });
    expect(done.records.find((record) => record.id === active.id)?.status).toBe('active');
    expect(done.skipUnlockedId).toBe(active.id);
    const paid = reducer(hostInGame(), { type: 'purchase', tier: 'premium' });
    const paidActive = paid.records.find((record) => record.playerId === 'you' && record.status === 'active')!;
    expect(reducer(paid, { type: 'reward-skip', completed: true, now: paidActive.receivedAt + 1000 }).records.find((record) => record.id === paidActive.id)?.status).toBe('active');
  });

  it('moves straight to summary on close (interstitial now triggers on podium transition)', () => {
    let free = reducer(hostInGame(), { type: 'ask-finish' });
    free = reducer(free, { type: 'confirm-finish', now: 9 });
    expect(free.screen).toBe('summary');

    let vip = reducer(hostInGame(), { type: 'purchase', tier: 'vip' });
    vip = reducer(reducer(vip, { type: 'ask-finish' }), { type: 'confirm-finish', now: 9 });
    expect(vip.screen).toBe('summary');
    let premium = reducer(hostInGame(), { type: 'purchase', tier: 'premium' });
    premium = reducer(reducer(premium, { type: 'ask-finish' }), { type: 'confirm-finish', now: 9 });
    expect(premium.screen).toBe('summary');
  });

  it('remembers a purchase until the prototype resets it', () => {
    const bought = reducer(createState('he'), { type: 'purchase', tier: 'vip' });
    expect(bought.tier).toBe('vip');
    expect(readPlan()).toBe('vip');
    expect(reducer(createState('he'), { type: 'home' }).tier).toBe('vip');
    const reset = reducer(bought, { type: 'reset-plan' });
    expect(reset.tier).toBe('free');
    expect(readPlan()).toBe('free');
  });
});
