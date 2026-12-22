import { Capacitor } from '@capacitor/core';
import { useEffect, useRef } from 'react';
import { conceptHonorees } from './concept';
import {
  ensureAnonymousUser,
  enterRoom,
  ballotsFromRows,
  callCouple,
  callRoom,
  coupleFromVotes,
  fetchRoomPodium,
  fillRoomMissions,
  gameModeFromRoom,
  guessesFromVotes,
  hostRoom,
  insertMission,
  insertVote,
  isRoomRevealed,
  isUuid,
  listBallots,
  listMissions,
  listPlayers,
  listVotes,
  lookupRoom,
  playersFromRows,
  publishMissions,
  readRoom,
  recordFromRow,
  remotePlayerId,
  resolveMissionAtomic,
  roomMissionGaps,
  rowFromRecord,
  setRoomStatus,
  spiceFromRoom,
  startRoomGame,
  submitGroupGuess,
  subscribeRoom,
  updateMissionStatus,
  updateRoomMode,
  updateSelf,
  judgeGroupGuess,
  updateVoteStatus,
  type LiveDb,
  type MissionGaps,
  type RoomStatus,
} from './live';
import { buildMatch, dealEndless, namesMatch } from './logic';
import { playerHistoryKey, readMissionHistory, readPlayerHistory } from './safe';
import { GAME_SYNC_POLL_MS, HEARTBEAT_MS, leaveRoom, leaveRoomKeepalive, LOBBY_POLL_MS, markAwayKeepalive, refreshLiveToken, rememberLiveSession, ROOM_POLL_MS, shouldLeaveOnPageHide, storedRoomId, sweepRoom, touchPresence, TRACK_MIN_MS } from './presence';
import { startNativeRoomMonitor, stopNativeRoomMonitor, updateNativeRoomMonitor } from './alerts';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL, getSupabase } from './supabase';
import type { Action, State } from './state';

function client(): LiveDb | null {
  return getSupabase() as unknown as LiveDb | null;
}

type PullScope = 'all' | 'play' | 'room' | 'players' | 'missions' | 'votes' | 'ballots';

function scopeFor(table: string): PullScope {
  if (table === 'room_missions') return 'missions';
  if (table === 'room_players') return 'players';
  if (table === 'room_catch_votes') return 'votes';
  if (table === 'room_ballots') return 'ballots';
  if (table === 'rooms') return 'room';
  return 'all';
}

function buildCandidateOffersForPlayer(
  state: State,
  localId: string,
  selfId: string,
  roomId: string,
  failed: Set<string>,
  extraUsedIds: string[] = [],
  extraUsedFamilies: string[] = [],
  count = 10,
): Record<string, unknown>[] {
  const pool = state.pool.length
    ? state.pool
    : buildMatch(state.players, state.conceptText, Date.now(), state.salt, [], state.spice, {}, state.gameMode).pool;
  const usedIds = [...new Set([...state.usedIds, ...extraUsedIds])];
  const usedFamilies = [...new Set([...state.usedFamilies, ...extraUsedFamilies])];
  const player = state.players.find((item) => item.id === localId);
  const seen = [...(readPlayerHistory()[playerHistoryKey(player ?? { id: localId })] ?? []), ...failed];
  const offers: Record<string, unknown>[] = [];
  const tempRecords = [...state.records];
  for (let i = 0; i < count; i += 1) {
    const dealt = dealEndless(
      localId,
      state.players,
      pool,
      usedIds,
      tempRecords,
      state.queues,
      Date.now() + i,
      state.salt + i * 7,
      readMissionHistory(),
      usedFamilies,
      state.spice,
      conceptHonorees(state.conceptText),
      seen,
      state.gameMode === 'couple',
    );
    if (!dealt || failed.has(dealt.record.templateId)) break;
    offers.push(rowFromRecord(dealt.record, roomId, selfId));
    usedIds.push(dealt.record.templateId);
    if (dealt.record.family && !usedFamilies.includes(dealt.record.family)) usedFamilies.push(dealt.record.family);
    tempRecords.push({ ...dealt.record, status: 'completed' });
  }
  return offers;
}

function offersFor(
  state: State,
  gaps: MissionGaps,
  selfId: string,
  roomId: string,
  failed: Set<string>,
): Record<string, unknown>[] {
  const pool = state.pool.length
    ? state.pool
    : buildMatch(state.players, state.conceptText, Date.now(), state.salt, [], state.spice, {}, state.gameMode).pool;
  const usedIds = [...new Set([...state.usedIds, ...gaps.usedTemplates])];
  const usedFamilies = [...new Set([...state.usedFamilies, ...gaps.usedFamilies])];
  const targets = state.role === 'host' ? gaps.needs : gaps.needs.filter((id) => id === selfId);
  const offers: Record<string, unknown>[] = [];
  for (const remoteId of targets) {
    if (offers.length >= 12) break;
    const localId = remoteId === selfId ? 'you' : remoteId;
    if (remoteId === selfId && !state.records.some((r) => r.playerId === 'you' && r.status === 'active')) {
      const batch = buildCandidateOffersForPlayer(state, 'you', selfId, roomId, failed, usedIds, usedFamilies, 6);
      offers.push(...batch);
      continue;
    }
    const pending = state.records.find((record) => record.playerId === localId && record.status === 'active' && !isUuid(record.id));
    if (pending) {
      offers.push(rowFromRecord(pending, roomId, selfId));
      continue;
    }
    if (state.records.some((record) => record.playerId === localId && record.status === 'active')) continue;
    const player = state.players.find((item) => item.id === localId);
    const seen = [...(readPlayerHistory()[playerHistoryKey(player ?? { id: localId })] ?? []), ...failed];
    const dealt = dealEndless(
      localId,
      state.players,
      pool,
      usedIds,
      state.records,
      state.queues,
      Date.now(),
      state.salt,
      readMissionHistory(),
      [...new Set([...state.usedFamilies, ...gaps.usedFamilies])],
      state.spice,
      conceptHonorees(state.conceptText),
      seen,
      state.gameMode === 'couple',
    );
    if (!dealt || failed.has(dealt.record.templateId)) continue;
    offers.push(rowFromRecord(dealt.record, roomId, selfId));
    usedIds.push(dealt.record.templateId);
  }
  return offers;
}

