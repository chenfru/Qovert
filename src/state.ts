import {
  buildMatch,
  canStart,
  completeActiveSim,
  dealEndless,
  isCaught,
  isRoomCode,
  makeRoomCode,
  reviewMissions,
  roomSalt,
  simVote,
  stepSims,
  skipWaitMs,
  syncScores,
  tally,
} from './logic';
import { nextAvatar } from './avatars';
import { CONCEPT_MAX, conceptHonorees } from './concept';
import { PROTOTYPE_MODE, withSkipBypass } from './config';
import { isUuid, mergeGuesses, mergeRecords, type RoomStatus } from './live';
import type { PlayMode } from './runtime';
import { clearOffer, readPlan, writePlan } from './plan';
import { playerHistoryKey, readMissionHistory, readPlayerHistory, readStorage, rememberMissions } from './safe';
import { coupleComplete, coupleFinish, coupleTick, coupleUnfinish, isCoupleFinishLocked, openCatch, resolveCouple } from './couples';
import { readAlertLedger, rememberAlertHandled } from './alerts';
import { applySettledVotes, everyoneVoted, remoteCompletionAlerts, votePhaseFrom, votersForItem, votingItems, type Ballot, type VotePhase } from './voting';

export type VotePush =
  | { kind: 'phase'; phase: 'summary' | 'voting' | 'podium' }
  | { kind: 'ballot'; index: number; choice: 'approved' | 'rejected' }
  | { kind: 'advance' }
  | { kind: 'approve-all' }
  | { kind: 'impossible'; missionId: string; result: 'voided' | 'rejected' };
import type { CompletionAlert, CoupleChallenge, GameMode, Guess, Lang, MissionRecord, MissionTemplate, PlanTier, Player, QueuedMission, Role, ServerPodium, SimPlan, SpiceLevel, VoteChoice } from './types';

export interface PendingMissionAction {
  kind: 'complete' | 'skip' | 'impossible';
  missionId: string;
  clientActionId: string;
  createdAt: number;
}

export type Screen = 'home' | 'join' | 'concept' | 'name' | 'lobby' | 'game' | 'interstitial' | 'left' | 'summary' | 'vote' | 'podium';

export interface State {
  lang: Lang;
  screen: Screen;
  role: Role | null;
  conceptText: string;
  roomCode: string;
  salt: number;
  joinDraft: string;
  joinError: boolean;
  nameDraft: string;
  avatarChoice: string;
  takenAvatars: string[];
  players: Player[];
  pool: MissionTemplate[];
  usedIds: string[];
  usedFamilies: string[];
  records: MissionRecord[];
  queues: Record<string, QueuedMission[]>;
  plans: SimPlan[];
  alerts: CompletionAlert[];
  guesses: Guess[];
  confirm: null | 'close' | 'leave' | 'ready' | 'back-lobby' | 'back-summary' | 'back-home';
  roomAdFree: boolean;
  ballots: Ballot[];
  votePhase: VotePhase;
  votePush: VotePush | null;
  catchVotePush: { voteId: string; caught: boolean } | null;
  revealedSynced: boolean;
  skipBypass: boolean;
  /** The active mission an earned rewarded ad unlocked, so Skip can be pressed now. */
  skipUnlockedId: string | null;
  voteIndex: number;
  pendingChoice: VoteChoice | null;
  outOfMissions: boolean;
  tier: PlanTier;
  spice: SpiceLevel;
  gameMode: GameMode;
  coupleChallenge: CoupleChallenge | null;
  coupleBanner: null | { kind: 'caught' | 'escaped'; delta: number; until: number };
  couplePush: null | 'catch' | 'complete' | 'verdict-caught' | 'verdict-escaped';
  pendingCatchMissionId: string | null;
  pendingCoupleVote: string | null;
  guessError: string | null;
  settledChallenges: string[];
  coupleVerdictSeen: string | null;
  scoreDirty: boolean;
  finishAskedAt: number | null;
  playMode: PlayMode;
  liveRoomId: string | null;
  liveSelfId: string | null;
  liveUserId: string | null;
  livePublished: boolean;
  liveError: 'offline' | 'missing' | 'failed' | null;
  /** Set when the room or this seat disappears, so the screen can offer a rejoin. */
  liveLost: null | 'room' | 'seat';
  rejoinAsk: number;
  syncNonce: number;
  dealPulse: number;
  /** Players whose completion was already broadcast, so a later poll does not stack a second popup. */
  announcedPlayers: string[];
  /** Mission IDs whose completion alert was already shown, preventing duplicate popups/vibrations. */
  announcedMissionIds: string[];
  lastCompletedSeq: number;
  depart: boolean;
  pendingMissionAction: PendingMissionAction | null;
  serverPodium: ServerPodium | null;
  retryMissionAsk: number;
  resumeAsk: number;
}

export type Action =
  | { type: 'lang'; lang: Lang }
  | { type: 'home' }
  | { type: 'open-join' }
  | { type: 'join-draft'; value: string }
  | { type: 'submit-join' }
  | { type: 'scan-join'; code: string }
  | { type: 'create' }
  | { type: 'concept-text'; value: string }
  | { type: 'confirm-concept' }
  | { type: 'skip-concept' }
  | { type: 'name-draft'; value: string }
  | { type: 'avatar'; icon: string }
  | { type: 'taken-avatars'; avatars: string[] }
  | { type: 'submit-name' }
  | { type: 'back' }
  | { type: 'sim-join'; id: string }
  | { type: 'sim-ready'; id: string }
  | { type: 'ready' }
  | { type: 'mark-all' }
  | { type: 'start'; now: number; auto?: boolean }
  | { type: 'tick'; now: number }
  | { type: 'complete'; now: number }
  | { type: 'dismiss-alert'; now: number }
  | { type: 'submit-guess'; missionId: string; who: string; what: string; now: number }
  | { type: 'demo-catch'; playerId: string; now: number }
  | { type: 'judge-guess'; id: string; caught: boolean }
  | { type: 'skip'; now: number }
  | { type: 'impossible'; now: number }
  | { type: 'fast-forward' }
  | { type: 'ask-finish' }
  | { type: 'ask-leave' }
  | { type: 'cancel-confirm' }
  | { type: 'confirm-finish'; now: number }
  | { type: 'start-voting' }
  | { type: 'choose'; choice: VoteChoice }
  | { type: 'next-vote' }
  | { type: 'approve-all' }
  | { type: 'purchase'; tier: 'premium' | 'vip' }
  | { type: 'reset-plan' }
  | { type: 'dismiss-interstitial' }
  | { type: 'reward-skip'; completed: boolean; now: number }
  | { type: 'spice'; level: SpiceLevel }
  | { type: 'game-mode'; mode: GameMode }
  | { type: 'couple-catch'; now: number; missionId?: string }
  | { type: 'couple-verdict'; caught: boolean; now: number }
  | { type: 'couple-finish'; now: number }
  | { type: 'couple-unfinish'; now: number }
  | { type: 'couple-pushed' }
  | { type: 'guess-synced'; localId: string; remoteId: string }
  | { type: 'guess-failed'; localId: string; message: string }
  | { type: 'clear-guess-error' }
  | { type: 'couple-recover'; now: number }
  | { type: 'score-synced' }
  | { type: 'vote-pushed' }
  | { type: 'catch-vote-pushed' }
  | { type: 'play-mode'; mode: PlayMode }
  | { type: 'live-error'; message: 'offline' | 'missing' | 'failed' | null }
  | { type: 'live-start-rejected' }
  | { type: 'live-lost'; kind: 'room' | 'seat' }
  | { type: 'ask-rejoin' }
  | { type: 'live-restored' }
  | { type: 'remote-done'; missionId: string; playerId: string }
  | { type: 'mission-synced' }
  | { type: 'live-bound'; roomId: string; selfId: string; userId: string; spice?: SpiceLevel; concept?: string; gameMode?: GameMode }
  | { type: 'live-resume'; status: RoomStatus; code: string; roomId: string; selfId: string; userId: string; players: Player[]; records: MissionRecord[]; guesses: Guess[]; gameMode: GameMode; spice: SpiceLevel; concept: string; challenge?: CoupleChallenge | null; votingIndex: number; votingPhase: string | null; ballots: Ballot[]; adFree: boolean; lastCompletedMissionId?: string | null; lastCompletedBy?: string | null; lastCompletedSeq?: number | null; revealedSynced?: boolean }
  | { type: 'live-pull'; status: RoomStatus; players: Player[]; records: MissionRecord[]; guesses: Guess[]; host: boolean; gameMode?: GameMode; challenge?: CoupleChallenge | null; verdict?: CoupleChallenge | null; votingIndex?: number; votingPhase?: string | null; ballots?: Ballot[]; adFree?: boolean; lastCompletedMissionId?: string | null; lastCompletedBy?: string | null; lastCompletedSeq?: number | null; revealedSynced?: boolean }
  | { type: 'live-records'; records: MissionRecord[]; published?: boolean }
  | { type: 'live-append'; record: MissionRecord }
  | { type: 'live-adopt'; localId: string; record: MissionRecord }
  | { type: 'live-dry' }
  | { type: 'departed' }
  | {
      type: 'mission-action-ok';
      missionId: string;
      nextMission: MissionRecord | null;
      scores: Array<{ playerId: string; score: number; doneCount: number; skipsUsed: number }>;
    }
  | { type: 'mission-action-fail'; missionId: string }
  | { type: 'server-podium'; podium: ServerPodium }
  | { type: 'retry-mission' }
  | { type: 'resume-saved-room' };

