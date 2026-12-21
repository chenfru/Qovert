import { Capacitor } from '@capacitor/core';
import {
  AdMob,
  AdmobConsentStatus,
  BannerAdPluginEvents,
  BannerAdPosition,
  BannerAdSize,
} from '@capacitor-community/admob';
import type { PlanTier } from './types';

/** Live Qovert units. Debug/Alpha test builds use Google's test units when VITE_ADMOB_TEST_MODE=true. */
export const LIVE_ADMOB = {
  appId: 'ca-app-pub-5443439756664149~1498511276',
  banner: 'ca-app-pub-5443439756664149/3537662891',
  interstitial: 'ca-app-pub-5443439756664149/3024500883',
  rewarded: 'ca-app-pub-5443439756664149/4800616984',
} as const;

export const TEST_ADMOB = {
  appId: 'ca-app-pub-3940256099942544~3347511713',
  banner: 'ca-app-pub-3940256099942544/6300978111',
  interstitial: 'ca-app-pub-3940256099942544/1033173712',
  rewarded: 'ca-app-pub-3940256099942544/5224354917',
} as const;

export const AD_PLACEMENTS = {
  banner: 'Qovert_Banner_Main',
  interstitial: 'Qovert_Interstitial_EndOfRound',
  rewarded: 'Qovert_Rewarded_BonusSkip',
} as const;

export type AdSimOutcome = 'loaded' | 'delayed' | 'closed_early' | 'failed';

export interface AdTestBridge {
  banner?: AdSimOutcome;
  rewarded?: AdSimOutcome;
  interstitial?: AdSimOutcome;
  /** Optional queue of rewarded outcomes consumed one-by-one before falling back to `rewarded`. */
  rewardedQueue?: AdSimOutcome[];
  delayMs?: number;
  bannerHeight?: number;
  interstitialDurationMs?: number;
  onEvent?: (entry: AdLogEntry) => void;
}

export interface AdLogEntry {
  at: number;
  event: string;
  detail?: Record<string, unknown>;
}

declare global {
  interface Window {
    __QOVERT_AD_TEST_BRIDGE__?: AdTestBridge;
    __QOVERT_AD_LOG__?: AdLogEntry[];
  }
}

export interface AdmobEnv {
  DEV?: boolean;
  VITE_ADMOB_TEST_MODE?: string;
  VITE_ADMOB_LIVE?: string;
}

/** Test units in dev, or when VITE_ADMOB_TEST_MODE=true. Real units in release unless that flag forces tests. */
export function admobTestMode(env: AdmobEnv = import.meta.env): boolean {
  if (env.VITE_ADMOB_TEST_MODE === 'true') return true;
  if (env.VITE_ADMOB_TEST_MODE === 'false') return false;
  if (env.VITE_ADMOB_LIVE === 'true') return false;
  return Boolean(env.DEV);
}

export function admobLive(env: AdmobEnv = import.meta.env): boolean {
  return !admobTestMode(env);
}

export function admobIds(env: AdmobEnv = import.meta.env) {
  return admobTestMode(env) ? TEST_ADMOB : LIVE_ADMOB;
}

/** A production build uses the live units unless it is explicitly a test-ad build. */
const forceLiveAds = import.meta.env.PROD && import.meta.env.VITE_ADMOB_TEST_MODE !== 'true';

function activeIds(): typeof LIVE_ADMOB | typeof TEST_ADMOB {
  return forceLiveAds ? LIVE_ADMOB : admobIds();
}

function activeTesting(): boolean {
  return forceLiveAds ? false : admobTestMode();
}

const MAX_AD_LOG = 250;
const adLogBuffer: AdLogEntry[] = [];

export function logAdEvent(event: string, detail?: Record<string, unknown>): void {
  const entry: AdLogEntry = detail ? { at: Date.now(), event, detail } : { at: Date.now(), event };
  adLogBuffer.push(entry);
  if (adLogBuffer.length > MAX_AD_LOG) adLogBuffer.splice(0, adLogBuffer.length - MAX_AD_LOG);
  if (typeof window !== 'undefined') {
    window.__QOVERT_AD_LOG__ = adLogBuffer;
    try {
      window.__QOVERT_AD_TEST_BRIDGE__?.onEvent?.(entry);
    } catch {
      /* Test observer errors must never interfere with ads. */
    }
  }
  try {
    if (detail) console.info(`[QovertAds] ${event}`, JSON.stringify(detail));
    else console.info(`[QovertAds] ${event}`);
  } catch {
    /* Ignore console serialization issues. */
  }
}

