/** @vitest-environment happy-dom */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { showBanner } from './admob';
import { homeMissions } from './catalog';
import { copy } from './i18n';
import { approvedDifficulties, canStart } from './logic';
import { selectNextHost } from './presence';
import { clearMissionHistory } from './safe';
import { createState, reducer, type State } from './state';
import { asLocal, withTestRoster } from './test-roster';
import { setIntroDismissed } from './guide';
import { SKIP_LOCK_MS } from './types';
import { Screens } from './ui';

const CONCEPT = 'יום הולדת, 12 חברים של יעל, אוהבים לרוץ, לטייל ולבשל';
const HOME_FORBIDDEN = [
  'כרטיס',
  'כרטיסים',
  'מלצר',
  'ברמן',
  'מועדון',
  'מסעדה',
  'חוף',
  'קניון',
  'זר ברחוב',
  'קוביה',
  'קוביות',
  'מעלית',
  'ticket',
  'business card',
  'dice',
  'waiter',
  'bartender',
  'restaurant',
  'nightclub',
  'beach',
  'mall',
  'elevator',
  'stranger',
];
const ENGLISH_FORBIDDEN = HOME_FORBIDDEN.filter((word) => /^[a-z]/i.test(word));
const HEBREW_FORBIDDEN = HOME_FORBIDDEN.filter((word) => !/^[a-z]/i.test(word));