export function loadLang(): Lang {
  const value = readStorage('qovert-lang') ?? readStorage('sidequest-lang');
  if (value === 'en' || value === 'he') return value;
  return 'he';
}

export function initialRoom(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const room = new URLSearchParams(window.location.search).get('room');
    return room && isRoomCode(room) ? room : null;
  } catch {
    return null;
  }
}

export function createState(lang: Lang, room?: string | null): State {
  const trimmed = (room ?? '').trim();
  const validRoom = isRoomCode(trimmed) ? trimmed : null;
  return {
    lang,
    screen: validRoom ? 'join' : 'home',
    role: validRoom ? 'player' : null,
    conceptText: '',
    roomCode: validRoom ?? '',
    salt: validRoom ? roomSalt(validRoom) : 0,
    joinDraft: validRoom ?? '',
    joinError: false,
    nameDraft: '',
    avatarChoice: nextAvatar([]),
    takenAvatars: [],
    players: [],
    pool: [],
    usedIds: [],
    usedFamilies: [],
    records: [],
    queues: {},
    plans: [],
    alerts: [],
    guesses: [],
    confirm: null,
    skipBypass: false,
    skipUnlockedId: null,
    voteIndex: 0,
    pendingChoice: null,
    outOfMissions: false,
    tier: readPlan(),
    spice: 'friends',
    gameMode: 'group',
    coupleChallenge: null,
    coupleBanner: null,
    couplePush: null,
    pendingCatchMissionId: null,
    pendingCoupleVote: null,
    guessError: null,
    settledChallenges: [],
    coupleVerdictSeen: null,
    scoreDirty: false,
    finishAskedAt: null,
    playMode: 'online',
    liveRoomId: null,
    liveSelfId: null,
    liveUserId: null,
    livePublished: true,
    liveError: null,
    liveLost: null,
    rejoinAsk: 0,
    syncNonce: 0,
    dealPulse: 0,
    announcedPlayers: [],
    announcedMissionIds: [],
    lastCompletedSeq: 0,
    depart: false,
    pendingMissionAction: null,
    serverPodium: null,
    retryMissionAsk: 0,
    resumeAsk: 0,
    roomAdFree: false,
    ballots: [],
    votePhase: 'idle',
    votePush: null,
    catchVotePush: null,
    revealedSynced: false,
  };
}

function soloPlayer(role: Role, name: string, avatar: string): Player {
  return {
    id: 'you',
    nameHe: name,
    nameEn: name,
    customName: name,
    isHost: role === 'host',
    isSim: false,
    isYou: true,
    ready: role === 'host',
    joined: true,
    left: false,
    kind: 'adult',
    avatar,
    score: 0,
  };
}

function chosenAvatar(state: State): string {
  return state.takenAvatars.includes(state.avatarChoice) ? nextAvatar(state.takenAvatars) : state.avatarChoice;
}

function fresh(lang: Lang): State {
  return createState(lang, null);
}

export function demoCatch(state: State, playerId: string, now: number, enabled: boolean): State {
  if (!enabled || state.screen !== 'game' || state.confirm) return state;
  const stepped = completeActiveSim(state.records, state.queues, state.plans, playerId, now);
  if (!stepped.missionId) return state;
  return {
    ...state,
    records: stepped.records,
    queues: stepped.queues,
    plans: stepped.plans,
    alerts: [...state.alerts, { source: 'sim', missionId: stepped.missionId }],
  };
}

function openVote(state: State, from: number): State {
  const queue = reviewMissions(state.records);
  for (let index = Math.max(0, from); index < queue.length; index += 1) {
    if (!queue[index].voteResult) return { ...state, screen: 'vote', voteIndex: index, pendingChoice: null };
  }
  return { ...state, screen: 'podium', voteIndex: queue.length, pendingChoice: null };
}

function playingPool(state: State, players: Player[], gameMode: GameMode): State['pool'] {
  if (state.pool.length) return state.pool;
  return buildMatch(players, state.conceptText, 1, state.salt, [], state.spice, {}, gameMode).pool;
}

function seenMap(players: Player[]): Record<string, string[]> {
  const book = readPlayerHistory();
  const map: Record<string, string[]> = {};
  for (const player of players) map[player.id] = book[playerHistoryKey(player)] ?? [];
  return map;
}

function rememberDealt(rows: Array<{ templateId: string }>): void {
  rememberMissions(rows.map((row) => row.templateId));
}

function incomingChallenge(state: State, challenge: State['coupleChallenge']): State['coupleChallenge'] {
  if (!challenge || challenge.status !== 'pending') return null;
  if (state.settledChallenges.includes(challenge.id)) return null;
  return challenge;
}

function preferServerActive(records: State['records']): State['records'] {
  const serverActive = new Set(records.filter((record) => record.status === 'active' && isUuid(record.id)).map((record) => record.playerId));
  return records.filter((record) => !(record.status === 'active' && !isUuid(record.id) && serverActive.has(record.playerId)));
}

