import { Capacitor } from '@capacitor/core';
import { buzzPhone } from './haptics';
import type { Lang } from './types';

const RESTORED_TITLE = 'Qovert';
export const MISSION_ALERT_CHANNEL_ID = 'qovert_mission_alerts_v2';

interface NativeAlertsBridge {
  startMonitor?: (
    supabaseUrl: string,
    anonKey: string,
    accessToken: string,
    roomId: string,
    selfId: string,
    lastSeq: number,
    lang: string,
  ) => void;
  updateMonitor?: (accessToken: string, lastSeq: number, lang: string) => void;
  stopMonitor?: () => void;
  consumeNotifiedIds?: () => string;
}

function nativeAlertsBridge(): NativeAlertsBridge | undefined {
  return (globalThis as { QovertAlerts?: NativeAlertsBridge }).QovertAlerts;
}

export interface AlertLedger {
  lastSeenSeq: number;
  handledIds: string[];
}

function ledgerKey(roomId: string): string {
  return `qovert-alerts-${roomId}`;
}

export function readAlertLedger(roomId: string | null | undefined): AlertLedger {
  if (!roomId) return { lastSeenSeq: 0, handledIds: [] };
  try {
    const raw = localStorage.getItem(ledgerKey(roomId));
    if (!raw) return { lastSeenSeq: 0, handledIds: [] };
    const parsed = JSON.parse(raw) as Partial<AlertLedger>;
    return {
      lastSeenSeq: typeof parsed.lastSeenSeq === 'number' && Number.isFinite(parsed.lastSeenSeq) ? parsed.lastSeenSeq : 0,
      handledIds: Array.isArray(parsed.handledIds) ? parsed.handledIds.filter((id): id is string => typeof id === 'string').slice(-80) : [],
    };
  } catch {
    return { lastSeenSeq: 0, handledIds: [] };
  }
}

export function rememberAlertHandled(roomId: string | null | undefined, missionIds: string[], seq?: number): void {
  if (!roomId) return;
  try {
    const prev = readAlertLedger(roomId);
    const set = new Set(prev.handledIds);
    for (const id of missionIds) {
      if (id) set.add(id);
    }
    const next: AlertLedger = {
      lastSeenSeq: Math.max(prev.lastSeenSeq, typeof seq === 'number' && Number.isFinite(seq) ? seq : 0),
      handledIds: Array.from(set).slice(-80),
    };
    localStorage.setItem(ledgerKey(roomId), JSON.stringify(next));
  } catch {
    /* Private mode can block storage. */
  }
}

export function startNativeRoomMonitor(input: {
  supabaseUrl: string;
  anonKey: string;
  accessToken: string;
  roomId: string;
  selfId: string;
  lastSeq: number;
  lang: Lang;
}): void {
  if (!Capacitor.isNativePlatform()) return;
  try {
    nativeAlertsBridge()?.startMonitor?.(
      input.supabaseUrl,
      input.anonKey,
      input.accessToken,
      input.roomId,
      input.selfId,
      input.lastSeq,
      input.lang,
    );
  } catch {
    /* Native monitor is optional. */
  }
}

export function updateNativeRoomMonitor(accessToken: string, lastSeq: number, lang: Lang): void {
  if (!Capacitor.isNativePlatform()) return;
  try {
    nativeAlertsBridge()?.updateMonitor?.(accessToken, lastSeq, lang);
  } catch {
    /* Native monitor is optional. */
  }
}

export function stopNativeRoomMonitor(): void {
  if (!Capacitor.isNativePlatform()) return;
  try {
    nativeAlertsBridge()?.stopMonitor?.();
  } catch {
    /* Native monitor is optional. */
  }
}

export function consumeNativeNotifiedIds(): string[] {
  if (!Capacitor.isNativePlatform()) return [];
  try {
    const raw = nativeAlertsBridge()?.consumeNotifiedIds?.();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** Ask only after the player has entered a room, never on the home screen. */
export async function prepareMissionAlerts(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { LocalNotifications } = await import('@capacitor/local-notifications');
      const current = await LocalNotifications.checkPermissions();
      if (current.display === 'prompt' || current.display === 'prompt-with-rationale') {
        await LocalNotifications.requestPermissions();
      }
      await LocalNotifications.createChannel({
        id: MISSION_ALERT_CHANNEL_ID,
        name: 'Mission Alerts',
        description: 'Someone completed a mission',
        importance: 5,
        vibration: true,
      });
    } catch {
      /* Denied permission still lets the game run. */
    }
    return;
  }
  if (typeof Notification === 'undefined' || Notification.permission !== 'default') return;
  try {
    await Notification.requestPermission();
  } catch {
    /* The browser refused the prompt. The game continues. */
  }
}

export function missionAlertCopy(lang: Lang, kind: 'complete' | 'catch' = 'complete'): { body: string; title: string } {
  if (kind === 'catch') {
    if (lang === 'en') return { body: 'Someone thinks they caught you!', title: '🔔 Caught you! — Qovert' };
    return { body: 'מישהו חושב שתפס אותך!', title: '🔔 עליתי עליך! — Qovert' };
  }
  if (lang === 'en') {
    return { body: 'Someone completed a mission!', title: '🔔 Mission completed! — Qovert' };
  }
  return { body: 'מישהו ביצע משימה! חושדים במישהו?', title: '🔔 משימה הושלמה! — Qovert' };
}

export function tabIsBackground(): boolean {
  return document.hidden || !document.hasFocus();
}

/** Buzz every phone. Notify only when the app or tab is in the background. */
export async function announceMission(
  lang: Lang,
  kind: 'complete' | 'catch' = 'complete',
  options?: { skipBuzz?: boolean; skipSystemNotification?: boolean },
): Promise<void> {
  const copy = missionAlertCopy(lang, kind);
  if (!options?.skipBuzz) {
    await buzzPhone();
  }
  if (options?.skipSystemNotification) return;
  let nativeBackground = false;
  if (Capacitor.isNativePlatform()) {
    try {
      const { App } = await import('@capacitor/app');
      nativeBackground = !(await App.getState()).isActive;
    } catch {
      nativeBackground = tabIsBackground();
    }
  }
  const background = nativeBackground || tabIsBackground();
  if (!background) return;
  document.title = copy.title;
  if (Capacitor.isNativePlatform()) {
    try {
      const { LocalNotifications } = await import('@capacitor/local-notifications');
      await LocalNotifications.schedule({
        notifications: [{
          id: Math.floor(Date.now() % 2000000000),
          title: 'Qovert',
          body: copy.body,
          channelId: MISSION_ALERT_CHANNEL_ID,
        }],
      });
    } catch {
      /* Permission denied. The in-app alert still shows when they return. */
    }
    return;
  }
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const notification = new Notification('Qovert', {
      body: copy.body,
      icon: './icon-192.png',
      tag: 'qovert-mission',
    });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  } catch {
    /* The title flash is the fallback. */
  }
}

export function watchAlertTitle(): () => void {
  const restore = () => {
    if (!document.hidden && document.hasFocus()) document.title = RESTORED_TITLE;
  };
  document.addEventListener('visibilitychange', restore);
  window.addEventListener('focus', restore);
  return () => {
    document.removeEventListener('visibilitychange', restore);
    window.removeEventListener('focus', restore);
  };
}
