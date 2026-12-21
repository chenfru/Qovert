// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  adService,
  applyBannerHeight,
  clearAdLog,
  getAdLog,
  hasAdSupport,
  LIVE_ADMOB,
  resetPodiumInterstitialGuard,
  showBanner,
  TEST_ADMOB,
  type AdTestBridge,
} from './admob';
import { APP_BUILD, APP_VERSION } from './release';
import { createState, reducer, type State } from './state';
import type { MissionRecord, Player } from './types';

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

function makeActiveMission(id: string, receivedAt = 1000): MissionRecord {
  return {
    id,
    templateId: `tpl-${id}`,
    family: `fam-${id}`,
    playerId: 'you',
    targetId: 'p2',
    he: `משימה ${id}`,
    en: `Mission ${id}`,
    difficulty: 'medium',
    concept: false,
    status: 'active',
    receivedAt,
  };
}

function gameState(gameMode: 'couple' | 'group'): State {
  const players =
    gameMode === 'couple'
      ? [makePlayer('you', 'חן', { isHost: true }), makePlayer('p2', 'שותף')]
      : [makePlayer('you', 'חן', { isHost: true }), makePlayer('p2', 'שחקן-2'), makePlayer('p3', 'שחקן-3')];
  const base = createState('he', '104409');
  return {
    ...base,
    playMode: 'online',
    gameMode,
    role: 'host',
    screen: 'game',
    liveRoomId: `room-${gameMode}`,
    liveSelfId: 'you',
    livePublished: true,
    players,
    records: [
      { ...makeActiveMission('skip-1', 100), status: 'skipped', resolvedAt: 200 },
      { ...makeActiveMission('skip-2', 300), status: 'skipped', resolvedAt: 400 },
      makeActiveMission('active-3', 500),
    ],
  };
}