async function legacyAssign(
  db: LiveDb,
  state: State,
  selfId: string,
  roomId: string,
  tried: Set<string>,
  failed: Set<string>,
  dispatch: (action: Action) => void,
): Promise<void> {
  const unpublished = state.records.find((record) => record.status === 'active' && !isUuid(record.id) && !tried.has(record.id));
  if (unpublished) {
    tried.add(unpublished.id);
    try {
      const row = await insertMission(db, roomId, unpublished, selfId);
      const record = recordFromRow(row, selfId);
      if (record) dispatch({ type: 'live-adopt', localId: unpublished.id, record });
    } catch {
      tried.delete(unpublished.id);
    }
    return;
  }
  const missing = state.players.find(
    (player) => player.joined && !player.left && !state.records.some((record) => record.playerId === player.id && record.status === 'active'),
  );
  if (!missing) return;
  const seen = [...(readPlayerHistory()[playerHistoryKey(missing)] ?? []), ...failed];
  const dealt = dealEndless(
    missing.id,
    state.players,
    state.pool,
    state.usedIds,
    state.records,
    state.queues,
    Date.now(),
    state.salt,
    readMissionHistory(),
    state.usedFamilies,
    state.spice,
    conceptHonorees(state.conceptText),
    seen,
    state.gameMode === 'couple',
  );
  if (!dealt || tried.has(dealt.record.templateId)) return;
  tried.add(dealt.record.templateId);
  try {
    const row = await insertMission(db, roomId, dealt.record, selfId);
    const record = recordFromRow(row, selfId);
    if (record) dispatch({ type: 'live-append', record });
  } catch {
    tried.delete(dealt.record.templateId);
    failed.add(dealt.record.templateId);
  }
}