function acknowledge(state: State, now: number): State {
  if (!state.alerts.length) return state;
  if (state.liveRoomId) {
    rememberAlertHandled(state.liveRoomId, state.alerts.map((a) => a.missionId), state.lastCompletedSeq);
  }
  const hadUser = state.alerts.some((alert) => alert.source === 'user');
  const cleared: State = { ...state, alerts: [] };
  if (!hadUser) return cleared;
  if (state.playMode === 'online') return { ...cleared, skipBypass: false };
  const dealt = dealEndless(
    'you',
    state.players,
    state.pool,
    state.usedIds,
    state.records,
    state.queues,
    now,
    state.salt,
    readMissionHistory(),
    state.usedFamilies,
    state.spice,
    conceptHonorees(state.conceptText),
    seenMap(state.players)['you'] ?? [],
    state.gameMode === 'couple',
  );
  if (!dealt) return { ...cleared, skipBypass: false, outOfMissions: false };
  rememberDealt([dealt.record]);
  return {
    ...cleared,
    skipBypass: false,
    outOfMissions: false,
    records: [...state.records, dealt.record],
    usedIds: dealt.usedIds,
    usedFamilies: dealt.usedFamilies,
  };
}

function skipsUsed(state: State): number {
  return state.records.filter((record) => record.playerId === 'you' && record.status === 'skipped').length;
}

function performImpossible(state: State, now: number): State {
  if (state.screen !== 'game' || state.confirm || state.coupleChallenge || state.couplePush || state.pendingMissionAction || isCoupleFinishLocked(state)) return state;
  if (state.playMode !== 'online' && state.alerts.length) return state;
  const active = state.records.find((record) => record.playerId === 'you' && record.status === 'active');
  if (!active) return state;
  const records = state.records.map((record) =>
    record.id === active.id ? { ...record, status: 'impossible' as const, resolvedAt: now } : record,
  );
  const withScores = (rows: State['records']) => syncScores(state.players, rows, state.guesses);
  if (state.playMode === 'online') {
    const usedIds = state.usedIds.includes(active.templateId) ? state.usedIds : [...state.usedIds, active.templateId];
    const usedFamilies = state.usedFamilies.includes(active.family) ? state.usedFamilies : [...state.usedFamilies, active.family];
    return {
      ...state,
      records,
      usedIds,
      usedFamilies,
      skipBypass: false,
      skipUnlockedId: null,
      liveError: null,
      pendingMissionAction: isUuid(active.id)
        ? { kind: 'impossible', missionId: active.id, clientActionId: `impossible-${active.id}-${now}`, createdAt: now }
        : null,
    };
  }
  const dealt = dealEndless(
    'you',
    state.players,
    state.pool,
    state.usedIds,
    records,
    state.queues,
    now,
    state.salt,
    readMissionHistory(),
    state.usedFamilies,
    state.spice,
    conceptHonorees(state.conceptText),
    seenMap(state.players)['you'] ?? [],
    state.gameMode === 'couple',
  );
  if (!dealt) return { ...state, records, players: withScores(records), skipBypass: false, skipUnlockedId: null, outOfMissions: false };
  rememberDealt([dealt.record]);
  const nextRecords = [...records, dealt.record];
  return {
    ...state,
    records: nextRecords,
    players: withScores(nextRecords),
    usedIds: dealt.usedIds,
    usedFamilies: dealt.usedFamilies,
    skipBypass: false,
    skipUnlockedId: null,
    outOfMissions: false,
  };
}