export function getAdLog(): AdLogEntry[] {
  return [...adLogBuffer];
}

export function clearAdLog(): void {
  adLogBuffer.length = 0;
  if (typeof window !== 'undefined') window.__QOVERT_AD_LOG__ = adLogBuffer;
}

export function getAdTestBridge(): AdTestBridge | null {
  if (typeof window === 'undefined') return null;
  return window.__QOVERT_AD_TEST_BRIDGE__ ?? null;
}

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** True on native Android/iOS or when an automated test explicitly injects __QOVERT_AD_TEST_BRIDGE__. */
export function hasAdSupport(): boolean {
  return isNativeApp() || getAdTestBridge() !== null;
}

/**
 * Persistent in-game banner rule (identical in couple & group):
 * - Visible throughout the playing phase (screen === 'game') on free tier, even as missions change or alerts appear.
 * - Hidden outside the playing phase (lobby, summary, vote, podium, home, etc.) and while a full-screen rewarded ad or guess modal is open.
 */
export function showBanner(input: {
  screen: string;
  alertOpen?: boolean;
  guessOpen: boolean;
  rewardOpen: boolean;
  tier: PlanTier;
  roomAdFree?: boolean;
}): boolean {
  const playing = input.screen === 'game';
  return input.tier === 'free' && !input.roomAdFree && playing && !input.guessOpen && !input.rewardOpen;
}

export interface NativeAds {
  showBanner(adId: string, testing: boolean): Promise<void>;
  hideBanner(): Promise<void>;
  prepareInterstitial(adId: string, testing: boolean): Promise<void>;
  showInterstitial(): Promise<void>;
  showRewarded(adId: string, testing: boolean): Promise<boolean>;
}

let nativeAds: Promise<NativeAds | null> | null = null;
let bannerListenersAttached = false;
let bannerGeneration = 0;
let bannerRetryTimer: ReturnType<typeof setTimeout> | null = null;
let interstitialPrepared = false;
let interstitialPreload: Promise<boolean> | null = null;
const shownPodiumInterstitialRooms = new Set<string>();

const INTERSTITIAL_READY_TIMEOUT_MS = 1500;
const BANNER_RETRY_DELAY_MS = 1200;

/** Native banner height in dp. Android WebView CSS pixels match dp. */
export function applyBannerHeight(height: number, root: HTMLElement = document.documentElement): void {
  const px = Number.isFinite(height) ? Math.max(0, Math.round(height)) : 0;
  root.style.setProperty('--ad-banner-height', `${px}px`);
  root.dataset.adBannerActive = px > 0 ? 'true' : 'false';
}

function setSimulatedBannerDom(visible: boolean, height: number): void {
  if (typeof document === 'undefined') return;
  const existing = document.querySelector<HTMLElement>('[data-testid="simulated-ad-banner"]');
  if (!visible) {
    existing?.remove();
    return;
  }
  const el = existing ?? document.createElement('div');
  el.dataset.testid = 'simulated-ad-banner';
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', 'Simulated Ad Banner');
  el.textContent = 'AdMob Test Banner';
  el.style.position = 'fixed';
  el.style.left = '0';
  el.style.right = '0';
  el.style.bottom = '0';
  el.style.height = `${height}px`;
  el.style.zIndex = '40';
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.background = 'rgba(12, 28, 40, 0.96)';
  el.style.borderTop = '1px solid rgba(240, 195, 106, 0.45)';
  el.style.color = '#f0c36a';
  el.style.fontSize = '12px';
  el.style.pointerEvents = 'none';
  if (!existing) document.body.appendChild(el);
}

function setSimulatedInterstitialDom(visible: boolean): void {
  if (typeof document === 'undefined') return;
  const existing = document.querySelector<HTMLElement>('[data-testid="simulated-ad-interstitial"]');
  if (!visible) {
    existing?.remove();
    return;
  }
  const el = existing ?? document.createElement('div');
  el.dataset.testid = 'simulated-ad-interstitial';
  el.textContent = 'AdMob Test Interstitial';
  el.style.position = 'fixed';
  el.style.inset = '0';
  el.style.zIndex = '70';
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.background = 'rgba(7, 17, 26, 0.92)';
  el.style.color = '#f0c36a';
  el.style.fontSize = '16px';
  el.style.pointerEvents = 'none';
  if (!existing) document.body.appendChild(el);
}