export function useOnlineRoom(state: State, dispatch: (action: Action) => void) {
  const assigning = useRef(false);
  const tried = useRef(new Set<string>());
  const failed = useRef(new Set<string>());
  const dealtAt = useRef(0);
  const lastPulse = useRef(0);
  const dealAgain = useRef(false);
  const fillTries = useRef(0);
  const rejoining = useRef(false);
  const handledRejoin = useRef(0);
  const playersRef = useRef(state.players);
  const nameRef = useRef(state.nameDraft);
  const tierRef = useRef(state.tier);
  playersRef.current = state.players;
  nameRef.current = state.nameDraft;
  tierRef.current = state.tier;
  const screenRef = useRef(state.screen);
  screenRef.current = state.screen;
  const autoRejoin = useRef(0);
  const sentVotes = useRef(new Map<string, string>());
  const presenceChannelRef = useRef<ReturnType<NonNullable<ReturnType<typeof getSupabase>>['channel']> | null>(null);
  const pullNowRef = useRef<((scope: PullScope) => void) | null>(null);

  useEffect(() => {
    if (state.playMode !== 'online' || state.screen !== 'name' || !state.roomCode) return;
    const db = client();
    if (!db) return;
    let cancel = false;
    void (async () => {
      try {
        await ensureAnonymousUser(db);
        if (cancel) return;
        const room = await lookupRoom(db, state.roomCode);
        if (!room || cancel) return;
        const rows = await listPlayers(db, room.id);
        if (cancel) return;
        dispatch({ type: 'taken-avatars', avatars: rows.flatMap((row) => (row.avatar ? [row.avatar] : [])) });
      } catch {
        /* The host's room does not exist until they reach the lobby. */
      }
    })();
    return () => {
      cancel = true;
    };
  }, [state.playMode, state.screen, state.roomCode, dispatch]);

  const openingRoom = useRef(false);
  useEffect(() => {
    if (state.playMode !== 'online' || state.screen !== 'lobby' || state.liveRoomId || openingRoom.current) return;
    const db = client();
    if (!db) {
      dispatch({ type: 'live-error', message: 'offline' });
      return;
    }
    const you = state.players.find((player) => player.isYou);
    const name = (you?.customName || state.nameDraft).trim();
    const profile = { avatar: you?.avatar };
    if (!name) {
      dispatch({ type: 'live-error', message: 'failed' });
      return;
    }
    openingRoom.current = true;
    void (async () => {
      try {
        const userId = await ensureAnonymousUser(db);
        if (state.role === 'host') {
          const room = await hostRoom(db, {
            code: state.roomCode.trim(),
            concept: state.conceptText.trim(),
            spice: state.spice,
            language: state.lang,
            vip: state.tier === 'vip',
            gameMode: state.gameMode,
          });
          const self = await enterRoom(db, room.id, name, state.tier, userId, profile);
          dispatch({ type: 'live-bound', roomId: room.id, selfId: self.id, userId });
          return;
        }
        const room = await lookupRoom(db, state.roomCode.trim());
        if (!room) {
          dispatch({ type: 'live-error', message: 'missing' });
          return;
        }
        const self = await enterRoom(db, room.id, name, state.tier, userId, profile);
        dispatch({
          type: 'live-bound',
          roomId: room.id,
          selfId: self.id,
          userId,
          spice: spiceFromRoom(room.spice_level),
          concept: room.concept_text ?? '',
          gameMode: gameModeFromRoom(room.game_mode),
        });
      } catch {
        dispatch({ type: 'live-error', message: 'failed' });
      } finally {
        openingRoom.current = false;
      }
    })();
  }, [state.playMode, state.screen, state.liveRoomId, state.roomCode, state.role, state.nameDraft, state.players, state.conceptText, state.spice, state.lang, state.tier, state.gameMode, dispatch]);

  // Keep rooms.game_mode synced if host switches mode while already in lobby
  const syncedModeRef = useRef<string | null>(null);
  useEffect(() => {
    if (state.playMode !== 'online' || state.role !== 'host' || state.screen !== 'lobby' || !state.liveRoomId) return;
    const key = `${state.liveRoomId}:${state.gameMode}`;
    if (syncedModeRef.current === key) return;
    const db = client();
    if (!db) return;
    syncedModeRef.current = key;
    void updateRoomMode(db, state.liveRoomId, state.gameMode).catch(() => {
      syncedModeRef.current = null;
    });
  }, [state.playMode, state.role, state.screen, state.liveRoomId, state.gameMode]);

  useEffect(() => {
    if (state.playMode !== 'online' || !state.liveRoomId || !state.liveSelfId) return;
    const db = client();
    if (!db) return;
    const roomId = state.liveRoomId;
    const selfId = state.liveSelfId;
    const userId = state.liveUserId;
    const host = state.role === 'host';
    let stop = false;
    let failures = 0;
    const noteLoss = (kind: 'room' | 'seat') => {
      if (autoRejoin.current < 1) {
        autoRejoin.current += 1;
        dispatch({ type: 'ask-rejoin' });
        return;
      }
      dispatch({ type: 'live-lost', kind });
    };
    let roomCache: Awaited<ReturnType<typeof readRoom>> = null;
    let playersCache: Awaited<ReturnType<typeof listPlayers>> = [];
    let missionsCache: Awaited<ReturnType<typeof listMissions>> = [];
    let votesCache: Awaited<ReturnType<typeof listVotes>> = [];
    let ballotsCache: Awaited<ReturnType<typeof listBallots>> = [];
    let primed = false;
    let revealedSynced = false;
    const dispatchSnapshot = (room: NonNullable<typeof roomCache>, synced: boolean) => {
      const records = missionsCache.flatMap((row) => {
        const record = recordFromRow(row, selfId);
        return record ? [record] : [];
      });
      const couple = coupleFromVotes(votesCache, selfId);
      dispatch({
        type: 'live-pull',
        status: room.status,
        players: playersFromRows(playersCache, selfId),
        records,
        guesses: guessesFromVotes(votesCache, selfId),
        host,
        gameMode: gameModeFromRoom(room.game_mode),
        challenge: couple.pending,
        verdict: couple.verdict,
        votingIndex: room.voting_index ?? 0,
        votingPhase: room.voting_phase ?? 'idle',
        ballots: ballotsFromRows(ballotsCache, selfId),
        adFree: Boolean(room.vip_ad_free),
        lastCompletedMissionId: room.last_completed_mission_id ?? null,
        lastCompletedBy: room.last_completed_by ?? null,
        lastCompletedSeq: room.last_completed_seq ?? 0,
        revealedSynced: synced,
      });
    };
    const pull = async (scope: PullScope) => {
      if (stop) return;
      const wantRoom = !primed || scope === 'all' || scope === 'play' || scope === 'room';
      let wantPlayers = !primed || scope === 'all' || scope === 'play' || scope === 'players' || scope === 'votes' || scope === 'missions';
      let wantMissions = !primed || scope === 'all' || scope === 'play' || scope === 'missions';
      let wantVotes = !primed || scope === 'all' || scope === 'play' || scope === 'votes';
      let wantBallots = !primed || scope === 'all' || scope === 'ballots';
      if (wantRoom) roomCache = await readRoom(db, roomId);
      if (stop) return;
      if (!roomCache) {
        noteLoss('room');
        return;
      }
      const revealedNow = isRoomRevealed(roomCache);
      if (!revealedNow) {
        revealedSynced = false;
      } else if (!revealedSynced) {
        if (primed) dispatchSnapshot(roomCache, false);
        wantPlayers = true;
        wantMissions = true;
        wantVotes = true;
        wantBallots = true;
      } else if (scope === 'room') {
        wantBallots = true;
        wantVotes = true;
        if (roomCache.voting_phase === 'podium' || roomCache.status === 'finished') {
          wantPlayers = true;
          wantMissions = true;
        }
      }
      const wantPodium = roomCache.voting_phase === 'podium' || roomCache.status === 'finished';
      if (wantPodium && primed && screenRef.current !== 'podium') {
        dispatchSnapshot(roomCache, true);
      }
      const [nextPlayers, nextMissions, nextVotes, nextBallots, nextPodium] = await Promise.all([
        wantPlayers ? listPlayers(db, roomId) : Promise.resolve(null),
        wantMissions ? listMissions(db, roomId) : Promise.resolve(null),
        wantVotes ? listVotes(db, roomId) : Promise.resolve(null),
        wantBallots ? listBallots(db, roomId) : Promise.resolve(null),
        wantPodium ? fetchRoomPodium(db, roomId, selfId).catch(() => null) : Promise.resolve(null),
      ]);
      if (nextPlayers) playersCache = nextPlayers;
      if (nextMissions) missionsCache = nextMissions;
      if (nextVotes) votesCache = nextVotes;
      if (nextBallots) ballotsCache = nextBallots;
      primed = true;
      if (revealedNow && wantMissions) revealedSynced = true;
      if (stop) return;
      const mine = playersCache.find((row) => row.id === selfId || (userId !== null && row.session_id === userId));
      if (wantPlayers && !mine) {
        noteLoss('seat');
        return;
      }
      if (mine && mine.id !== selfId && userId) {
        dispatch({ type: 'live-bound', roomId, selfId: mine.id, userId });
        return;
      }
      failures = 0;
      autoRejoin.current = 0;
      if (nextPodium) dispatch({ type: 'server-podium', podium: nextPodium });
      dispatchSnapshot(roomCache, revealedNow ? revealedSynced : false);
    };
    let isBackgrounded = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    let resumeGraceUntil = 0;
    let resumeInFlight = false;
    let lastResumeTriggerAt = 0;
    const onPullError = () => {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (isBackgrounded || offline || Date.now() < resumeGraceUntil) return;
      failures += 1;
      if (failures >= 4) noteLoss('room');
    };
    let pulling = false;
    let pendingPull: PullScope | null = null;
    const triggerPull = (scope: PullScope) => {
      if (stop) return;
      if (pulling) {
        pendingPull = !pendingPull || pendingPull === scope ? scope : 'all';
        return;
      }
      pulling = true;
      let pullTimer = 0;
      const pullTimeout = new Promise<never>((_resolve, reject) => {
        pullTimer = window.setTimeout(() => reject(new Error('pull-timeout')), 10_000);
      });
      void Promise.race([pull(scope), pullTimeout])
        .catch(onPullError)
        .finally(() => {
          window.clearTimeout(pullTimer);
          pulling = false;
          if (!stop && pendingPull) {
            const next = pendingPull;
            pendingPull = null;
            triggerPull(next);
          }
        });
    };
    const reconnectOnResume = () => {
      if (stop || resumeInFlight) return;
      resumeInFlight = true;
      void (async () => {
        const delays = [0, 700, 1500, 3000];
        for (const delay of delays) {
          if (stop || isBackgrounded) break;
          if (delay > 0) await new Promise((r) => window.setTimeout(r, delay));
          if (stop || isBackgrounded) break;
          try {
            await db.auth.getSession().catch(() => undefined);
            void refreshLiveToken(roomId).catch(() => undefined);
            void touchPresence(db, roomId, false).catch(() => undefined);
            await pull('all');
            failures = 0;
            autoRejoin.current = 0;
            break;
          } catch {
            // Transient wake-up error: retry silently during the resume grace window.
          }
        }
        resumeInFlight = false;
      })();
    };
    const onForeground = () => {
      if (stop) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      isBackgrounded = false;
      resumeGraceUntil = Date.now() + 8_000;
      failures = 0;
      autoRejoin.current = 0;
      const now = Date.now();
      if (now - lastResumeTriggerAt < 250) return;
      lastResumeTriggerAt = now;
      reconnectOnResume();
    };
    pullNowRef.current = triggerPull;
    triggerPull('all');
    const timer = window.setInterval(() => {
      if (isBackgrounded) return;
      const playing = screenRef.current === 'game' || screenRef.current === 'lobby';
      triggerPull(playing ? 'play' : 'all');
    }, ROOM_POLL_MS);
    const lobbyTimer = window.setInterval(() => {
      if (screenRef.current !== 'lobby') return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      triggerPull('play');
    }, LOBBY_POLL_MS);
    const gameSyncTimer = window.setInterval(() => {
      const sc = screenRef.current;
      if (sc !== 'game' && sc !== 'vote') return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      triggerPull(sc === 'vote' ? 'room' : 'play');
    }, GAME_SYNC_POLL_MS);
    let queued: PullScope | null = null;
    let debounce = 0;
    const unsubscribe = subscribeRoom(
      db,
      roomId,
      (table) => {
        const scope = scopeFor(table);
        queued = !queued || queued === scope ? scope : 'all';
        const delay = table === 'rooms' ? 40 : 120;
        window.clearTimeout(debounce);
        debounce = window.setTimeout(() => {
          const next = queued ?? 'all';
          queued = null;
          triggerPull(next);
        }, delay);
      },
      () => {
        const scope: PullScope = screenRef.current === 'game' || screenRef.current === 'lobby' ? 'play' : 'all';
        triggerPull(scope);
      },
    );
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        isBackgrounded = true;
      } else if (document.visibilityState === 'visible') {
        onForeground();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onForeground);
    window.addEventListener('pageshow', onForeground);
    window.addEventListener('online', onForeground);
    let removeAppSync = () => {};
    if (Capacitor.isNativePlatform()) {
      void import('@capacitor/app').then(({ App }) => {
        if (stop) return;
        void App.addListener('appStateChange', ({ isActive }) => {
          if (isActive) {
            onForeground();
          } else {
            isBackgrounded = true;
          }
        }).then((handle) => {
          removeAppSync = () => {
            void handle.remove();
          };
        });
      });
    }
    return () => {
      stop = true;
      if (pullNowRef.current === triggerPull) pullNowRef.current = null;
      window.clearInterval(timer);
      window.clearInterval(lobbyTimer);
      window.clearInterval(gameSyncTimer);
      window.clearTimeout(debounce);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onForeground);
      window.removeEventListener('pageshow', onForeground);
      window.removeEventListener('online', onForeground);
      removeAppSync();
      unsubscribe();
    };
  }, [state.playMode, state.liveRoomId, state.liveSelfId, state.liveUserId, state.role, state.syncNonce, dispatch]);

  useEffect(() => {
    if (state.playMode !== 'online' || state.role !== 'host' || state.screen !== 'game') return;
    if (state.livePublished || !state.liveRoomId || !state.liveSelfId || !state.records.length) return;
    const db = client();
    if (!db) return;
    let cancel = false;
    const roomId = state.liveRoomId;
    const selfId = state.liveSelfId;
    const offers = state.records
      .filter((record) => record.status === 'active')
      .map((record) => rowFromRecord(record, roomId, selfId));
    void (async () => {
      try {
        const started = await startRoomGame(db, roomId, offers);
        if (cancel) return;
        let rows = started === 'missing' ? null : started;
        if (started === 'missing') {
          const filled = await fillRoomMissions(db, roomId, offers);
          if (cancel) return;
          if (filled === 'missing') await publishMissions(db, roomId, state.records, selfId);
          if (cancel) return;
          rows = await listMissions(db, roomId);
          await setRoomStatus(db, roomId, 'playing');
        }
        if (cancel) return;
        const records = (rows ?? []).flatMap((row) => {
          const record = recordFromRow(row, selfId);
          return record ? [record] : [];
        });
        dispatch({ type: 'live-records', records: records.length ? records : state.records, published: true });
        void presenceChannelRef.current?.send({ type: 'broadcast', event: 'room-phase', payload: { phase: 'playing' } });
        pullNowRef.current?.('all');
      } catch {
        if (!cancel) dispatch({ type: 'live-start-rejected' });
      }
    })();
    return () => {
      cancel = true;
    };
  }, [state.playMode, state.role, state.screen, state.livePublished, state.liveRoomId, state.liveSelfId, state.records, dispatch]);

  // Sync non-host lobby readiness to Supabase so host and server gate see ready = true
  const youReady = Boolean(state.players.find((p) => p.isYou)?.ready);
  const syncedReadyFor = useRef<string | null>(null);
  useEffect(() => {
    if (state.playMode !== 'online' || state.screen !== 'lobby' || !state.liveRoomId || !state.liveSelfId) return;
    if (!youReady) return;
    const key = `${state.liveRoomId}:${state.liveSelfId}`;
    if (syncedReadyFor.current === key) return;
    const db = client();
    if (!db) return;
    syncedReadyFor.current = key;
    void updateSelf(db, state.liveSelfId, { ready: true })
      .then(() => {
        void presenceChannelRef.current?.send({ type: 'broadcast', event: 'lobby-sync', payload: { playerId: state.liveSelfId } });
      })
      .catch(() => {
        syncedReadyFor.current = null;
      });
  }, [state.playMode, state.screen, state.liveRoomId, state.liveSelfId, youReady]);

  const lastRetryAsk = useRef(0);
  useEffect(() => {
    if (state.retryMissionAsk !== lastRetryAsk.current) {
      lastRetryAsk.current = state.retryMissionAsk;
      fillTries.current = 0;
      failed.current.clear();
      dealtAt.current = 0;
    }
  }, [state.retryMissionAsk]);

  useEffect(() => {
    if (state.playMode !== 'online' || !state.livePublished || state.screen !== 'game' || state.liveLost) return;
    if (!state.liveRoomId || !state.liveSelfId) return;
    if (state.pendingMissionAction) return;
    if (assigning.current) {
      dealAgain.current = true;
      return;
    }
    const challengeOpen = Boolean(state.coupleChallenge && state.records.some((record) => record.id === state.coupleChallenge?.missionId && record.status === 'active'));
    if (challengeOpen) return;
    const selfWaiting = !state.records.some((record) => record.playerId === 'you' && record.status === 'active');
    const unpublished = state.records.some((record) => record.status === 'active' && !isUuid(record.id));
    const pulsed = state.dealPulse !== lastPulse.current;
    if (!selfWaiting && !unpublished && !pulsed && Date.now() - dealtAt.current < 8000) return;
    const db = client();
    if (!db) return;
    const roomId = state.liveRoomId;
    const selfId = state.liveSelfId;
    const snapshot = state;
    assigning.current = true;
    dealtAt.current = Date.now();
    lastPulse.current = state.dealPulse;
    void (async () => {
      let retry = false;
      try {
        const gaps = await roomMissionGaps(db, roomId);
        if (gaps === 'missing') {
          if (snapshot.role === 'host') await legacyAssign(db, snapshot, selfId, roomId, tried.current, failed.current, dispatch);
          return;
        }
        const offers = offersFor(snapshot, gaps, selfId, roomId, failed.current);
        if (!offers.length) return;
        const filled = await fillRoomMissions(db, roomId, offers);
        if (filled === 'missing') {
          if (snapshot.role === 'host') await legacyAssign(db, snapshot, selfId, roomId, tried.current, failed.current, dispatch);
          return;
        }
        const inserted = new Set(filled.inserted);
        const busy = new Set(filled.busy);
        if (!inserted.size) {
          for (const offer of offers) {
            const playerId = String(offer.player_id ?? '');
            const template = String(offer.mission_id ?? '');
            if (!template || busy.has(playerId)) continue;
            failed.current.add(template);
            fillTries.current += 1;
            retry = fillTries.current < 3;
          }
        } else {
          fillTries.current = 0;
        }
        const rows = await listMissions(db, roomId);
        const records = rows.flatMap((row) => {
          const record = recordFromRow(row, selfId);
          return record ? [record] : [];
        });
        for (const record of records) {
          const local = snapshot.records.find((item) => item.templateId === record.templateId && item.playerId === record.playerId && !isUuid(item.id));
          if (local) dispatch({ type: 'live-adopt', localId: local.id, record });
          else if (inserted.has(record.templateId) || (record.playerId === 'you' && record.status === 'active')) {
            dispatch({ type: 'live-append', record });
          }
        }
      } catch {
        /* The next poll or completion retries. */
      } finally {
        assigning.current = false;
        if (dealAgain.current || retry) {
          dealAgain.current = false;
          dispatch({ type: 'mission-synced' });
        }
      }
    })();
  }, [state, dispatch]);

  const inFlightAction = useRef<string | null>(null);
  useEffect(() => {
    if (state.playMode !== 'online' || !state.pendingMissionAction || !state.liveRoomId || !state.liveSelfId) return;
    const action = state.pendingMissionAction;
    if (inFlightAction.current === action.clientActionId) return;
    const db = client();
    if (!db) {
      dispatch({ type: 'mission-action-fail', missionId: action.missionId });
      return;
    }
    inFlightAction.current = action.clientActionId;
    const roomId = state.liveRoomId;
    const selfId = state.liveSelfId;
    const rpcName =
      action.kind === 'complete'
        ? 'complete_mission'
        : action.kind === 'skip'
          ? 'skip_mission'
          : 'report_impossible_mission';
    const offers = buildCandidateOffersForPlayer(state, 'you', selfId, roomId, failed.current, [], [], 12);
    let timer = 0;
    const call = resolveMissionAtomic(db, rpcName, roomId, action.missionId, action.clientActionId, offers, selfId);
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = window.setTimeout(() => reject(new Error('timeout')), 8000);
    });
    void Promise.race([call, timeout])
      .then(async (res) => {
        if (res === 'missing') {
          const fallbackStatus = action.kind === 'complete' ? 'completed' : action.kind === 'skip' ? 'skipped' : 'impossible';
          await updateMissionStatus(db, action.missionId, fallbackStatus);
          if (action.kind === 'complete') {
            const ch = presenceChannelRef.current ?? getSupabase()?.channel(`qovert-presence-${roomId}`);
            void ch?.send({
              type: 'broadcast',
              event: 'mission-done',
              payload: { missionId: action.missionId, playerId: selfId },
            });
          }
          dispatch({ type: 'mission-action-ok', missionId: action.missionId, nextMission: null, scores: [] });
          return;
        }
        if (action.kind === 'complete') {
          const ch = presenceChannelRef.current ?? getSupabase()?.channel(`qovert-presence-${roomId}`);
          void ch?.send({
            type: 'broadcast',
            event: 'mission-done',
            payload: { missionId: action.missionId, playerId: selfId },
          });
        }
        dispatch({
          type: 'mission-action-ok',
          missionId: res.missionId,
          nextMission: res.nextMission,
          scores: res.scores,
        });
      })
      .catch(() => {
        dispatch({ type: 'mission-action-fail', missionId: action.missionId });
      })
      .finally(() => {
        window.clearTimeout(timer);
        if (inFlightAction.current === action.clientActionId) inFlightAction.current = null;
      });
  }, [state.playMode, state.pendingMissionAction, state.liveRoomId, state.liveSelfId, dispatch]);

  useEffect(() => {
    if (state.playMode !== 'online' || state.screen !== 'podium' || !state.liveRoomId || !state.liveSelfId) return;
    const db = client();
    if (!db) return;
    let cancel = false;
    const roomId = state.liveRoomId;
    const selfId = state.liveSelfId;
    void fetchRoomPodium(db, roomId, selfId)
      .then((podium) => {
        if (!cancel && podium) dispatch({ type: 'server-podium', podium });
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, [state.playMode, state.screen, state.liveRoomId, state.liveSelfId, state.syncNonce, state.records.length, state.guesses.length, dispatch]);

  useEffect(() => {
    if (state.playMode !== 'online' || state.role !== 'host' || !state.liveRoomId) return;
    const db = client();
    if (!db) return;
    const status: RoomStatus | null =
      state.screen === 'summary' || state.screen === 'interstitial' ? 'summary' : state.screen === 'podium' ? 'finished' : null;
    if (!status) return;
    void setRoomStatus(db, state.liveRoomId, status)
      .then(() => {
        void presenceChannelRef.current?.send({
          type: 'broadcast',
          event: 'room-phase',
          payload: { phase: status },
        });
        pullNowRef.current?.('all');
      })
      .catch(() => undefined);
  }, [state.playMode, state.role, state.liveRoomId, state.screen]);

  useEffect(() => {
    if (state.playMode !== 'online' || state.gameMode === 'couple' || !state.liveRoomId || !state.liveSelfId) return;
    const db = client();
    if (!db) return;
    for (const guess of state.guesses) {
      const mark = guess.caught === true ? 'confirmed' : guess.caught === false ? 'rejected' : 'voting';
      if (isUuid(guess.id)) {
        sentVotes.current.set(guess.id, mark);
        continue;
      }
      if (sentVotes.current.has(guess.id)) continue;
      const suspect = state.players.find((player) => namesMatch(guess.who, player));
      sentVotes.current.set(guess.id, mark);
      const roomId = state.liveRoomId;
      const selfId = state.liveSelfId;
      const suspectRemoteId = suspect ? remotePlayerId(suspect.id, selfId) : null;
      void (async () => {
        try {
          const rpcRes = await submitGroupGuess(db, {
            roomId,
            missionId: isUuid(guess.missionId) ? guess.missionId : null,
            suspectId: suspectRemoteId,
            who: guess.who,
            what: guess.what,
          });
          if (rpcRes === 'missing' && isUuid(guess.missionId) && suspectRemoteId) {
            await insertVote(db, {
              roomId,
              missionId: guess.missionId,
              accuserId: remotePlayerId(guess.guesserId, selfId),
              suspectId: suspectRemoteId,
              who: guess.who,
              what: guess.what,
            });
          } else if (typeof rpcRes === 'string' && isUuid(rpcRes)) {
            sentVotes.current.set(rpcRes, mark);
            dispatch({ type: 'guess-synced', localId: guess.id, remoteId: rpcRes });
          }
          pullNowRef.current?.('votes');
        } catch {
          sentVotes.current.delete(guess.id);
          dispatch({ type: 'guess-failed', localId: guess.id, message: 'failed' });
        }
      })();
    }
  }, [state.playMode, state.gameMode, state.liveRoomId, state.liveSelfId, state.guesses, state.players]);

  useEffect(() => {
    if (state.playMode !== 'online' || !state.liveSelfId || !state.scoreDirty) return;
    const db = client();
    const me = state.players.find((player) => player.isYou);
    if (!db || !me) return;
    if (state.couplePush === 'complete') return;
    const patch = { wants_finish: Boolean(me.finishReady), done_count: me.doneCount ?? 0 };
    void updateSelf(db, state.liveSelfId, patch)
      .then(() => {
        dispatch({ type: 'score-synced' });
        pullNowRef.current?.('all');
      })
      .catch(() => undefined);
  }, [state.playMode, state.liveSelfId, state.scoreDirty, state.couplePush, state.players, dispatch]);

  useEffect(() => {
    if (state.playMode !== 'online' || !state.liveRoomId || !state.couplePush) return;
    const db = client();
    const push = state.couplePush;
    const voteId = state.pendingCoupleVote ?? state.coupleChallenge?.id ?? '';
    const verdict = push === 'verdict-caught' || push === 'verdict-escaped';
    if (!db) {
      dispatch({ type: 'live-error', message: 'failed' });
      if (verdict) dispatch({ type: 'couple-recover', now: Date.now() });
      dispatch({ type: 'couple-pushed' });
      return;
    }
    const roomId = state.liveRoomId;
    let cancel = false;
    const catchMissionId = state.pendingCatchMissionId;
    const call = (async () => {
      if (push === 'complete') await callCouple(db, 'couple_complete', { p_room_id: roomId });
      else if (push === 'catch') await callCouple(db, 'couple_challenge', catchMissionId ? { p_room_id: roomId, p_mission_id: catchMissionId } : { p_room_id: roomId });
      else if (voteId) await callCouple(db, 'couple_verdict', { p_vote_id: voteId, p_caught: push === 'verdict-caught' });
      else throw new Error('missing vote');
    })();
    let timer = 0;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = window.setTimeout(() => reject(new Error('timeout')), 8000);
    });
    void Promise.race([call, timeout])
      .then(() => {
        if (!cancel) pullNowRef.current?.('all');
      })
      .catch(() => {
        if (cancel) return;
        dispatch({ type: 'live-error', message: 'failed' });
        if (verdict) dispatch({ type: 'couple-recover', now: Date.now() });
      })
      .finally(() => {
        window.clearTimeout(timer);
        if (!cancel) dispatch({ type: 'couple-pushed' });
      });
    return () => {
      cancel = true;
    };
  }, [state.playMode, state.liveRoomId, state.couplePush, state.pendingCatchMissionId, state.pendingCoupleVote, state.coupleChallenge, dispatch]);

  useEffect(() => {
    if (state.playMode !== 'online' || !state.liveRoomId || !state.votePush) return;
    if (state.gameMode === 'couple' && state.votePush.kind !== 'impossible') return;
    const db = client();
    if (!db) return;
    const push = state.votePush;
    const roomId = state.liveRoomId;
    void (async () => {
      try {
        if (push.kind === 'impossible') await callRoom(db, 'settle_couple_impossible', { p_room_id: roomId, p_mission_id: push.missionId, p_confirm: push.result === 'voided' });
        else if (push.kind === 'phase') {
          await callRoom(db, 'set_vote_phase', { p_room_id: roomId, p_phase: push.phase });
          void presenceChannelRef.current?.send({ type: 'broadcast', event: 'room-phase', payload: { phase: push.phase } });
          pullNowRef.current?.('all');
        } else if (push.kind === 'ballot') {
          for (let attempt = 0; attempt < 3; attempt += 1) {
            try {
              await callRoom(db, 'cast_ballot', { p_room_id: roomId, p_index: push.index, p_choice: push.choice });
              break;
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              if (msg.includes('mission_caught') || msg.includes('owner_cannot_vote') || msg.includes('catch_vote_pending')) break;
              if (attempt === 2) throw err;
              await new Promise((r) => window.setTimeout(r, 200 * (attempt + 1)));
            }
          }
          pullNowRef.current?.('all');
        } else if (push.kind === 'approve-all') {
          await callRoom(db, 'approve_all_to_podium', { p_room_id: roomId });
          void presenceChannelRef.current?.send({ type: 'broadcast', event: 'room-phase', payload: { phase: 'podium' } });
          pullNowRef.current?.('all');
        } else {
          await callRoom(db, 'advance_vote', { p_room_id: roomId });
          void presenceChannelRef.current?.send({ type: 'broadcast', event: 'room-phase', payload: { phase: 'advance' } });
          pullNowRef.current?.('all');
        }
      } catch {
        /* The next tap or poll retries the same step. */
      }
      dispatch({ type: 'vote-pushed' });
    })();
  }, [state.playMode, state.liveRoomId, state.votePush, state.gameMode, dispatch]);

  useEffect(() => {
    if (state.playMode !== 'online' || state.gameMode === 'couple' || !state.liveRoomId || !state.catchVotePush) return;
    const db = client();
    if (!db) return;
    const push = state.catchVotePush;
    void (async () => {
      try {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            const res = await judgeGroupGuess(db, push.voteId, push.caught);
            if (res === 'missing') {
              await updateVoteStatus(db, push.voteId, push.caught ? 'confirmed' : 'rejected');
            } else if (res.resolved) {
              void presenceChannelRef.current?.send({
                type: 'broadcast',
                event: 'room-phase',
                payload: { phase: res.caught ? 'vote-caught' : 'vote-clear' },
              });
            }
            break;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.includes('owner_cannot_vote')) break;
            if (attempt === 2) throw err;
            await new Promise((r) => window.setTimeout(r, 200 * (attempt + 1)));
          }
        }
        pullNowRef.current?.('all');
      } catch {
        /* The next tap or poll retries the same catch vote. */
      }
      dispatch({ type: 'catch-vote-pushed' });
    })();
  }, [state.playMode, state.gameMode, state.liveRoomId, state.catchVotePush, dispatch]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    if (state.playMode !== 'online' || state.screen !== 'game' || !state.liveRoomId || !state.liveSelfId) {
      stopNativeRoomMonitor();
      return;
    }
    const supa = getSupabase();
    if (!supa) return;
    const roomId = state.liveRoomId;
    const selfId = state.liveSelfId;
    const lastSeq = state.lastCompletedSeq;
    const lang = state.lang;
    let cancelled = false;
    void supa.auth.getSession().then(({ data }) => {
      if (cancelled) return;
      const token = data.session?.access_token;
      if (!token) return;
      startNativeRoomMonitor({
        supabaseUrl: SUPABASE_URL,
        anonKey: SUPABASE_PUBLISHABLE_KEY,
        accessToken: token,
        roomId,
        selfId,
        lastSeq,
        lang,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [state.playMode, state.screen, state.liveRoomId, state.liveSelfId, state.lang]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    if (state.playMode !== 'online' || state.screen !== 'game' || !state.liveRoomId) return;
    const supa = getSupabase();
    if (!supa) return;
    void supa.auth.getSession().then(({ data }) => {
      const token = data.session?.access_token ?? '';
      updateNativeRoomMonitor(token, state.lastCompletedSeq, state.lang);
    });
  }, [state.playMode, state.screen, state.liveRoomId, state.lastCompletedSeq, state.lang]);

  const leaving = useRef(false);
  useEffect(() => {
    if (state.playMode !== 'online' || !state.depart || !state.liveRoomId || leaving.current) return;
    const db = client();
    const roomId = state.liveRoomId;
    leaving.current = true;
    const done = () => {
      leaving.current = false;
      dispatch({ type: 'departed' });
    };
    if (!db) {
      leaveRoomKeepalive(roomId);
      done();
      return;
    }
    void leaveRoom(db, roomId).catch(() => leaveRoomKeepalive(roomId)).finally(done);
  }, [state.playMode, state.depart, state.liveRoomId, dispatch]);

  useEffect(() => {
    if (state.playMode !== 'online' || !state.liveRoomId || !state.liveSelfId || state.depart) return;
    const db = client();
    const supabase = getSupabase();
    if (!db || !supabase) return;
    const roomId = state.liveRoomId;
    const selfId = state.liveSelfId;
    let stopped = false;
    const away = () => document.hidden;
    const channel = supabase.channel(`qovert-presence-${roomId}`, {
      config: { presence: { key: selfId }, broadcast: { self: false } },
    });
    presenceChannelRef.current = channel;
    channel.on('broadcast', { event: 'mission-done' }, ({ payload }) => {
      const body = (payload ?? {}) as { missionId?: string; playerId?: string };
      if (!body.missionId || body.playerId === selfId) return;
      dispatch({ type: 'remote-done', missionId: body.missionId, playerId: body.playerId ?? '' });
    });
    channel.on('broadcast', { event: 'room-phase' }, () => {
      pullNowRef.current?.('all');
    });
    channel.on('broadcast', { event: 'lobby-sync' }, () => {
      pullNowRef.current?.('players');
    });
    let trackedAway: boolean | null = null;
    let trackedAt = 0;
    const track = (next: boolean, force = false) => {
      const now = Date.now();
      if (!force && next === trackedAway && now - trackedAt < TRACK_MIN_MS) return;
      trackedAway = next;
      trackedAt = now;
      void channel.track({ player_id: selfId, away: next }).catch(() => undefined);
    };
    const pending = new Map<string, number>();
    channel.on('presence', { event: 'leave' }, ({ leftPresences }) => {
      const rows = (leftPresences ?? []) as Array<{ player_id?: string }>;
      for (const presence of rows) {
        const id = presence.player_id;
        if (!id || id === selfId || pending.has(id)) continue;
        const timer = window.setTimeout(() => {
          pending.delete(id);
          if (!stopped) void sweepRoom(db, roomId).catch(() => undefined);
        }, 18000);
        pending.set(id, timer);
      }
    });
    channel.on('presence', { event: 'join' }, ({ newPresences }) => {
      const rows = (newPresences ?? []) as Array<{ player_id?: string }>;
      for (const presence of rows) {
        const timer = pending.get(presence.player_id ?? '');
        if (!timer) continue;
        window.clearTimeout(timer);
        pending.delete(presence.player_id ?? '');
      }
    });
    void channel.subscribe(async (status) => {
      if (status === 'SUBSCRIBED' && !stopped) {
        track(away(), true);
        if (screenRef.current === 'lobby') {
          void channel.send({ type: 'broadcast', event: 'lobby-sync', payload: { playerId: selfId } });
        }
      }
    });
    const beat = window.setInterval(() => {
      void refreshLiveToken(roomId).catch(() => undefined);
      void touchPresence(db, roomId, away()).catch(() => undefined);
      void sweepRoom(db, roomId).catch(() => undefined);
    }, HEARTBEAT_MS);
    const native = Capacitor.isNativePlatform();
    const onPageHide = (event: PageTransitionEvent) => {
      if (shouldLeaveOnPageHide(native, event.persisted)) leaveRoomKeepalive(roomId);
      markAwayKeepalive(roomId);
      track(true, true);
    };
    const onVisible = () => {
      if (stopped) return;
      if (document.hidden) {
        markAwayKeepalive(roomId);
        track(true, true);
        return;
      }
      void touchPresence(db, roomId, false).catch(() => undefined);
      track(false, true);
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisible);
    let removeApp = () => {};
    if (native) {
      void import('@capacitor/app').then(({ App }) => {
        if (stopped) return;
        void App.addListener('appStateChange', ({ isActive }) => {
          if (stopped) return;
          if (isActive) {
            void touchPresence(db, roomId, false).catch(() => undefined);
            track(false, true);
          } else {
            markAwayKeepalive(roomId);
            track(true, true);
          }
        }).then((handle) => {
          removeApp = () => {
            void handle.remove();
          };
        });
      });
    }
    void refreshLiveToken(roomId);
    const youMeta = playersRef.current.find((p) => p.isYou);
    rememberLiveSession(roomId, null, { code: state.roomCode, selfId, name: youMeta?.customName || nameRef.current, avatar: youMeta?.avatar });
    return () => {
      stopped = true;
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisible);
      removeApp();
      window.clearInterval(beat);
      for (const timer of pending.values()) window.clearTimeout(timer);
      if (presenceChannelRef.current === channel) presenceChannelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [state.playMode, state.liveRoomId, state.liveSelfId, state.depart]);

  useEffect(() => {
    if (state.playMode !== 'online' || !state.rejoinAsk || !state.liveRoomId) return;
    if (state.rejoinAsk === handledRejoin.current || rejoining.current) return;
    const db = client();
    if (!db) {
      dispatch({ type: 'live-lost', kind: 'room' });
      return;
    }
    const roomId = state.liveRoomId;
    const selfId = state.liveSelfId;
    const userId = state.liveUserId;
    const you = playersRef.current.find((player) => player.isYou);
    const name = (you?.customName || nameRef.current || 'שחקן').trim() || 'שחקן';
    const avatar = you?.avatar;
    const tier = tierRef.current;
    handledRejoin.current = state.rejoinAsk;
    rejoining.current = true;
    let cancel = false;
    void (async () => {
      const delays = [0, 600, 1500, 2500];
      let restored = false;
      let missingRoom = false;
      for (const delay of delays) {
        if (cancel) break;
        if (delay > 0) await new Promise((r) => window.setTimeout(r, delay));
        if (cancel) break;
        try {
          await db.auth.getSession().catch(() => undefined);
          const room = await readRoom(db, roomId);
          if (cancel) break;
          if (!room) {
            missingRoom = true;
            break;
          }
          const signedIn = userId || await ensureAnonymousUser(db);
          const players = await listPlayers(db, roomId);
          let mine = players.find((row) => row.id === selfId || row.session_id === signedIn);
          if (!mine) mine = await enterRoom(db, roomId, name, tier, signedIn, { avatar });
          if (cancel || !mine) break;
          await touchPresence(db, roomId, false);
          if (mine.id !== selfId) dispatch({ type: 'live-bound', roomId, selfId: mine.id, userId: signedIn });
          dispatch({ type: 'live-restored' });
          pullNowRef.current?.('all');
          restored = true;
          break;
        } catch {
          // Retry transient network errors during app switch / reconnect.
        }
      }
      if (!cancel && !restored) {
        dispatch({ type: 'live-lost', kind: missingRoom ? 'room' : 'seat' });
      }
      rejoining.current = false;
    })();
    return () => {
      cancel = true;
      handledRejoin.current = 0;
    };
  }, [state.playMode, state.rejoinAsk, state.liveRoomId, state.liveSelfId, state.liveUserId, dispatch]);

  const resumeStarted = useRef(false);
  const lastResumeAsk = useRef(0);
  useEffect(() => {
    if (state.resumeAsk !== lastResumeAsk.current) {
      lastResumeAsk.current = state.resumeAsk;
      resumeStarted.current = false;
    }
    if (state.playMode !== 'online' || state.liveRoomId || state.screen !== 'home') return;
    if (resumeStarted.current) return;
    const roomId = storedRoomId();
    if (!roomId) return;
    const db = client();
    if (!db) return;
    resumeStarted.current = true;
    let cancel = false;
    void (async () => {
      try {
        const userId = await ensureAnonymousUser(db);
        if (cancel) return;
        const room = await readRoom(db, roomId);
        if (!room) {
          rememberLiveSession(null, null);
          return;
        }
        const [playerRows, missionRows, voteRows, ballotRows] = await Promise.all([
          listPlayers(db, roomId),
          listMissions(db, roomId),
          listVotes(db, roomId),
          listBallots(db, roomId),
        ]);
        if (cancel) return;
        const mine = playerRows.find((row) => row.session_id === userId);
        if (!mine) {
          rememberLiveSession(null, null);
          return;
        }
        await touchPresence(db, roomId, false);
        if (cancel) return;
        const records = missionRows.flatMap((row) => {
          const record = recordFromRow(row, mine.id);
          return record ? [record] : [];
        });
        // 1.0.12 P0: rows exist on the server but none could be parsed -> surface an error instead of silently showing nothing.
        if (!records.length && missionRows.length) dispatch({ type: 'live-error', message: 'failed' });
        const couple = coupleFromVotes(voteRows, mine.id);
        dispatch({
          type: 'live-resume',
          status: room.status,
          code: room.code,
          roomId: room.id,
          selfId: mine.id,
          userId,
          players: playersFromRows(playerRows, mine.id),
          records,
          guesses: guessesFromVotes(voteRows, mine.id),
          gameMode: gameModeFromRoom(room.game_mode),
          spice: spiceFromRoom(room.spice_level),
          concept: room.concept_text ?? '',
          challenge: couple.pending,
          votingIndex: room.voting_index ?? 0,
          votingPhase: room.voting_phase ?? 'idle',
          ballots: ballotsFromRows(ballotRows, mine.id),
          adFree: Boolean(room.vip_ad_free),
          lastCompletedMissionId: room.last_completed_mission_id ?? null,
          lastCompletedBy: room.last_completed_by ?? null,
          lastCompletedSeq: room.last_completed_seq ?? 0,
          revealedSynced: isRoomRevealed(room),
        });
      } catch {
        resumeStarted.current = false;
      }
    })();
    return () => {
      cancel = true;
    };
  }, [state.playMode, state.liveRoomId, state.screen, state.resumeAsk, dispatch]);
}
