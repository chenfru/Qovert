/** @vitest-environment happy-dom */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { pointsFor, standings } from './logic';
import { parseRoomPayload } from './qr';
import { createState, reducer, type State } from './state';
import { withTestRoster } from './test-roster';
import { Screens } from './ui';
import type { MissionRecord } from './types';

function mount(state: State) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => {
    root.render(createElement(Screens, {
      state,
      now: 0,
      scanning: state.screen === 'join',
      dispatch: () => {},
      onScan: () => {},
      onScanClose: () => {},
      onComplete: () => {},
    }) as ReactNode);
  });
  return {
    host,
    unmount() {
      act(() => root.unmount());
      host.remove();
    },
  };
}

function hostGame(): State {
  let state = createState('he');
  state = reducer(state, { type: 'create' });
  state = reducer(state, { type: 'skip-concept' });
  state = reducer(state, { type: 'name-draft', value: 'Chen' });
  state = withTestRoster(reducer(state, { type: 'submit-name' }));
  state = reducer(state, { type: 'mark-all' });
  state = reducer(state, { type: 'start', now: 1 });
  return { ...state, playMode: 'online' };
}

const mission = {
  id: 'm1',
  templateId: 'solo-1',
  family: 'solo',
  playerId: 'you',
  targetId: null,
  difficulty: 'medium',
  he: 'לשיר',
  en: 'Sing',
  concept: false,
  status: 'completed',
  receivedAt: 1,
  resolvedAt: 2,
} satisfies MissionRecord;

describe('live play', () => {
  it('reads a room code from a QR payload and ignores other text', () => {
    expect(parseRoomPayload('QOVERT:4821')).toBe('4821');
    expect(parseRoomPayload('https://qovert.app/?room=123456')).toBe('123456');
    expect(parseRoomPayload('https://chenfru.github.io/Qovert/?room=482913')).toBe('482913');
    expect(parseRoomPayload('998877')).toBe('998877');
    expect(parseRoomPayload('not a room')).toBeNull();
  });

  it('scores a completed mission before a vote, and keeps a rejection at zero', () => {
    expect(pointsFor(mission)).toBe(2);
    expect(pointsFor({ ...mission, voteResult: 'approved' })).toBe(2);
    expect(pointsFor({ ...mission, voteResult: 'rejected' })).toBe(0);
    expect(pointsFor({ ...mission, voteResult: 'caught' })).toBe(-1);
  });

  it('keeps a guest in the game until they leave, and tells the others when a mission is done', () => {
    let state = createState('en');
    state = reducer(state, { type: 'open-join' });
    state = reducer(state, { type: 'join-draft', value: '482913' });
    state = reducer(state, { type: 'submit-join' });
    state = reducer(state, { type: 'name-draft', value: 'Noam' });
    state = withTestRoster(reducer(state, { type: 'submit-name' }));
    state = reducer(state, { type: 'mark-all' });
    state = reducer(state, { type: 'start', now: 50, auto: true });
    state = { ...state, playMode: 'online' };
    state = reducer(state, { type: 'ask-finish' });
    expect(state.confirm).toBe('ready');
    state = reducer(state, { type: 'confirm-finish', now: 60 });
    expect(state.screen).toBe('game');
    expect(state.players.find((player) => player.isYou)?.finishReady).toBe(true);
    const players = state.players.map((player) => (player.isSim ? { ...player, doneCount: 1 } : player));
    const alerted = reducer(state, {
      type: 'live-pull',
      status: 'playing',
      players,
      records: state.records,
      guesses: [],
      host: false,
      votingPhase: 'idle',
    });
    expect(alerted.alerts.some((alert) => alert.source === 'remote')).toBe(true);
    const quiet = reducer({ ...state, gameMode: 'couple', alerts: [] }, {
      type: 'live-pull',
      status: 'playing',
      players,
      records: state.records,
      guesses: [],
      host: false,
      gameMode: 'couple',
    });
    expect(quiet.alerts.some((alert) => alert.source === 'remote')).toBe(true);
    state = reducer(state, { type: 'ask-leave' });
    state = reducer(state, { type: 'confirm-finish', now: 70 });
    expect(state.screen).toBe('left');
  });

  it('keeps every phone on the same vote until the room advances', () => {
    let state = hostGame();
    state = reducer(state, { type: 'complete', now: 10 });
    state = reducer(state, { type: 'dismiss-alert', now: 11 });
    state = reducer(state, { type: 'ask-finish' });
    state = reducer(state, { type: 'confirm-finish', now: 12 });
    expect(state.screen).toBe('summary');
    expect(state.votePush).toEqual({ kind: 'phase', phase: 'summary' });
    state = reducer(state, { type: 'start-voting' });
    expect(state.screen).toBe('summary');
    expect(state.votePush).toEqual({ kind: 'phase', phase: 'voting' });
    const voting = reducer({ ...state, votePush: null }, {
      type: 'live-pull',
      status: 'summary',
      players: state.players,
      records: state.records,
      guesses: [],
      host: true,
      votingPhase: 'voting',
      votingIndex: 0,
      ballots: [],
    });
    expect(voting.screen).toBe('vote');
    expect(voting.voteIndex).toBe(0);
    const guest = reducer({ ...voting, role: 'player' }, {
      type: 'live-pull',
      status: 'summary',
      players: voting.players,
      records: voting.records,
      guesses: [],
      host: false,
      votingPhase: 'voting',
      votingIndex: 0,
      ballots: [],
    });
    expect(guest.screen).toBe('vote');
    expect(guest.voteIndex).toBe(voting.voteIndex);
    const cast = reducer(voting, { type: 'choose', choice: 'approve' });
    expect(cast.screen).toBe('vote');
    expect(cast.votePush).toMatchObject({ kind: 'ballot', index: 0, choice: 'approved' });
    expect(reducer(cast, { type: 'next-vote' }).screen).toBe('vote');
    const done = reducer(cast, {
      type: 'live-pull',
      status: 'finished',
      players: cast.players.map((player) => ({ ...player, score: player.isYou ? 2 : 0 })),
      records: cast.records,
      guesses: [],
      host: true,
      votingPhase: 'podium',
      votingIndex: 1,
      ballots: cast.ballots,
      adFree: true,
    });
    expect(done.screen).toBe('podium');
    expect(standings(done.players, done.records, done.guesses).some((row) => row.score > 0)).toBe(true);
  });

  it('does not offer a demo or a live-mode switch on the home screen', () => {
    for (const lang of ['he', 'en'] as const) {
      const view = mount(createState(lang));
      const text = view.host.textContent ?? '';
      expect(view.host.querySelector('[data-testid="play-mode"]')).toBeNull();
      expect(view.host.querySelector('[data-testid="mode-demo"]')).toBeNull();
      expect(view.host.querySelector('[data-testid="mode-online"]')).toBeNull();
      expect(view.host.querySelector('[data-testid="continue-offline"]')).toBeNull();
      expect(text.includes('משחק חי')).toBe(false);
      expect(text.includes('גרסת דמו')).toBe(false);
      expect(text.includes('דמו לא מקוון')).toBe(false);
      expect(text.includes('Live room')).toBe(false);
      expect(text.includes('Live game')).toBe(false);
      expect(text.includes('Offline demo')).toBe(false);
      view.unmount();
    }
  });
});
