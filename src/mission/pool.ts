import { CONCEPT_BANK, STATIC_BANK } from "./staticBank";
import type { BankMission, DealtMission, GameMode, PlayerSeat, Spice } from "./types";

function spiceRank(spice: Spice): number {
  if (spice === "bold") return 3;
  if (spice === "friends") return 2;
  return 1;
}

function allowed(mission: BankMission, spice: Spice): boolean {
  return spiceRank(mission.spice) <= spiceRank(spice);
}

export function selectPool(input: {
  conceptText: string;
  spice: Spice;
  gameMode: GameMode;
  forceConceptFailure?: boolean;
}): BankMission[] {
  const concept = input.conceptText.trim();
  const standard = STATIC_BANK.filter((mission) => allowed(mission, input.spice) && mission.concept === false);
  if (!concept || input.forceConceptFailure) return standard;
  const themed = CONCEPT_BANK.filter((mission) => allowed(mission, input.spice));
  return themed.length ? [...themed, ...standard] : standard;
}

function pointsFor(difficulty: BankMission["difficulty"]): number {
  if (difficulty === "hard") return 3;
  if (difficulty === "medium") return 2;
  return 1;
}

export function dealMissions(input: {
  players: Array<Pick<PlayerSeat, "id" | "name">>;
  conceptText: string;
  spice: Spice;
  gameMode: GameMode;
  usedIds: string[];
  forceConceptFailure?: boolean;
}): DealtMission[] {
  const pool = selectPool(input);
  const used = new Set(input.usedIds);
  const usedFamilies = new Set<string>();
  const dealt: DealtMission[] = [];

  for (const [index, player] of input.players.entries()) {
    const pick =
      pool.find((mission) => !used.has(mission.id) && !usedFamilies.has(mission.family)) ??
      STATIC_BANK.find((mission) => !mission.concept && !used.has(mission.id) && !usedFamilies.has(mission.family));
    if (!pick) continue;
    used.add(pick.id);
    usedFamilies.add(pick.family);
    const target = input.players[(index + 1) % input.players.length];
    dealt.push({
      id: `local-${player.id}-${pick.id}`,
      templateId: pick.id,
      family: pick.family,
      playerId: player.id,
      targetId: pick.kind === "self" ? null : target.id,
      kind: pick.kind,
      difficulty: pick.difficulty,
      he: pick.he,
      en: pick.en,
      concept: Boolean(input.conceptText.trim()) && pick.concept,
      points: pointsFor(pick.difficulty),
      status: "active",
    });
  }

  if (dealt.length < input.players.length) {
    for (const player of input.players) {
      if (dealt.some((mission) => mission.playerId === player.id)) continue;
      const fallback = STATIC_BANK.find((mission) => !used.has(mission.id));
      if (!fallback) continue;
      used.add(fallback.id);
      dealt.push({
        id: `local-${player.id}-${fallback.id}`,
        templateId: fallback.id,
        family: fallback.family,
        playerId: player.id,
        targetId: fallback.kind === "self" ? null : input.players[0].id,
        kind: fallback.kind,
        difficulty: fallback.difficulty,
        he: fallback.he,
        en: fallback.en,
        concept: false,
        points: pointsFor(fallback.difficulty),
        status: "active",
      });
    }
  }

  return dealt;
}