describe('v21 Android AdMob fixes (1.0.19 / build 21)', () => {
  beforeEach(() => {
    clearAdLog();
    resetPodiumInterstitialGuard();
    applyBannerHeight(0);
    delete window.__QOVERT_AD_TEST_BRIDGE__;
    document.querySelector('[data-testid="simulated-ad-banner"]')?.remove();
    document.querySelector('[data-testid="simulated-ad-interstitial"]')?.remove();
  });

  afterEach(() => {
    delete window.__QOVERT_AD_TEST_BRIDGE__;
    document.querySelector('[data-testid="simulated-ad-banner"]')?.remove();
    document.querySelector('[data-testid="simulated-ad-interstitial"]')?.remove();
  });

  it('exposes visible version 1.0.19 build 21 and keeps live & test AdMob units intact', () => {
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(APP_BUILD).toBeGreaterThanOrEqual(21);
    expect(LIVE_ADMOB.banner).toBe('ca-app-pub-5443439756664149/3537662891');
    expect(LIVE_ADMOB.interstitial).toBe('ca-app-pub-5443439756664149/3024500883');
    expect(LIVE_ADMOB.rewarded).toBe('ca-app-pub-5443439756664149/4800616984');
    expect(TEST_ADMOB.banner).toBe('ca-app-pub-3940256099942544/6300978111');
  });

  it('1) Banner stays active throughout playing phase (even with alerts) and hides outside game', async () => {
    const base = { screen: 'game', alertOpen: false, guessOpen: false, rewardOpen: false, tier: 'free' as const };
    expect(showBanner(base)).toBe(true);
    expect(showBanner({ ...base, alertOpen: true })).toBe(true);
    for (const screen of ['home', 'join', 'concept', 'name', 'lobby', 'summary', 'vote', 'podium', 'interstitial', 'left']) {
      expect(showBanner({ ...base, screen })).toBe(false);
    }
    expect(showBanner({ ...base, guessOpen: true })).toBe(false);
    expect(showBanner({ ...base, rewardOpen: true })).toBe(false);
    expect(showBanner({ ...base, roomAdFree: true })).toBe(false);

    window.__QOVERT_AD_TEST_BRIDGE__ = { banner: 'loaded', bannerHeight: 64 };
    expect(hasAdSupport()).toBe(true);
    const shown = await adService.showBanner();
    expect(shown).toBe('simulated');
    expect(document.documentElement.style.getPropertyValue('--ad-banner-height')).toBe('64px');
    expect(document.documentElement.dataset.adBannerActive).toBe('true');
    expect(document.querySelector('[data-testid="simulated-ad-banner"]')).not.toBeNull();

    await adService.hideBanner();
    expect(document.documentElement.style.getPropertyValue('--ad-banner-height')).toBe('0px');
    expect(document.documentElement.dataset.adBannerActive).toBe('false');
    expect(document.querySelector('[data-testid="simulated-ad-banner"]')).toBeNull();

    // Failed banner resets height to 0 and logs banner_failed
    window.__QOVERT_AD_TEST_BRIDGE__ = { banner: 'failed' };
    const failed = await adService.showBanner();
    expect(failed).toBe('failed');
    expect(document.documentElement.style.getPropertyValue('--ad-banner-height')).toBe('0px');
    expect(getAdLog().some((e) => e.event === 'banner_failed')).toBe(true);
  });

  it('2) Rewarded skip: identical in couple & group, early close unlocks 0, completed ad unlocks strictly 1 skip', async () => {
    for (const mode of ['couple', 'group'] as const) {
      const state = gameState(mode);
      const active = state.records.find((r) => r.status === 'active')!;

      // Early close -> must NOT unlock skip
      window.__QOVERT_AD_TEST_BRIDGE__ = { rewarded: 'closed_early' };
      const earlyResult = await adService.showRewarded();
      expect(earlyResult).toBe('closed');
      const afterEarly = reducer(state, { type: 'reward-skip', completed: false, now: 600 });
      expect(afterEarly.skipUnlockedId).toBeNull();
      // Attempting skip while locked is ignored
      const blockedSkip = reducer(afterEarly, { type: 'skip', now: 601 });
      expect(blockedSkip.records.filter((r) => r.status === 'skipped')).toHaveLength(2);

      // Failed ad -> must NOT unlock skip
      window.__QOVERT_AD_TEST_BRIDGE__ = { rewarded: 'failed' };
      const failedResult = await adService.showRewarded();
      expect(failedResult).toBe('failed');

      // Completed rewarded ad -> unlocks active mission for exactly 1 skip
      window.__QOVERT_AD_TEST_BRIDGE__ = { rewarded: 'loaded' };
      const earnedResult = await adService.showRewarded();
      expect(earnedResult).toBe('rewarded');
      const unlocked = reducer(state, { type: 'reward-skip', completed: true, now: 700 });
      expect(unlocked.skipUnlockedId).toBe(active.id);

      // Pressing skip consumes the single unlock, increments skip count to 3, and clears skipUnlockedId
      const afterSkip = reducer(unlocked, { type: 'skip', now: 701 });
      expect(afterSkip.skipUnlockedId).toBeNull();
      expect(afterSkip.records.filter((r) => r.status === 'skipped')).toHaveLength(3);
    }
  });

  it('3) Interstitial on podium transition: preloads, fires strictly once per room, fails open without blocking', async () => {
    const bridge: AdTestBridge = { interstitial: 'loaded', interstitialDurationMs: 10 };
    window.__QOVERT_AD_TEST_BRIDGE__ = bridge;

    const preloaded = await adService.preloadInterstitial();
    expect(preloaded).toBe(true);

    const first = await adService.showPodiumInterstitial('room-104409');
    expect(first).toBe('shown');

    // Second call for same room MUST be skipped (never shown twice)
    const second = await adService.showPodiumInterstitial('room-104409');
    expect(second).toBe('skipped');
    expect(getAdLog().filter((e) => e.event === 'interstitial_shown')).toHaveLength(1);
    expect(getAdLog().some((e) => e.event === 'interstitial_skipped_duplicate')).toBe(true);

    // Failed interstitial fails open cleanly
    window.__QOVERT_AD_TEST_BRIDGE__ = { interstitial: 'failed' };
    const failed = await adService.showPodiumInterstitial('room-failed-1');
    expect(failed).toBe('failed');
    expect(getAdLog().some((e) => e.event === 'interstitial_failed')).toBe(true);
  });

  it('4) Group close goes straight to summary (interstitial moved to podium transition)', () => {
    const state: State = {
      ...gameState('group'),
      confirm: 'close',
    };
    const closed = reducer(state, { type: 'confirm-finish', now: 1000 });
    expect(closed.screen).toBe('summary');
  });
});