function watchBannerEvents(): void {
  if (bannerListenersAttached || !isNativeApp()) return;
  bannerListenersAttached = true;
  void AdMob.addListener(BannerAdPluginEvents.SizeChanged, (info) => {
    applyBannerHeight(info.height);
    logAdEvent('banner_size_changed', { width: info.width, height: info.height });
  }).catch(() => undefined);
  void AdMob.addListener(BannerAdPluginEvents.Loaded, () => {
    logAdEvent('banner_loaded', { testing: activeTesting(), adId: activeIds().banner });
  }).catch(() => undefined);
  void AdMob.addListener(BannerAdPluginEvents.FailedToLoad, (error) => {
    applyBannerHeight(0);
    logAdEvent('banner_failed', {
      code: error?.code ?? 'unknown',
      message: error?.message ?? 'failed_to_load',
      testing: activeTesting(),
      adId: activeIds().banner,
    });
  }).catch(() => undefined);
}

/** Ask Google's consent form before any ad request. Offline and web must not throw. */
export async function ensureAdConsent(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const info = await AdMob.requestConsentInfo({});
    if (info.isConsentFormAvailable && info.status === AdmobConsentStatus.REQUIRED) {
      await AdMob.showConsentForm();
    }
  } catch {
    /* A missing network or a web preview has no consent service. Ads stay off or non-personalised. */
  }
}

/** Opens the native privacy options form. Web gets a short in-app note instead. */
export async function openPrivacyOptions(): Promise<'shown' | 'web'> {
  if (!isNativeApp()) return 'web';
  try {
    await AdMob.showPrivacyOptionsForm();
    return 'shown';
  } catch {
    try {
      await AdMob.showConsentForm();
      return 'shown';
    } catch {
      return 'web';
    }
  }
}

async function loadNativeAds(): Promise<NativeAds | null> {
  if (!isNativeApp()) return null;
  if (!nativeAds) {
    nativeAds = (async () => {
      const testing = activeTesting();
      logAdEvent('init_start', { testing, appId: activeIds().appId });
      await ensureAdConsent();
      watchBannerEvents();
      await AdMob.initialize({ initializeForTesting: testing });
      logAdEvent('init_ready', { testing });
      return {
        async showBanner(adId: string, isTesting: boolean) {
          await AdMob.showBanner({
            adId,
            isTesting,
            adSize: BannerAdSize.ADAPTIVE_BANNER,
            position: BannerAdPosition.BOTTOM_CENTER,
          });
        },
        async hideBanner() {
          applyBannerHeight(0);
          try {
            await AdMob.removeBanner();
          } catch {
            try {
              await AdMob.hideBanner();
            } catch {
              /* Banner was not currently shown. */
            }
          }
        },
        async prepareInterstitial(adId: string, isTesting: boolean) {
          await AdMob.prepareInterstitial({ adId, isTesting });
        },
        async showInterstitial() {
          await AdMob.showInterstitial();
        },
        async showRewarded(adId: string, isTesting: boolean) {
          await AdMob.prepareRewardVideoAd({ adId, isTesting });
          const reward = await AdMob.showRewardVideoAd();
          return Boolean(reward && typeof reward === 'object');
        },
      };
    })().catch((err) => {
      logAdEvent('init_failed', { error: err instanceof Error ? err.message : String(err) });
      nativeAds = null;
      return null;
    });
  }
  return nativeAds;
}