function mount(state: State) {
  setIntroDismissed(true);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => {
    root.render(createElement(Screens, {
      state,
      now: 0,
      scanning: false,
      dispatch: () => {},
      onScan: () => {},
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

function hostInGame() {
  clearMissionHistory();
  let state = asLocal(createState('he'));
  state = reducer(state, { type: 'create' });
  state = reducer(state, { type: 'concept-text', value: CONCEPT });
  state = reducer(state, { type: 'confirm-concept' });
  state = reducer(state, { type: 'name-draft', value: 'נועם' });
  state = reducer(state, { type: 'submit-name' });
  state = withTestRoster(state);
  state = reducer(state, { type: 'mark-all' });
  expect(canStart(state.players)).toBe(true);
  state = reducer(state, { type: 'start', now: 1_000_000 });
  expect(state.screen).toBe('game');
  return state;
}

describe('playtest batch', () => {
  it('never deals the same skipped mission id or text twice in a row', () => {
    let state = hostInGame();
    const seen = new Set<string>();
    const texts = new Set<string>();
    for (let step = 0; step < 6; step += 1) {
      const active = state.records.find((record) => record.playerId === 'you' && record.status === 'active');
      expect(active).toBeTruthy();
      expect(seen.has(active!.templateId)).toBe(false);
      expect(texts.has(active!.he)).toBe(false);
      seen.add(active!.templateId);
      texts.add(active!.he);
      state = reducer(state, { type: 'skip', now: active!.receivedAt + step * SKIP_LOCK_MS });
    }
  });

  it('keeps an online skip off the table and out of the used set', () => {
    const playing = { ...hostInGame(), playMode: 'online' as const };
    const first = playing.records.find((record) => record.playerId === 'you' && record.status === 'active');
    const skipped = reducer(playing, { type: 'skip', now: first!.receivedAt });
    expect(skipped.records.some((record) => record.playerId === 'you' && record.status === 'active')).toBe(false);
    expect(skipped.usedIds).toContain(first!.templateId);
  });

  it('keeps עליתי עליך out of a group game and on the couple screen and popup', () => {
    const playing = hostInGame();
    const open = mount(playing);
    expect(open.host.querySelector('[data-testid=catch-you]')).toBeNull();
    expect(open.host.textContent).not.toContain('עליתי עליך');
    expect(open.host.querySelector('[data-testid=finish-btn]')?.textContent).toBe('לסיים משחק');
    open.unmount();

    const during = mount({
      ...playing,
      alerts: [{ source: 'remote', missionId: 'done-sim-yossi-1' }],
    });
    expect(during.host.textContent).not.toContain('עליתי עליך');
    expect(during.host.querySelector('[data-testid=catch-you-alert]')).toBeNull();
    expect(during.host.querySelector('[data-testid=know-who]')?.textContent).toBe('אני יודע מי זה!');
    expect(during.host.querySelector('[data-testid=alert-ok]')?.textContent).toBe('קיבלתי');
    const knowWho = during.host.querySelector('[data-testid=know-who]') as HTMLButtonElement;
    act(() => knowWho.click());
    expect(during.host.querySelector('[data-testid=guess-who]')).toBeTruthy();
    expect(during.host.querySelector('[data-testid=guess-what]')).toBeTruthy();
    expect(during.host.querySelector('[data-testid=guess-submit]')?.textContent).toBe('שליחת ניחוש');
    during.unmount();

    const couple = mount({
      ...playing,
      gameMode: 'couple',
      alerts: [{ source: 'remote', missionId: 'done-partner' }],
    });
    expect(couple.host.querySelector('[data-testid=catch-btn]')).toBeNull();
    expect(couple.host.querySelector('[data-testid=catch-you-alert]')?.textContent).toBe('עליתי עליך');
    expect(couple.host.querySelector('[data-testid=know-who]')).toBeNull();
    expect(couple.host.querySelector('[data-testid=alert-ok]')?.textContent).toBe('קיבלתי');
    couple.unmount();

    const guest = mount({ ...playing, role: 'player', alerts: [{ source: 'remote', missionId: 'done-sim-yossi-2' }] });
    expect(guest.host.querySelector('[data-testid=finish-btn]')?.textContent).toBe('סיימתי');
    expect(guest.host.querySelector('[data-testid=know-who]')?.textContent).toBe('אני יודע מי זה!');
    expect(guest.host.textContent).not.toContain('עליתי עליך');
    guest.unmount();
  });

  it('shows approved difficulty points on the podium', () => {
    expect(copy.he.difficultySummary(2, 1, 1)).toBe('2 קל (+2) · 1 בינוני (+2) · 1 קשה (+3)');
    expect(copy.en.difficultySummary(2, 1, 1)).toBe('2 easy (+2) · 1 medium (+2) · 1 hard (+3)');
    const playing = hostInGame();
    const yours = playing.records.filter((record) => record.playerId === 'you');
    const records = playing.records.map((record) => (
      record.playerId === 'you' ? { ...record, status: 'completed' as const, difficulty: 'hard' as const, voteResult: 'approved' as const } : record
    ));
    expect(approvedDifficulties(records, 'you').hard).toBe(yours.length);
    const page = mount({ ...playing, screen: 'podium', records });
    expect(page.host.querySelector('[data-testid=difficulty-you]')?.textContent).toBe(`${yours.length} קשה (+${yours.length * 3})`);
    page.unmount();
  });

  it('keeps the no-concept home pool large and free of invented venues', () => {
    const home = homeMissions();
    const texts = new Set(home.map((mission) => mission.he));
    expect(texts.size).toBeGreaterThanOrEqual(3000);
    const hits = home.flatMap((mission) => {
      const hebrew = HEBREW_FORBIDDEN.filter((word) => mission.he.includes(word));
      const english = ENGLISH_FORBIDDEN.filter((word) => new RegExp(`\\b${word}\\b`, 'i').test(mission.en));
      return [...hebrew, ...english].map((word) => `${mission.id} ${word}`);
    });
    expect(hits).toEqual([]);
  });

  it('asks for notification permission only when a room is entered', () => {
    const ui = readFileSync(resolve('src/ui.tsx'), 'utf8');
    const main = readFileSync(resolve('src/main.tsx'), 'utf8');
    const app = readFileSync(resolve('src/App.tsx'), 'utf8');
    expect(main).not.toContain('prepareMissionAlerts');
    expect(app).not.toContain('prepareMissionAlerts');
    const name = ui.slice(ui.indexOf('function Name'), ui.indexOf('function Lobby'));
    expect(name).toContain('prepareMissionAlerts()');
    expect(ui.match(/prepareMissionAlerts\(/g)).toHaveLength(1);
  });

  it('covers the app and website in the privacy policy and discloses local notifications', () => {
    const policy = readFileSync(resolve('public/privacy-policy.html'), 'utf8');
    expect(policy).toContain('אפליקציית ואתר Qovert');
    expect(policy).toContain('the Qovert app and website');
    expect(policy).not.toContain('גרסה 1.0');
    expect(policy).not.toContain('version 1.0');
    expect(policy).toContain('POST_NOTIFICATIONS');
    expect(policy).toContain('No push token is sent to any server');
    expect(policy).toContain('ללא שליחת Push token לשרת');
  });

  it('transfers the room to whoever sat down first', () => {
    expect(selectNextHost([
      { id: 'b', joinedAt: '2026-12-18T10:00:02Z' },
      { id: 'a', joinedAt: '2026-12-18T10:00:01Z' },
      { id: 'c', joinedAt: '2026-12-18T10:00:01Z' },
    ])?.id).toBe('a');
    expect(selectNextHost([])).toBeNull();
  });

  it('marks a lobby back and a confirmed leave as a departure', () => {
    let state = reducer(createState('he'), { type: 'create' });
    state = reducer(state, { type: 'name-draft', value: 'נועם' });
    state = reducer(state, { type: 'submit-name' });
    state = { ...state, liveRoomId: 'room-1', screen: 'lobby' };
    const backed = reducer(state, { type: 'back' });
    expect(backed.depart).toBe(true);
    expect(backed.screen).toBe('name');
    expect(reducer(backed, { type: 'departed' }).liveRoomId).toBeNull();

    const leaving = reducer({ ...state, screen: 'game', confirm: 'leave' }, { type: 'confirm-finish', now: 5 });
    expect(leaving.depart).toBe(true);
    expect(leaving.screen).toBe('left');
  });

  it('shows the same banner to a host and a guest', () => {
    const seated = { screen: 'game', alertOpen: false, guessOpen: false, rewardOpen: false, tier: 'free' as const };
    expect(showBanner(seated)).toBe(true); expect(showBanner({ ...seated, screen: 'lobby' })).toBe(false);
    expect(showBanner(seated)).toBe(true);
  });
});
