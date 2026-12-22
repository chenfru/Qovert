import { Capacitor } from '@capacitor/core';

interface NativeVibrator {
  pulse?: () => void;
}

function androidBridge(): NativeVibrator | undefined {
  return (globalThis as { QovertVibrator?: NativeVibrator }).QovertVibrator;
}

export const STRONG_VIBRATION_PATTERN = [320, 120, 360, 120, 320] as const;

/**
 * Decide which remote completion alerts should trigger a vibration right now.
 * - Seeds already-completed remote missions ONCE when entering 'game' for a room,
 *   so opening/rejoining/refreshing an ongoing game never replays old vibrations,
 *   while ALWAYS preserving unread alerts currently present in `alerts`.
 * - Only returns fresh remote completion mission IDs not yet in `buzzed`.
 * - Completer's own vibration is triggered directly in onComplete() (1 buzz total).
 */
export function collectCompletionBuzzIds(input: {
  screen: string;
  roomKey: string;
  records: ReadonlyArray<{ id: string; playerId: string; status: string }>;
  alerts: ReadonlyArray<{ source: string; missionId: string }>;
  buzzed: Set<string>;
  seededRoom: { current: string | null };
}): string[] {
  const { screen, roomKey, records, alerts, buzzed, seededRoom } = input;
  if (screen !== 'game') {
    if (screen === 'home' || screen === 'lobby') {
      seededRoom.current = null;
      buzzed.clear();
    }
    return [];
  }
  if (seededRoom.current !== roomKey) {
    seededRoom.current = roomKey;
    const alertIds = new Set(alerts.map((a) => a.missionId));
    for (const r of records) {
      if (r.playerId !== 'you' && r.status === 'completed' && !alertIds.has(r.id)) {
        buzzed.add(r.id);
      }
    }
  }
  const fresh: string[] = [];
  for (const alert of alerts) {
    if (alert.source !== 'remote') continue;
    if (buzzed.has(alert.missionId)) continue;
    buzzed.add(alert.missionId);
    fresh.push(alert.missionId);
  }
  return fresh;
}

/**
 * Strong, unmistakable vibration on both Android and Web.
 * On Android native, prefer the MainActivity QovertVibrator bridge (255-amplitude
 * 3-pulse waveform with USAGE_NOTIFICATION) WITHOUT calling Haptics.notification()
 * afterwards — Haptics.notification() cancels the active waveform with a tiny tap.
 */
export async function buzzPhone(): Promise<void> {
  const bridge = androidBridge();
  if (Capacitor.isNativePlatform() && typeof bridge?.pulse === 'function') {
    try {
      bridge.pulse();
      return;
    } catch {
      /* Fall through to web / Capacitor haptics below. */
    }
  }
  try {
    navigator.vibrate?.([...STRONG_VIBRATION_PATTERN]);
  } catch {
    /* A desktop browser has no vibration motor. */
  }
  try {
    bridge?.pulse?.();
  } catch {
    /* The page is not inside the Qovert Android shell. */
  }
  if (!Capacitor.isNativePlatform()) return;
  try {
    const { Haptics } = await import('@capacitor/haptics');
    await Haptics.vibrate({ duration: 450 });
  } catch {
    /* The bridge and navigator.vibrate already ran. */
  }
}
