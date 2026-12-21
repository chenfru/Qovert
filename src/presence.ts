import type { LiveDb } from './live';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL, getSupabase } from './supabase';

const ROOM_KEY = 'qovert-room-id';
const TOKEN_KEY = 'qovert-access-token';

/** Realtime is the live path. This poll only covers a missed event. */
export const ROOM_POLL_MS = 12_000;
/** Lightweight fallback sync while waiting in the lobby (visible tabs only). */
export const LOBBY_POLL_MS = 3_000;
/** Lightweight fallback sync during active gameplay (visible tabs only) so alerts arrive within ~2s even if Realtime stalls. */
export const GAME_SYNC_POLL_MS = 2_500;
/** Presence writes stay off the player table, so this can be slow. */
export const HEARTBEAT_MS = 60_000;
/** Presence track() is rate-limited. Skip repeats inside this window. */
export const TRACK_MIN_MS = 20_000;

export interface HostSeat {
  id: string;
  joinedAt: string;
}

/** The player who sat down first among the people still in the room. */
export function selectNextHost(players: HostSeat[]): HostSeat | null {
  if (!players.length) return null;
  return [...players].sort((a, b) => a.joinedAt.localeCompare(b.joinedAt) || a.id.localeCompare(b.id))[0];
}

const META_KEY = 'qovert-room-meta';

export interface SavedRoomMeta {
  roomId: string;
  code?: string;
  selfId?: string;
  name?: string;
  avatar?: string;
}

export function rememberLiveSession(roomId: string | null, token: string | null, meta?: Partial<SavedRoomMeta>): void {
  try {
    if (roomId) {
      localStorage.setItem(ROOM_KEY, roomId);
      sessionStorage.setItem(ROOM_KEY, roomId);
      if (meta) {
        const prev = readSavedRoomMeta();
        const next: SavedRoomMeta = { ...prev, ...meta, roomId };
        localStorage.setItem(META_KEY, JSON.stringify(next));
      }
    } else {
      localStorage.removeItem(ROOM_KEY);
      localStorage.removeItem(ROOM_KEY);
    localStorage.removeItem(META_KEY);
    sessionStorage.removeItem(ROOM_KEY);
      localStorage.removeItem(META_KEY);
    }
    if (token) {
      localStorage.setItem(TOKEN_KEY, token);
      sessionStorage.setItem(TOKEN_KEY, token);
    }
  } catch {
    /* Private mode can block storage. The open tab still heartbeats. */
  }
}

export function readSavedRoomMeta(): SavedRoomMeta | null {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedRoomMeta;
    return parsed && typeof parsed.roomId === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export async function refreshLiveToken(roomId: string): Promise<void> {
  const client = getSupabase();
  if (!client) return;
  const session = await client.auth.getSession();
  rememberLiveSession(roomId, session.data.session?.access_token ?? null);
}

export function storedRoomId(): string | null {
  try {
    return localStorage.getItem(ROOM_KEY) || sessionStorage.getItem(ROOM_KEY);
  } catch {
    return null;
  }
}

/**
 * Locking the screen, switching apps, and closing a mobile tab all fire
 * pagehide. Leaving here deleted players mid-game, so none of them leave.
 * The Leave button is the only immediate exit. A silent lobby seat ends
 * after the 3-hour sweep.
 */
export function shouldLeaveOnPageHide(native: boolean, persisted: boolean): boolean {
  return native && persisted && false;
}

/** Background, app switch, or a locked screen. The room key stays so they can return. */
export function markAwayKeepalive(roomId?: string | null): void {
  let id = roomId ?? null;
  let token: string | null = null;
  try {
    id = id || localStorage.getItem(ROOM_KEY) || sessionStorage.getItem(ROOM_KEY);
    token = localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY);
  } catch {
    token = null;
  }
  if (!id || !token) return;
  void fetch(`${SUPABASE_URL}/rest/v1/rpc/touch_presence`, {
    method: 'POST',
    keepalive: true,
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_room_id: id, p_away: true }),
  });
}

/** Tab close and app swipe. keepalive lets the request finish after the page is gone. */
export function leaveRoomKeepalive(roomId?: string | null): void {
  let id = roomId ?? null;
  let token: string | null = null;
  try {
    id = id || localStorage.getItem(ROOM_KEY) || sessionStorage.getItem(ROOM_KEY);
    token = localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY);
  } catch {
    token = null;
  }
  if (!id || !token) return;
  try {
    sessionStorage.removeItem(ROOM_KEY);
  } catch {
    /* The request below is what removes the player. */
  }
  void fetch(`${SUPABASE_URL}/rest/v1/rpc/leave_room`, {
    method: 'POST',
    keepalive: true,
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_room_id: id }),
  });
}

export async function leaveRoom(client: LiveDb, roomId: string): Promise<void> {
  const result = await client.rpc('leave_room', { p_room_id: roomId });
  if (result.error) throw new Error(result.error.message);
  rememberLiveSession(null, null);
}

export async function touchPresence(client: LiveDb, roomId: string, away: boolean): Promise<void> {
  const result = await client.rpc('touch_presence', { p_room_id: roomId, p_away: away });
  if (result.error) throw new Error(result.error.message);
}

export async function sweepRoom(client: LiveDb, roomId: string): Promise<void> {
  const result = await client.rpc('sweep_room', { p_room_id: roomId });
  if (result.error) throw new Error(result.error.message);
}
