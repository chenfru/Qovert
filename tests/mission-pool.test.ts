import { describe, expect, it } from "vitest";
import { dealMissions, selectPool } from "../src/mission/pool";
import { STATIC_BANK } from "../src/mission/staticBank";

const players = [
  { id: "p1", name: "A" },
  { id: "p2", name: "B" },
  { id: "p3", name: "C" },
];

describe("standard vs concept mission pools", () => {
  it("never deals concept-tagged missions when concept_text is empty", () => {
    const pool = selectPool({ conceptText: "", spice: "family", gameMode: "group" });
    expect(pool.length).toBeGreaterThan(0);
    expect(pool.every((mission) => mission.concept === false)).toBe(true);
    expect(pool.every((mission) => !mission.id.startsWith("concept-"))).toBe(true);
    expect(pool.some((mission) => STATIC_BANK.some((bank) => bank.id === mission.id))).toBe(true);
  });

  it("deals concept missions only when concept_text is present", () => {
    const pool = selectPool({
      conceptText: "birthday party for Yoav",
      spice: "family",
      gameMode: "group",
    });
    expect(pool.some((mission) => mission.concept)).toBe(true);
  });

  it("falls back to the static bank when the concept pool is empty or exhausted", () => {
    const dealt = dealMissions({
      players,
      conceptText: "birthday party for Yoav",
      spice: "family",
      gameMode: "group",
      usedIds: [],
      forceConceptFailure: true,
    });
    expect(dealt).toHaveLength(3);
    expect(dealt.every((mission) => mission.concept === false)).toBe(true);
    expect(new Set(dealt.map((mission) => mission.playerId)).size).toBe(3);
  });

  it("assigns one unique active mission per player in a 3-player standard room", () => {
    const dealt = dealMissions({
      players,
      conceptText: "",
      spice: "family",
      gameMode: "group",
      usedIds: [],
    });
    expect(dealt).toHaveLength(3);
    expect(new Set(dealt.map((mission) => mission.templateId)).size).toBe(3);
    expect(dealt.every((mission) => mission.concept === false)).toBe(true);
  });
});
