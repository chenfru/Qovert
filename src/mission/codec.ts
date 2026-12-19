import type { FillOffer, MissionPayload } from "./types";

const DIFFICULTIES = new Set(["easy", "medium", "hard"]);

function asPayload(value: unknown): MissionPayload | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  if (typeof body.he !== "string" || typeof body.en !== "string") return null;
  if (typeof body.difficulty !== "string" || !DIFFICULTIES.has(body.difficulty)) return null;
  const kind = body.kind === "self" ? "self" : "target";
  const targetId =
    kind === "self" || typeof body.targetId !== "string" || !body.targetId ? null : body.targetId;
  return {
    he: body.he,
    en: body.en,
    difficulty: body.difficulty as MissionPayload["difficulty"],
    concept: Boolean(body.concept),
    targetId,
    kind,
    points: typeof body.points === "number" ? body.points : undefined,
  };
}

function unwrapJson(raw: string): unknown {
  let current: unknown = raw;
  for (let depth = 0; depth < 3; depth += 1) {
    if (typeof current !== "string") return current;
    const trimmed = current.trim();
    if (!trimmed) return null;
    current = JSON.parse(trimmed);
  }
  return current;
}

export function parseMissionText(raw: string | null | undefined): MissionPayload | null {
  if (typeof raw !== "string") return null;
  try {
    return asPayload(unwrapJson(raw));
  } catch {
    return null;
  }
}

export function serializeMissionText(payload: MissionPayload): string {
  const body: Record<string, unknown> = {
    he: payload.he,
    en: payload.en,
    difficulty: payload.difficulty,
    concept: Boolean(payload.concept),
  };
  if (payload.kind === "self") body.kind = "self";
  else if (payload.targetId) body.targetId = payload.targetId;
  if (typeof payload.points === "number") body.points = payload.points;
  return JSON.stringify(body);
}

export function canonicalMissionText(raw: string): string {
  const parsed = parseMissionText(raw);
  if (!parsed) return raw;
  return serializeMissionText(parsed);
}

export function toFillOffer(input: {
  roomId: string;
  playerId: string;
  missionId: string;
  family: string;
  payload: MissionPayload;
}): FillOffer {
  return {
    room_id: input.roomId,
    player_id: input.playerId,
    mission_id: input.missionId,
    mission_family: input.family,
    mission_text: {
      he: input.payload.he,
      en: input.payload.en,
      difficulty: input.payload.difficulty,
      concept: Boolean(input.payload.concept),
      targetId: input.payload.kind === "self" ? null : input.payload.targetId ?? null,
      kind: input.payload.kind,
      points: input.payload.points,
    },
    status: "active",
  };
}

export function missionFromRow(row: {
  id: string;
  player_id: string;
  mission_id: string;
  mission_family: string;
  mission_text: string;
  status: string;
}): {
  id: string;
  templateId: string;
  family: string;
  playerId: string;
  targetId: string | null;
  kind: MissionPayload["kind"];
  difficulty: MissionPayload["difficulty"];
  he: string;
  en: string;
  concept: boolean;
  points: number;
  status: "active" | "completed" | "skipped" | "caught" | "impossible";
} | null {
  const payload = parseMissionText(row.mission_text);
  if (!payload) return null;
  const status =
    row.status === "completed" ||
    row.status === "skipped" ||
    row.status === "caught" ||
    row.status === "impossible"
      ? row.status
      : "active";
  return {
    id: row.id,
    templateId: row.mission_id,
    family: row.mission_family,
    playerId: row.player_id,
    targetId: payload.targetId ?? null,
    kind: payload.kind,
    difficulty: payload.difficulty,
    he: payload.he,
    en: payload.en,
    concept: payload.concept,
    points: payload.points ?? (payload.difficulty === "hard" ? 3 : payload.difficulty === "medium" ? 2 : 1),
    status,
  };
}
