export type Lang = 'he' | 'en';
export type Difficulty = 'easy' | 'medium' | 'hard';
export type MissionStatus = 'active' | 'completed' | 'skipped' | 'impossible';
export type VoteChoice = 'approve' | 'reject';
export type VoteResult = 'approved' | 'rejected' | 'caught' | 'voided';
export type Role = 'host' | 'player';
export type PlanTier = 'free' | 'premium' | 'vip';
export type PlayerKind = 'adult';
/** Minimum room spice that may deal this mission. Clean missions are `family`. */
export type SpiceLevel = 'family' | 'friends' | 'bold';
/** `target` asks another player to act. `self` is a subtle action the holder does. */
export type MissionKind = 'target' | 'self';
/** Group is the party room. Couple is a two-player game of solo missions. */
export type GameMode = 'group' | 'couple';

export interface CoupleChallenge {
  id: string;
  challengerId: string;
  targetId: string;
  missionId: string;
  templateId: string;
  he: string;
  en: string;
  status: 'pending' | 'caught' | 'escaped';
  openedAt: number;
}

export interface MissionTemplate {
  id: string;
  difficulty: Difficulty;
  /** Mechanic shared by every similar mission. A game deals each family at most once. */
  family: string;
  /**
   * Broader theme. A game deals each theme at most once, even when the missions
   * keep distinct families so a later game can still deal the other one.
   */
  theme?: string;
  he: string;
  en: string;
  concept: boolean;
  spice?: SpiceLevel;
  /** Kid missions are a separate illustrated deck. Adult missions leave this unset. */
  bank?: 'kid';
  /** Set only for the kids deck. Adults keep POINTS[difficulty]. */
  points?: number;
  /** Omitted on older templates. Those are target missions. */
  kind?: MissionKind;
  /** Omitted means the mission needs another player. Solo missions set this false. */
  requiresTarget?: boolean;
}

export interface Player {
  id: string;
  nameHe: string;
  nameEn: string;
  customName?: string;
  isHost: boolean;
  isSim: boolean;
  isYou: boolean;
  ready: boolean;
  joined: boolean;
  left: boolean;
  kind?: PlayerKind;
  avatar?: string;
  /** Couples score, or the score stored for a live room. */
  score?: number;
  finishReady?: boolean;
  /** Group completions announced to the other phones. */
  doneCount?: number;
  /** Server-tracked skips used. */
  skipsUsed?: number;
}

export interface ServerPodiumEntry {
  playerId: string;
  name: string;
  avatar?: string;
  isHost: boolean;
  approved: number;
  skips: number;
  caught: number;
  catches: number;
  misses: number;
  score: number;
  difficulties: Record<Difficulty, number>;
  rank: number;
}

export interface ServerPodium {
  roomId: string;
  roomStatus: string;
  votingPhase: string;
  gameMode: GameMode;
  standings: ServerPodiumEntry[];
  winnerIds: string[];
  isTie: boolean;
}

export interface MissionRecord {
  id: string;
  templateId: string;
  family: string;
  playerId: string;
  /** Null when the mission is a solo action and nobody else is the subject. */
  targetId: string | null;
  difficulty: Difficulty;
  he: string;
  en: string;
  concept: boolean;
  status: MissionStatus;
  kind?: MissionKind;
  theme?: string;
  receivedAt: number;
  resolvedAt?: number;
  voteResult?: VoteResult;
  /** Older rows may still carry this. It no longer changes the score. */
  freeSkip?: boolean;
  /** Kids deck award. Absent on adult missions, which use POINTS. */
  points?: number;
}

export interface QueuedMission {
  id: string;
  templateId: string;
  family: string;
  playerId: string;
  targetId: string | null;
  difficulty: Difficulty;
  he: string;
  en: string;
  concept: boolean;
  outcome: 'completed' | 'skipped';
  kind?: MissionKind;
  theme?: string;
  due: number;
  points?: number;
}

export interface SimPlan {
  playerId: string;
  outcome: 'completed' | 'skipped';
  due: number;
}

export interface CompletionAlert {
  source: 'user' | 'sim' | 'remote';
  missionId: string;
}

export interface Guess {
  id: string;
  missionId: string;
  guesserId: string;
  who: string;
  what: string;
  caught: boolean | null;
  /** Per-voter catch votes keyed by local player id ('you' or server UUID). */
  votes?: Record<string, 'caught' | 'clear'>;
  /** Kept when the guesser later leaves, so the podium never prints a raw id. */
  guesserName?: string;
}

export const POINTS: Record<Difficulty, number> = {
  easy: 1,
  medium: 2,
  hard: 3,
};

export const SKIP_PENALTY = -1;
export const CAUGHT_PENALTY = -1;
export const CATCH_BONUS = 1;
export const WRONG_GUESS_PENALTY = -1;
/** After the first two skips, each later mission locks Skip for seven minutes. */
export const SKIP_LOCK_MS = 7 * 60 * 1000;
/** Skips that stay immediate. They still cost a point. */
export const IMMEDIATE_SKIPS = 2;
