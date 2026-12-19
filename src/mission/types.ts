export type Difficulty = "easy" | "medium" | "hard";
export type Spice = "family" | "friends" | "bold";
export type GameMode = "group" | "couple";
export type MissionKind = "self" | "target";
export type MissionStatus = "active" | "completed" | "skipped" | "caught" | "impossible";

export interface MissionPayload {
  he: string;
  en: string;
  difficulty: Difficulty;
  concept: boolean;
  targetId?: string | null;
  kind: MissionKind;
  points?: number;
}

export interface BankMission {
  id: string;
  family: string;
  difficulty: Difficulty;
  he: string;
  en: string;
  concept: boolean;
  spice: Spice;
  kind: MissionKind;
}

export interface PlayerSeat {
  id: string;
  name: string;
  isHost: boolean;
}

export interface DealtMission {
  id: string;
  templateId: string;
  family: string;
  playerId: string;
  targetId: string | null;
  kind: MissionKind;
  difficulty: Difficulty;
  he: string;
  en: string;
  concept: boolean;
  points: number;
  status: MissionStatus;
}

export interface StoredMissionRow {
  id: string;
  room_id: string;
  player_id: string;
  mission_id: string;
  mission_family: string;
  mission_text: string;
  status: MissionStatus;
}

export interface FillOffer {
  room_id: string;
  player_id: string;
  mission_id: string;
  mission_family: string;
  mission_text: MissionPayload;
  status: "active";
}