/** Consent and the AdMob SDK, with no ad request. Safe for every player, host or guest. */
export async function warmAds(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await ensureAdConsent();
    await loadNativeAds();
  } catch {
    /* The next show retries after another consent check. */
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clearBannerRetry(): void {
  if (bannerRetryTimer !== null) {
    clearTimeout(bannerRetryTimer);
    bannerRetryTimer = null;
  }
}

export function resetPodiumInterstitialGuard(roomKey?: string): void {
  if (roomKey) shownPodiumInterstitialRooms.delete(roomKey);
  else shownPodiumInterstitialRooms.clear();
  interstitialPrepared = false;
  interstitialPreload = null;
}

export const adService = {
  async showBanner(): Promise<'native' | 'simulated' | 'preview' | 'failed'> {
    clearBannerRetry();
    const gen = ++bannerGeneration;
    const bridge = getAdTestBridge();
    if (bridge) {
      const mode = bridge.banner ?? 'loaded';
      const height = bridge.bannerHeight ?? 60;
      logAdEvent('banner_requested', { mode, simulated: true });
      if (mode === 'delayed') {
        await sleep(bridge.delayMs ?? 120);
        if (gen !== bannerGeneration) return 'simulated';
      }
      if (mode === 'failed') {
        if (typeof document !== 'undefined') applyBannerHeight(0);
        setSimulatedBannerDom(false, 0);
        logAdEvent('banner_failed', { simulated: true, reason: 'simulated_failure' });
        return 'failed';
      }
      if (typeof document !== 'undefined') applyBannerHeight(height);
      setSimulatedBannerDom(true, height);
      logAdEvent('banner_loaded', { simulated: true, height });
      return 'simulated';
    }

    const plugin = await loadNativeAds();
    if (!plugin || gen !== bannerGeneration) return 'preview';
    const ids = activeIds();
    const testing = activeTesting();
    if (typeof document !== 'undefined') {
      const current = parseInt(document.documentElement.style.getPropertyValue('--ad-banner-height') || '0', 10);
      if (!current) applyBannerHeight(60);
    }
    logAdEvent('banner_requested', { adId: ids.banner, testing });
    try {
      await plugin.showBanner(ids.banner, testing);
      return 'native';
    } catch (err) {
      logAdEvent('banner_failed', {
        adId: ids.banner,
        testing,
        attempt: 1,
        error: err instanceof Error ? err.message : String(err),
      });
      if (typeof document !== 'undefined') applyBannerHeight(0);
      if (gen === bannerGeneration) {
        bannerRetryTimer = setTimeout(() => {
          bannerRetryTimer = null;
          if (gen !== bannerGeneration) return;
          void plugin
            .showBanner(ids.banner, testing)
            .then(() => {
              if (gen === bannerGeneration && typeof document !== 'undefined') {
                const current = parseInt(document.documentElement.style.getPropertyValue('--ad-banner-height') || '0', 10);
                if (!current) applyBannerHeight(60);
              }
            })
            .catch((retryErr) => {
              logAdEvent('banner_failed', {
                adId: ids.banner,
                testing,
                attempt: 2,
                error: retryErr instanceof Error ? retryErr.message : String(retryErr),
              });
            });
        }, BANNER_RETRY_DELAY_MS);
      }
      return 'failed';
    }
  },

  async hideBanner(): Promise<void> {
    clearBannerRetry();
    bannerGeneration += 1;
    if (typeof document !== 'undefined') applyBannerHeight(0);
    setSimulatedBannerDom(false, 0);
    const bridge = getAdTestBridge();
    if (bridge) {
      logAdEvent('banner_hidden', { simulated: true });
      return;
    }
    const plugin = await loadNativeAds();
    if (!plugin) return;
    await plugin.hideBanner();
    logAdEvent('banner_hidden');
  },

  async preloadInterstitial(): Promise<boolean> {
    const bridge = getAdTestBridge();
    if (bridge) {
      if (interstitialPrepared) return true;
      const mode = bridge.interstitial ?? 'loaded';
      logAdEvent('interstitial_preload_start', { mode, simulated: true });
      if (mode === 'failed') {
        interstitialPrepared = false;
        logAdEvent('interstitial_preload_failed', { simulated: true });
        return false;
      }
      if (mode === 'delayed') {
        await sleep(bridge.delayMs ?? 120);
      }
      interstitialPrepared = true;
      logAdEvent('interstitial_preload_ready', { simulated: true });
      return true;
    }

    if (interstitialPrepared) return true;
    if (interstitialPreload) return interstitialPreload;
    interstitialPreload = (async () => {
      const plugin = await loadNativeAds();
      if (!plugin) return false;
      const ids = activeIds();
      const testing = activeTesting();
      logAdEvent('interstitial_preload_start', { adId: ids.interstitial, testing });
      try {
        await plugin.prepareInterstitial(ids.interstitial, testing);
        interstitialPrepared = true;
        logAdEvent('interstitial_preload_ready', { adId: ids.interstitial, testing });
        return true;
      } catch (err) {
        interstitialPrepared = false;
        logAdEvent('interstitial_preload_failed', {
          adId: ids.interstitial,
          testing,
          error: err instanceof Error ? err.message : String(err),
        });
        return false;
      } finally {
        interstitialPreload = null;
      }
    })();
    return interstitialPreload;
  },

  async showPodiumInterstitial(roomKey: string): Promise<'shown' | 'skipped' | 'preview' | 'failed'> {
    if (!roomKey) return 'skipped';
    if (shownPodiumInterstitialRooms.has(roomKey)) {
      logAdEvent('interstitial_skipped_duplicate', { roomKey });
      return 'skipped';
    }
    shownPodiumInterstitialRooms.add(roomKey);

    const bridge = getAdTestBridge();
    if (bridge) {
      const mode = bridge.interstitial ?? 'loaded';
      logAdEvent('interstitial_requested', { roomKey, mode, simulated: true });
      if (mode === 'failed') {
        interstitialPrepared = false;
        logAdEvent('interstitial_failed', { roomKey, simulated: true, reason: 'simulated_failure' });
        return 'failed';
      }
      if (mode === 'delayed') {
        await sleep(bridge.delayMs ?? 150);
      }
      setSimulatedInterstitialDom(true);
      logAdEvent('interstitial_opened', { roomKey, mode, simulated: true });
      await sleep(bridge.interstitialDurationMs ?? 80);
      setSimulatedInterstitialDom(false);
      interstitialPrepared = false;
      logAdEvent('interstitial_closed', { roomKey, mode, simulated: true });
      logAdEvent('interstitial_shown', { roomKey, mode, simulated: true });
      return 'shown';
    }

    const plugin = await loadNativeAds();
    if (!plugin) return 'preview';
    logAdEvent('interstitial_requested', { roomKey, prepared: interstitialPrepared });

    if (!interstitialPrepared) {
      const ready = await Promise.race([
        this.preloadInterstitial(),
        sleep(INTERSTITIAL_READY_TIMEOUT_MS).then(() => false),
      ]);
      if (!ready || !interstitialPrepared) {
        logAdEvent('interstitial_failed', { roomKey, reason: 'not_ready_before_timeout' });
        return 'failed';
      }
    }

    try {
      interstitialPrepared = false;
      logAdEvent('interstitial_opened', { roomKey });
      await plugin.showInterstitial();
      logAdEvent('interstitial_closed', { roomKey });
      logAdEvent('interstitial_shown', { roomKey });
      return 'shown';
    } catch (err) {
      interstitialPrepared = false;
      logAdEvent('interstitial_failed', {
        roomKey,
        error: err instanceof Error ? err.message : String(err),
      });
      return 'failed';
    }
  },

  async showInterstitial(): Promise<'shown' | 'preview' | 'failed'> {
    const res = await this.showPodiumInterstitial(`direct-${Date.now()}`);
    return res === 'skipped' ? 'failed' : res;
  },

  async showRewarded(): Promise<'rewarded' | 'preview' | 'closed' | 'failed'> {
    const bridge = getAdTestBridge();
    if (bridge) {
      const queued = bridge.rewardedQueue && bridge.rewardedQueue.length > 0 ? bridge.rewardedQueue.shift() : undefined;
      const mode = queued ?? bridge.rewarded ?? 'loaded';
      logAdEvent('rewarded_requested', { mode, simulated: true });
      if (mode === 'delayed') {
        await sleep(bridge.delayMs ?? 150);
      }
      if (mode === 'failed') {
        logAdEvent('rewarded_failed', { simulated: true, reason: 'simulated_failure' });
        return 'failed';
      }
      logAdEvent('rewarded_shown', { mode, simulated: true });
      if (mode === 'closed_early') {
        logAdEvent('rewarded_closed_early', { simulated: true });
        return 'closed';
      }
      logAdEvent('rewarded_earned', { mode, simulated: true });
      return 'rewarded';
    }

    const plugin = await loadNativeAds();
    if (!plugin) return 'preview';
    const ids = activeIds();
    const testing = activeTesting();
    logAdEvent('rewarded_requested', { adId: ids.rewarded, testing });
    try {
      const earned = await plugin.showRewarded(ids.rewarded, testing);
      // Re-preload podium interstitial in background in case AdMob evicted it while playing the rewarded video.
      void this.preloadInterstitial();
      if (earned) {
        logAdEvent('rewarded_earned', { adId: ids.rewarded, testing });
        return 'rewarded';
      }
      logAdEvent('rewarded_closed_early', { adId: ids.rewarded, testing });
      return 'closed';
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isEarlyClose = /CANCELLED|dismissed before earning/i.test(msg);
      if (isEarlyClose) {
        logAdEvent('rewarded_closed_early', { adId: ids.rewarded, testing, message: msg });
        return 'closed';
      }
      logAdEvent('rewarded_failed', { adId: ids.rewarded, testing, error: msg });
      return 'failed';
    }
  },
};