function performSkip(state: State, now: number): State {
  if (state.screen !== 'game' || state.confirm || state.coupleChallenge || state.couplePush || state.pendingMissionAction || isCoupleFinishLocked(state)) return state;
  if (state.playMode !== 'online' && state.alerts.length) return state;
  const active = state.records.find((record) => record.playerId === 'you' && record.status === 'active');
  if (!active) return state;
  if (skipWaitMs(skipsUsed(state), active.receivedAt, now, state.skipBypass, state.skipUnlockedId === active.id) > 0) return state;
  const records = state.records.map((record) =>
    record.id === active.id ? { ...record, status: 'skipped' as const, resolvedAt: now, freeSkip: false } : record,
  );
  const withScores = (rows: State['records']) => syncScores(state.players, rows, state.guesses);
  if (state.playMode === 'online') {
    const usedIds = state.usedIds.includes(active.templateId) ? state.usedIds : [...state.usedIds, active.templateId];
    const usedFamilies = state.usedFamilies.includes(active.family) ? state.usedFamilies : [...state.usedFamilies, active.family];
    return {
      ...state,
      records,
      usedIds,
      usedFamilies,
      skipBypass: false,
      skipUnlockedId: null,
      liveError: null,
      pendingMissionAction: isUuid(active.id)
        ? { kind: 'skip', missionId: active.id, clientActionId: `skip-${active.id}-${now}`, createdAt: now }
        : null,
    };
  }
  const dealt = dealEndless(
    'you',
    state.players,
    state.pool,
    state.usedIds,
    records,
    state.queues,
    now,
    state.salt,
    readMissionHistory(),
    state.usedFamilies,
    state.spice,
    conceptHonorees(state.conceptText),
    seenMap(state.players)['you'] ?? [],
    state.gameMode === 'couple',
  );
  if (!dealt) return { ...state, records, players: withScores(records), skipBypass: false, skipUnlockedId: null, outOfMissions: false };
  rememberDealt([dealt.record]);
  const nextRecords = [...records, dealt.record];
  return {
    ...state,
    records: nextRecords,
    players: withScores(nextRecords),
    usedIds: dealt.usedIds,
    usedFamilies: dealt.usedFamilies,
    skipBypass: false,
    skipUnlockedId: null,
    outOfMissions: false,
  };
}

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'lang':
      return { ...state, lang: action.lang };
    case 'home':
      return { ...fresh(state.lang), playMode: state.playMode };
    case 'open-join':
      return { ...state, screen: 'join', joinError: false, role: 'player' };
    case 'join-draft':
      return { ...state, joinDraft: action.value.replace(/\D/g, '').slice(0, 8), joinError: false };
    case 'submit-join': {
      const code = state.joinDraft.trim();
      if (!isRoomCode(code)) return { ...state, joinError: true };
      return {
        ...state,
        roomCode: code,
        salt: roomSalt(code),
        role: 'player',
        screen: 'name',
        nameDraft: '',
        players: [],
        records: [],
        liveRoomId: null,
        liveSelfId: null,
        liveError: null,
      };
    }
    case 'scan-join': {
      const code = action.code.replace(/\D/g, '').slice(0, 8);
      if (!isRoomCode(code)) return { ...state, screen: 'join', role: 'player', joinError: true, players: [] };
      return {
        ...state,
        joinDraft: code,
        roomCode: code,
        salt: roomSalt(code),
        role: 'player',
        screen: 'name',
        joinError: false,
        nameDraft: '',
        players: [],
        records: [],
        liveRoomId: null,
        liveSelfId: null,
        liveError: null,
      };
    }
    case 'create': {
      const code = makeRoomCode();
      return {
        ...state,
        role: 'host',
        screen: 'concept',
        conceptText: '',
        roomCode: code,
        salt: roomSalt(code),
        players: [],
        records: [],
        liveRoomId: null,
        liveSelfId: null,
        liveUserId: null,
        liveError: null,
        livePublished: true,
      };
    }
    case 'concept-text':
      return { ...state, conceptText: action.value.slice(0, CONCEPT_MAX) };
    case 'confirm-concept': {
      const concept = state.conceptText.trim();
      if (!concept) return state;
      return { ...state, conceptText: concept, screen: 'name' };
    }
    case 'skip-concept':
      return { ...state, conceptText: '', screen: 'name' };
    case 'name-draft':
      return { ...state, nameDraft: action.value.slice(0, 24) };
    case 'avatar':
      if (state.takenAvatars.includes(action.icon)) return state;
      return { ...state, avatarChoice: action.icon };
    case 'taken-avatars':
      return { ...state, takenAvatars: action.avatars, avatarChoice: action.avatars.includes(state.avatarChoice) ? nextAvatar(action.avatars) : state.avatarChoice };
    case 'submit-name': {
      const name = state.nameDraft.trim();
      if (!name || !state.role) return state;
      const avatar = chosenAvatar(state);
      return { ...state, screen: 'lobby', players: [soloPlayer(state.role, name, avatar)], avatarChoice: avatar, liveError: null };
    }
    case 'back':
      if (state.screen === 'join' || state.screen === 'concept' || (state.screen === 'name' && state.role !== 'host')) {
        return fresh(state.lang);
      }
      if (state.screen === 'name') return { ...state, screen: 'concept' };
      if (state.screen === 'lobby') {
        return { ...state, screen: 'name', players: [], depart: Boolean(state.liveRoomId) };
      }
      if (state.screen === 'game') {
        return { ...state, confirm: 'back-lobby', alerts: [] };
      }
      if (state.screen === 'interstitial') return { ...state, screen: 'summary' };
      if (state.screen === 'vote') return { ...state, confirm: 'back-summary' };
      if (state.screen === 'summary') return { ...state, confirm: 'back-home' };
      if (state.screen === 'left' || state.screen === 'podium') return fresh(state.lang);
      return state;
    case 'sim-join':
      return {
        ...state,
        players: state.players.map((player) => (player.id === action.id ? { ...player, joined: true } : player)),
      };
    case 'sim-ready':
      return {
        ...state,
        players: state.players.map((player) =>
          player.id === action.id ? { ...player, joined: true, ready: true } : player,
        ),
      };
    case 'ready':
      return { ...state, players: state.players.map((player) => (player.isYou ? { ...player, ready: true } : player)) };
    case 'mark-all':
      return { ...state, players: state.players.map((player) => ({ ...player, joined: true, ready: true })) };
    case 'start': {
      if (state.screen !== 'lobby' || !canStart(state.players, state.gameMode)) return state;
      if (!action.auto && state.role !== 'host') return state;
      const setup = buildMatch(state.players, state.conceptText, action.now, state.salt, readMissionHistory(), state.spice, seenMap(state.players), state.gameMode);
      rememberDealt([
        ...setup.records,
        ...Object.values(setup.queues).flat(),
      ]);
      return {
        ...state,
        screen: 'game',
        pool: setup.pool,
        usedIds: setup.usedIds,
        usedFamilies: setup.usedFamilies,
        records: setup.records,
        queues: setup.queues,
        plans: setup.plans,
        skipBypass: false,
        skipUnlockedId: null,
        outOfMissions: false,
        alerts: [],
        guesses: [],
        confirm: null,
        livePublished: state.playMode !== 'online',
      };
    }
    case 'tick': {
      if (state.screen !== 'game') return state;
      if (state.gameMode === 'couple') return coupleTick(state, action.now);
      const stepped = stepSims(state.records, state.queues, state.plans, action.now, action.now);
      if (!stepped.changed) return state;
      const alerts = stepped.alerts.length
        ? [...state.alerts, ...stepped.alerts.map((missionId) => ({ source: 'sim' as const, missionId }))]
        : state.alerts;
      return { ...state, records: stepped.records, queues: stepped.queues, plans: stepped.plans, alerts };
    }
    case 'complete': {
      if (state.gameMode === 'couple') return coupleComplete(state, action.now);
      if (state.screen !== 'game' || state.confirm || state.pendingMissionAction) return state;
      if (state.playMode !== 'online' && state.alerts.length) return state;
      const index = state.records.findIndex((record) => record.playerId === 'you' && record.status === 'active');
      if (index < 0) return state;
      const active = state.records[index];
      const records = state.records.map((record, i) =>
        i === index ? { ...record, status: 'completed' as const, resolvedAt: action.now } : record,
      );
      const players = state.players.map((player) =>
        player.isYou ? { ...player, doneCount: (player.doneCount ?? 0) + 1 } : player,
      );
      const usedIds = state.usedIds.includes(active.templateId) ? state.usedIds : [...state.usedIds, active.templateId];
      const usedFamilies = state.usedFamilies.includes(active.family) ? state.usedFamilies : [...state.usedFamilies, active.family];
      return {
        ...state,
        records,
        players,
        usedIds,
        usedFamilies,
        alerts: [...state.alerts, { source: 'user', missionId: active.id }],
        scoreDirty: state.playMode === 'online' && !isUuid(active.id) ? true : state.scoreDirty,
        skipUnlockedId: null,
        liveError: null,
        pendingMissionAction:
          state.playMode === 'online' && isUuid(active.id)
            ? { kind: 'complete', missionId: active.id, clientActionId: `complete-${active.id}-${action.now}`, createdAt: action.now }
            : null,
      };
    }
    case 'dismiss-alert':
      return acknowledge(state, action.now);
    case 'submit-guess': {
      if (state.screen !== 'game') return state;
      const who = action.who.trim().slice(0, 40);
      const what = action.what.trim().slice(0, 500);
      const mission = state.records.find((record) => record.id === action.missionId && record.status === 'completed');
      const onlineAlertMission = state.playMode === 'online' && (isUuid(action.missionId) || action.missionId.startsWith('done-'));
      if (!who || !what || (!mission && !onlineAlertMission && !action.missionId.startsWith('done-'))) return state;
      const missionId = mission?.id ?? action.missionId;
      const next = acknowledge(state, action.now);
      const localId = `guess-${action.now}-${next.guesses.length + 1}-${missionId}`;
      return {
        ...next,
        guessError: null,
        guesses: [
          ...next.guesses,
          { id: localId, missionId, guesserId: 'you', who, what, caught: null },
        ],
      };
    }
    case 'guess-synced': {
      const alreadyHasRemote = state.guesses.some((g) => g.id === action.remoteId);
      const guesses = alreadyHasRemote
        ? state.guesses.filter((g) => g.id !== action.localId)
        : state.guesses.map((g) => (g.id === action.localId ? { ...g, id: action.remoteId } : g));
      return { ...state, guesses, guessError: null };
    }
    case 'guess-failed': {
      return {
        ...state,
        guesses: state.guesses.filter((g) => g.id !== action.localId),
        guessError: action.message,
      };
    }
    case 'clear-guess-error':
      return { ...state, guessError: null };
    case 'demo-catch':
      return demoCatch(state, action.playerId, action.now, PROTOTYPE_MODE);
    case 'judge-guess': {
      if (state.screen !== 'vote') return state;
      const target = state.guesses.find((guess) => guess.id === action.id);
      if (!target) return state;
      const mission = state.records.find((record) => record.id === target.missionId);
      const onlineGroup = state.playMode === 'online' && state.gameMode !== 'couple';
      if (onlineGroup) {
        // Mission owner cannot vote on their own mission, and settled guesses cannot be revoted.
        if (mission?.playerId === 'you' || target.caught !== null) return state;
        const voteValue: 'caught' | 'clear' = action.caught ? 'caught' : 'clear';
        const guesses = state.guesses.map((guess) =>
          guess.id === action.id
            ? { ...guess, votes: { ...(guess.votes ?? {}), you: voteValue } }
            : guess,
        );
        return { ...state, guesses, catchVotePush: { voteId: action.id, caught: action.caught } };
      }
      if (mission?.voteResult === 'caught') return state;
      const guesses = state.guesses.map((guess) => (guess.id === action.id ? { ...guess, caught: action.caught } : guess));
      if (!action.caught) return { ...state, guesses };
      const records = state.records.map((record) =>
        record.id === target.missionId ? { ...record, voteResult: 'caught' as const } : record,
      );
      return { ...state, guesses, records, pendingChoice: null };
    }
    case 'skip':
      return performSkip(state, action.now);
    case 'impossible':
      return performImpossible(state, action.now);
    case 'reward-skip': {
      if (!action.completed || state.screen !== 'game') return state;
      const active = state.records.find((record) => record.playerId === 'you' && record.status === 'active');
      if (!active) return state;
      return { ...state, skipUnlockedId: active.id };
    }
    case 'purchase': {
      writePlan(action.tier);
      return { ...state, tier: action.tier };
    }
    case 'reset-plan': {
      if (!PROTOTYPE_MODE) return state;
      writePlan('free');
      clearOffer();
      return { ...state, tier: 'free' };
    }
    case 'dismiss-interstitial':
      if (state.screen !== 'interstitial') return state;
      return { ...state, screen: 'summary' };
    case 'spice':
      if (state.screen !== 'concept' && state.screen !== 'lobby') return state;
      return { ...state, spice: action.level };
    case 'game-mode':
      if (state.screen !== 'concept' && state.screen !== 'lobby') return state;
      if (state.role !== 'host') return state;
      return { ...state, gameMode: action.mode };
    case 'couple-catch':
      return openCatch(state, 'you', action.now, action.missionId);
    case 'couple-verdict': {
      if (!state.coupleChallenge || state.couplePush) return state;
      const actor = state.players.find((player) => player.isYou);
      const actorId = state.playMode === 'online' ? actor?.id ?? '' : 'you';
      if (!actorId || (state.playMode === 'online' && actor?.id !== state.coupleChallenge.targetId)) return state;
      const voteId = state.coupleChallenge.id;
      const resolved = resolveCouple(state, action.caught, action.now, actorId);
      if (resolved === state) return state;
      const settled = state.settledChallenges.includes(voteId) ? state.settledChallenges : [...state.settledChallenges, voteId];
      return {
        ...resolved,
        couplePush: state.playMode === 'online' ? (action.caught ? 'verdict-caught' : 'verdict-escaped') : null,
        pendingCoupleVote: state.playMode === 'online' ? voteId : null,
        settledChallenges: settled,
        outOfMissions: false,
        liveError: null,
      };
    }
    case 'couple-finish':
      return coupleFinish(state, action.now);
    case 'couple-unfinish':
      return coupleUnfinish(state, action.now);
    case 'couple-pushed':
      return { ...state, couplePush: null, pendingCatchMissionId: null, pendingCoupleVote: null };
    case 'couple-recover': {
      if (state.records.some((record) => record.playerId === 'you' && record.status === 'active')) {
        return { ...state, liveError: 'failed', outOfMissions: false };
      }
      const dealt = dealEndless(
        'you',
        state.players,
        state.pool,
        state.usedIds,
        state.records,
        state.queues,
        action.now,
        state.salt,
        readMissionHistory(),
        state.usedFamilies,
        state.spice,
        conceptHonorees(state.conceptText),
        seenMap(state.players)['you'] ?? [],
        state.gameMode === 'couple',
      );
      if (!dealt) return { ...state, liveError: 'failed', outOfMissions: false };
      rememberDealt([dealt.record]);
      return {
        ...state,
        records: [...state.records, dealt.record],
        usedIds: dealt.usedIds,
        usedFamilies: dealt.usedFamilies,
        liveError: 'failed',
        outOfMissions: false,
      };
    }
    case 'score-synced':
      return { ...state, scoreDirty: false };
    case 'vote-pushed':
      return { ...state, votePush: null };
    case 'catch-vote-pushed':
      return { ...state, catchVotePush: null };
    case 'play-mode':
      return { ...state, playMode: 'online', liveError: null };
    case 'live-error':
      return { ...state, liveError: action.message };
    case 'live-bound':
      return {
        ...state,
        liveRoomId: action.roomId,
        liveSelfId: action.selfId,
        liveUserId: action.userId,
        liveError: null,
        spice: action.spice ?? state.spice,
        conceptText: action.concept ?? state.conceptText,
        gameMode: action.gameMode ?? state.gameMode,
        liveLost: null,
      };
    case 'live-resume': {
      if (state.screen !== 'home' || state.liveRoomId) return state;
      const you = action.players.find((player) => player.isYou);
      const phase = votePhaseFrom(action.votingPhase);
      let screen: Screen = 'lobby';
      if (phase === 'podium' || action.status === 'finished') screen = 'podium';
      else if (phase === 'voting') screen = 'vote';
      else if (phase === 'summary' || action.status === 'summary') screen = 'summary';
      else if (action.status === 'playing') screen = 'game';
      const resumed = { ...state, conceptText: action.concept, spice: action.spice, salt: roomSalt(action.code) };
      const ledger = readAlertLedger(action.roomId);
      const incomingSeq = action.lastCompletedSeq ?? 0;
      const recoveredAlerts: CompletionAlert[] = [];
      const announcedIds = Array.from(new Set([...state.announcedMissionIds, ...ledger.handledIds]));
      if (
        screen === 'game' &&
        incomingSeq > ledger.lastSeenSeq &&
        action.lastCompletedMissionId &&
        action.lastCompletedBy &&
        action.lastCompletedBy !== action.selfId &&
        !announcedIds.includes(action.lastCompletedMissionId)
      ) {
        recoveredAlerts.push({ source: 'remote', missionId: action.lastCompletedMissionId });
        announcedIds.push(action.lastCompletedMissionId);
        rememberAlertHandled(action.roomId, [action.lastCompletedMissionId], incomingSeq);
      } else if (screen === 'game' && incomingSeq > ledger.lastSeenSeq) {
        rememberAlertHandled(action.roomId, [], incomingSeq);
      }
      return {
        ...state,
        screen,
        role: you?.isHost ? 'host' : 'player',
        conceptText: action.concept,
        roomCode: action.code,
        salt: roomSalt(action.code),
        nameDraft: you?.customName ?? state.nameDraft,
        players: action.players,
        records: action.records,
        guesses: action.guesses,
        gameMode: action.gameMode,
        spice: action.spice,
        liveRoomId: action.roomId,
        liveSelfId: action.selfId,
        liveUserId: action.userId,
        liveError: null,
        alerts: screen === 'game' ? recoveredAlerts : [],
        coupleChallenge: screen === 'game' ? (action.challenge ?? null) : null,
        coupleBanner: null,
        couplePush: null,
        pendingCatchMissionId: null,
        guessError: null,
        votePhase: phase,
        voteIndex: action.votingIndex,
        ballots: action.ballots,
        roomAdFree: action.adFree,
        liveLost: null,
        livePublished: true,
        pendingMissionAction: null,
        serverPodium: null,
        lastCompletedSeq: Math.max(incomingSeq, ledger.lastSeenSeq),
        announcedMissionIds: announcedIds,
        pool: screen === 'game' ? playingPool(resumed, action.players, action.gameMode) : state.pool,
      };
    }
    case 'live-pull': {
      if (state.playMode !== 'online') return state;
      const players = (action.players.length ? action.players : state.players).map((player) => {
        const local = state.players.find((item) => item.id === player.id);
        const finishReady = local?.isYou && state.scoreDirty ? Boolean(local.finishReady) : Boolean(player.finishReady);
        const ready = Boolean(player.ready) || Boolean(local?.isYou && local.ready);
        const verdictInFlight = state.couplePush === 'verdict-caught' || state.couplePush === 'verdict-escaped';
        const score = verdictInFlight && local ? local.score : (player.score ?? local?.score ?? 0);
        const doneCount = player.doneCount ?? (local?.isYou ? (local.doneCount ?? 0) : 0);
        return { ...player, ready, finishReady, score, doneCount };
      });
      const couple = (action.gameMode ?? state.gameMode) === 'couple';
      const phase = votePhaseFrom(action.votingPhase ?? (couple ? 'idle' : state.votePhase));
      const index = action.votingIndex ?? state.voteIndex;
      const ballots = action.ballots ?? state.ballots;
      const roomAdFree = action.adFree ?? state.roomAdFree;
      const incoming = preferServerActive(mergeRecords(state.records, action.records));
      const records = couple ? incoming : applySettledVotes(incoming, ballots, phase === 'podium' ? Number.POSITIVE_INFINITY : index);
      let screen = state.screen;
      const you = players.find((player) => player.isYou);
      const role = you ? (you.isHost ? 'host' : 'player') : state.role;
      const priorCompleted = new Set(state.records.filter((record) => record.status === 'completed').map((record) => record.id));
      const freshCompletions = records
        .filter((record) => record.playerId !== 'you' && record.status === 'completed' && !priorCompleted.has(record.id))
        .map((record) => ({ source: 'remote' as const, missionId: record.id }));
      let alerts = remoteCompletionAlerts(state.players, players, false, state.screen, state.alerts);
      const ledger = readAlertLedger(state.liveRoomId);
      const announcedSet = new Set([...state.announcedMissionIds, ...ledger.handledIds]);
      const nextAnnouncedMissionIds = Array.from(announcedSet);
      const noteAnnounced = (id: string) => {
        if (!announcedSet.has(id)) {
          announcedSet.add(id);
          nextAnnouncedMissionIds.push(id);
        }
      };
      const incomingSeq = action.lastCompletedSeq ?? state.lastCompletedSeq;
      const baselineSeq = Math.max(state.lastCompletedSeq, ledger.lastSeenSeq);
      const nextCompletedSeq = Math.max(baselineSeq, incomingSeq);
      const newHandledIds: string[] = [];
      if (
        state.screen === 'game' &&
        incomingSeq > baselineSeq &&
        action.lastCompletedMissionId &&
        action.lastCompletedBy &&
        action.lastCompletedBy !== state.liveSelfId
      ) {
        const kept = new Set(state.alerts.map((alert) => alert.missionId));
        alerts = alerts.filter((alert) => kept.has(alert.missionId) || !alert.missionId.startsWith(`done-${action.lastCompletedBy}-`));
        if (!announcedSet.has(action.lastCompletedMissionId) && !alerts.some((item) => item.missionId === action.lastCompletedMissionId)) {
          alerts = [...alerts, { source: 'remote' as const, missionId: action.lastCompletedMissionId }];
        }
        noteAnnounced(action.lastCompletedMissionId);
        newHandledIds.push(action.lastCompletedMissionId);
      } else if (state.screen === 'game' && incomingSeq > baselineSeq) {
        rememberAlertHandled(state.liveRoomId, [], nextCompletedSeq);
      }
      if (newHandledIds.length) {
        rememberAlertHandled(state.liveRoomId, newHandledIds, nextCompletedSeq);
      }
      if (freshCompletions.length && state.screen === 'game') {
        const kept = new Set(state.alerts.map((alert) => alert.missionId));
        alerts = alerts.filter((alert) => kept.has(alert.missionId) || !alert.missionId.startsWith('done-'));
        for (const alert of freshCompletions) {
          if (!announcedSet.has(alert.missionId) && !alerts.some((item) => item.missionId === alert.missionId)) {
            alerts.push(alert);
          }
          noteAnnounced(alert.missionId);
        }
      }
      if (state.announcedPlayers.length) {
        alerts = alerts.filter((alert) => !state.announcedPlayers.some((id) => alert.missionId.startsWith(`done-${id}-`)));
      }
      const seated = players.filter((player) => player.joined && !player.left);
      const bothDone = couple && seated.length === 2 && seated.every((player) => player.finishReady);
      const pendingImpossible = records.some((record) => record.status === 'impossible' && !record.voteResult);
      if (couple && screen !== 'home' && screen !== 'left') {
        if (action.status === 'finished') screen = 'podium';
        else if (phase === 'voting' || (bothDone && pendingImpossible)) screen = 'vote';
        else if (bothDone && (screen === 'game' || screen === 'lobby' || screen === 'vote')) screen = 'podium';
        else if (action.status === 'playing' && screen === 'lobby') screen = 'game';
      }
      if (!couple && screen !== 'home' && screen !== 'left') {
        if (phase === 'voting') screen = 'vote';
        else if (phase === 'podium' || action.status === 'finished') screen = 'podium';
        else if ((phase === 'summary' || action.status === 'summary') && (screen === 'game' || screen === 'lobby')) {
          screen = 'summary';
        } else if (action.status === 'playing' && screen === 'lobby') screen = 'game';
      }
      if (action.status === 'finished' && screen !== 'home' && screen !== 'left') screen = 'podium';
      if (state.votePush?.kind === 'approve-all' && phase !== 'podium' && action.status !== 'finished') screen = 'podium';
      let coupleBanner = state.coupleBanner;
      let coupleVerdictSeen = state.coupleVerdictSeen;
      if (action.verdict && action.verdict.id !== state.coupleVerdictSeen && action.verdict.status !== 'pending') {
        coupleVerdictSeen = action.verdict.id;
        coupleBanner = {
          kind: action.verdict.status === 'caught' ? 'caught' : 'escaped',
          delta: action.verdict.status === 'caught' ? 1 : -1,
          until: Date.now() + 2800,
        };
      }
      return {
        ...state,
        players: action.players.length
          ? [
              ...players,
              ...state.players
                .filter((player) => !player.isSim && !players.some((item) => item.id === player.id))
                .map((player) => ({ ...player, joined: false, left: true, isHost: false })),
            ]
          : players,
        records,
        guesses: mergeGuesses(state.guesses, action.guesses),
        screen,
        liveError: null,
        gameMode: action.gameMode ?? state.gameMode,
        coupleChallenge: screen === 'game' ? incomingChallenge(state, action.challenge ?? null) : null,
        coupleBanner: screen === 'game' ? coupleBanner : null,
        couplePush: screen === 'game' ? state.couplePush : null,
        pendingCatchMissionId: screen === 'game' ? state.pendingCatchMissionId : null,
        pendingMissionAction: screen === 'game' ? state.pendingMissionAction : null,
        confirm: screen === 'game' || state.confirm === 'leave' || state.confirm === 'back-home' ? state.confirm : null,
        coupleVerdictSeen,
        alerts: screen === 'game' ? alerts : [],
        role,
        ballots,
        votePhase: couple ? state.votePhase : phase,
        voteIndex: !couple && phase === 'voting' ? index : state.voteIndex,
        revealedSynced:
          action.status === 'summary' || action.status === 'finished' || phase === 'voting' || phase === 'podium'
            ? (action.revealedSynced ?? true)
            : false,
        roomAdFree,
        liveLost: null,
        livePublished: action.status === 'playing' ? true : state.livePublished,
        lastCompletedSeq: nextCompletedSeq,
        announcedMissionIds: nextAnnouncedMissionIds,
        pool: screen === 'game'
          ? playingPool(state, action.players.length ? players : state.players, action.gameMode ?? state.gameMode)
          : state.pool,
      };
    }
    case 'live-start-rejected':
      if (state.screen !== 'game' || state.livePublished) return state;
      return {
        ...state,
        screen: 'lobby',
        records: [],
        livePublished: false,
        liveError: 'failed',
      };
    case 'live-lost':
      if (state.liveLost === action.kind) return state;
      return { ...state, liveLost: action.kind };
    case 'ask-rejoin':
      return { ...state, rejoinAsk: state.rejoinAsk + 1 };
    case 'live-restored':
      return { ...state, liveLost: null, syncNonce: state.syncNonce + 1 };
    case 'remote-done': {
      if (state.screen !== 'game' || !action.missionId) return state;
      if (action.playerId === state.liveSelfId || action.playerId === 'you') return state;
      if (state.liveRoomId) {
        const ledger = readAlertLedger(state.liveRoomId);
        if (ledger.handledIds.includes(action.missionId)) return state;
        rememberAlertHandled(state.liveRoomId, [action.missionId], state.lastCompletedSeq);
      }
      const announcedPlayers = action.playerId && !state.announcedPlayers.includes(action.playerId)
        ? [...state.announcedPlayers, action.playerId]
        : state.announcedPlayers;
      if (state.announcedMissionIds.includes(action.missionId) || state.alerts.some((alert) => alert.missionId === action.missionId)) {
        return announcedPlayers === state.announcedPlayers ? state : { ...state, announcedPlayers };
      }
      return {
        ...state,
        announcedPlayers,
        announcedMissionIds: [...state.announcedMissionIds, action.missionId],
        alerts: [...state.alerts, { source: 'remote', missionId: action.missionId }],
      };
    }
    case 'mission-synced':
      return { ...state, dealPulse: state.dealPulse + 1 };
    case 'live-records':
      rememberDealt(action.records);
      return { ...state, records: action.records, livePublished: action.published ?? state.livePublished, outOfMissions: false };
    case 'live-adopt': {
      rememberDealt([action.record]);
      const records = state.records.some((record) => record.id === action.localId)
        ? state.records.map((record) => (record.id === action.localId ? { ...action.record, freeSkip: record.freeSkip } : record))
        : state.records.some((record) => record.templateId === action.record.templateId && record.playerId === action.record.playerId)
          ? state.records
          : [...state.records, action.record];
      return {
        ...state,
        records,
        usedIds: state.usedIds.includes(action.record.templateId) ? state.usedIds : [...state.usedIds, action.record.templateId],
        outOfMissions: false,
      };
    }
    case 'live-append':
      if (state.records.some((record) => record.templateId === action.record.templateId && record.playerId === action.record.playerId)) return state;
      rememberDealt([action.record]);
      return {
        ...state,
        records: [...state.records, action.record],
        usedIds: [...state.usedIds, action.record.templateId],
        usedFamilies: [...state.usedFamilies, action.record.family],
        outOfMissions: false,
      };
    case 'live-dry':
      if (state.outOfMissions) return state;
      return { ...state, outOfMissions: true };
    case 'departed':
      return { ...state, depart: false, liveRoomId: null, liveSelfId: null, liveUserId: null, serverPodium: null, pendingMissionAction: null };
    case 'mission-action-ok': {
      const scoreMap = new Map(action.scores.map((s) => [s.playerId, s]));
      const players = state.players.map((p) => {
        const s = scoreMap.get(p.id);
        return s ? { ...p, score: s.score, doneCount: s.doneCount, skipsUsed: s.skipsUsed } : p;
      });
      let records = state.records;
      let usedIds = state.usedIds;
      let usedFamilies = state.usedFamilies;
      if (action.nextMission) {
        rememberDealt([action.nextMission]);
        const exists = records.some((r) => r.id === action.nextMission!.id || (r.playerId === action.nextMission!.playerId && r.templateId === action.nextMission!.templateId));
        if (!exists) records = [...records, action.nextMission];
        if (!usedIds.includes(action.nextMission.templateId)) usedIds = [...usedIds, action.nextMission.templateId];
        if (!usedFamilies.includes(action.nextMission.family)) usedFamilies = [...usedFamilies, action.nextMission.family];
      }
      return {
        ...state,
        players,
        records,
        usedIds,
        usedFamilies,
        pendingMissionAction: null,
        liveError: null,
        outOfMissions: false,
        dealPulse: action.nextMission ? state.dealPulse : state.dealPulse + 1,
      };
    }
    case 'mission-action-fail': {
      const records = state.records.map((r) =>
        r.id === action.missionId ? { ...r, status: 'active' as const, resolvedAt: undefined } : r,
      );
      return {
        ...state,
        records,
        pendingMissionAction: null,
        liveError: 'failed',
      };
    }
    case 'server-podium':
      return { ...state, serverPodium: action.podium };
    case 'retry-mission':
      return { ...state, retryMissionAsk: state.retryMissionAsk + 1, dealPulse: state.dealPulse + 1, liveError: null };
    case 'resume-saved-room':
      return { ...state, resumeAsk: state.resumeAsk + 1 };
    case 'fast-forward':
      return withSkipBypass(state, PROTOTYPE_MODE);
    case 'ask-finish':
      if (state.screen !== 'game' || state.confirm || state.gameMode === 'couple') return state;
      return { ...state, alerts: [], confirm: state.role === 'host' ? 'close' : 'ready' };
    case 'ask-leave':
      if (state.screen === 'home' || state.screen === 'left') return state;
      return { ...state, confirm: 'leave' };
    case 'cancel-confirm':
      return { ...state, confirm: null };
    case 'confirm-finish': {
      if (state.confirm === 'back-home') return fresh(state.lang);
      if (state.confirm === 'back-summary') {
        return { ...state, confirm: null, screen: 'summary', voteIndex: 0, pendingChoice: null };
      }
      if (state.confirm === 'back-lobby') {
        return {
          ...state,
          confirm: null,
          alerts: [],
          guesses: [],
          screen: 'lobby',
          pool: [],
          usedIds: [],
          usedFamilies: [],
          records: [],
          queues: {},
          plans: [],
          skipBypass: false,
          outOfMissions: false,
          voteIndex: 0,
          pendingChoice: null,
        };
      }
      if (state.confirm === 'ready') {
        return {
          ...state,
          confirm: null,
          scoreDirty: state.playMode === 'online' ? true : state.scoreDirty,
          players: state.players.map((player) => (player.isYou ? { ...player, finishReady: true } : player)),
        };
      }
      if (state.confirm === 'leave') {
        return {
          ...state,
          confirm: null,
          screen: 'left',
          depart: Boolean(state.liveRoomId),
          players: state.players.map((player) => (player.isYou ? { ...player, left: true } : player)),
        };
      }
      if (state.confirm === 'close') {
        const flushed = stepSims(state.records, state.queues, state.plans, Number.POSITIVE_INFINITY, action.now);
        return {
          ...state,
          confirm: null,
          alerts: [],
          screen: 'summary',
          records: flushed.records,
          queues: {},
          plans: [],
          voteIndex: 0,
          pendingChoice: null,
          revealedSynced: state.role === 'host' ? true : state.revealedSynced,
          votePush: state.playMode === 'online' && state.gameMode !== 'couple' ? { kind: 'phase', phase: 'summary' } : null,
        };
      }
      return state;
    }
    case 'start-voting': {
      if (state.playMode === 'online' && state.gameMode !== 'couple') {
        if (state.role !== 'host' || state.screen !== 'summary') return state;
        const phase = votingItems(state.records).length ? 'voting' : 'podium';
        return { ...state, votePush: { kind: 'phase', phase } };
      }
      if (state.screen !== 'summary') return state;
      if (!reviewMissions(state.records).length) return { ...state, screen: 'podium' };
      return openVote({ ...state, pendingChoice: null }, 0);
    }
    case 'choose': {
      if (state.playMode === 'online' && state.gameMode !== 'couple') {
        if (state.screen !== 'vote' || !state.revealedSynced) return state;
        const you = state.players.find((player) => player.isYou);
        if (!you) return state;
        const current = votingItems(state.records)[state.voteIndex];
        if (!current || isCaught(current, state.guesses)) return state;
        if (current.playerId === you.id) return state;
        if (state.guesses.some((guess) => guess.missionId === current.id && guess.caught === null)) return state;
        const choice: 'approved' | 'rejected' = action.choice === 'approve' ? 'approved' : 'rejected';
        const ballots = [
          ...state.ballots.filter((ballot) => !(ballot.voterId === you.id && ballot.itemIndex === state.voteIndex)),
          { voterId: you.id, itemIndex: state.voteIndex, choice },
        ];
        return { ...state, ballots, votePush: { kind: 'ballot', index: state.voteIndex, choice } };
      }
      if (state.screen !== 'vote' || state.pendingChoice) return state;
      const current = reviewMissions(state.records)[state.voteIndex];
      if (!current || isCaught(current, state.guesses)) return state;
      if (current.status === 'impossible' && current.playerId === 'you') return state;
      if (state.guesses.some((guess) => guess.missionId === current.id && guess.caught === null)) return state;
      return { ...state, pendingChoice: action.choice };
    }
    case 'next-vote': {
      if (state.playMode === 'online' && state.gameMode !== 'couple') {
        if (state.role !== 'host' || state.screen !== 'vote') return state;
        const current = votingItems(state.records)[state.voteIndex];
        const voters = votersForItem(state.players, current);
        const pendingCatch = Boolean(current && state.guesses.some((guess) => guess.missionId === current.id && guess.caught === null));
        const ready = (current && isCaught(current, state.guesses))
          ? true
          : pendingCatch
            ? false
            : voters.length === 0
              ? true
              : everyoneVoted(voters, state.ballots, state.voteIndex);
        if (!ready) return state;
        return { ...state, votePush: { kind: 'advance' } };
      }
      const queue = reviewMissions(state.records);
      if (state.voteIndex >= queue.length) return { ...state, screen: 'podium', pendingChoice: null };
      const current = queue[state.voteIndex];
      if (current?.status === 'impossible') {
        const youOwn = current.playerId === 'you';
        if (youOwn && state.playMode === 'online') return state;
        if (!youOwn && !state.pendingChoice) return state;
        const simIds = state.players
          .filter((player) => player.isSim && player.joined && !player.left && player.id !== current.playerId)
          .map((player) => player.id);
        const votes = [
          ...(youOwn || !state.pendingChoice ? [] : [state.pendingChoice]),
          ...simIds.map((id) => simVote(current.id, id)),
        ];
        const result = votes.every((vote) => vote === 'approve') ? 'voided' as const : 'rejected' as const;
        const records = state.records.map((record) => (record.id === current.id ? { ...record, voteResult: result } : record));
        const votePush = state.playMode === 'online' && state.gameMode === 'couple' && isUuid(current.id)
          ? { kind: 'impossible' as const, missionId: current.id, result }
          : state.votePush;
        return openVote({ ...state, records, votePush }, state.voteIndex + 1);
      }
      if (!state.pendingChoice) {
        if (current && isCaught(current, state.guesses)) return openVote(state, state.voteIndex + 1);
        return state;
      }
      if (!current) return { ...state, screen: 'podium', pendingChoice: null };
      if (isCaught(current, state.guesses)) return openVote(state, state.voteIndex + 1);
      const simIds = state.players.filter((player) => player.isSim && player.joined && !player.left).map((player) => player.id);
      const result = tally(state.pendingChoice, simIds, current.id).result;
      const records = state.records.map((record) => (record.id === current.id ? { ...record, voteResult: result } : record));
      return openVote({ ...state, records }, state.voteIndex + 1);
    }
    case 'approve-all': {
      if (state.screen !== 'vote') return state;
      if (state.playMode === 'online' && (state.role !== 'host' || state.gameMode === 'couple')) return state;
      const guesses = state.guesses.map((guess) => (guess.caught === null ? { ...guess, caught: true } : guess));
      const caughtIds = new Set(guesses.filter((guess) => guess.caught === true).map((guess) => guess.missionId));
      const records = state.records.map((record) => {
        if (record.status === 'impossible' && !record.voteResult) return { ...record, voteResult: 'voided' as const };
        if (caughtIds.has(record.id)) {
          return {
            ...record,
            status: record.status === 'skipped' ? record.status : 'completed' as const,
            voteResult: 'caught' as const,
          };
        }
        if (record.status === 'completed' && !record.voteResult) return { ...record, voteResult: 'approved' as const };
        return record;
      });
      const online = state.playMode === 'online' && state.gameMode !== 'couple';
      return {
        ...state,
        records,
        guesses,
        screen: 'podium',
        pendingChoice: null,
        votePhase: 'podium',
        votePush: online ? { kind: 'approve-all' } : null,
      };
    }
    default:
      return state;
  }
}
