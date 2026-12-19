import { describe, expect, it } from "vitest";
import {
  canonicalMissionText,
  parseMissionText,
  serializeMissionText,
  toFillOffer,
} from "../src/mission/codec";

const payload = {
  he: "לפתוח או לסגור חלון, ולשאול את {target} אם הם רוצים עוד אוויר.",
  en: "Open or close a window, and ask {target} if they want more air.",
  difficulty: "easy" as const,
  concept: true,
  targetId: "3e192b91-0740-4475-8735-9611e93997d3",
  kind: "target" as const,
};

describe("mission_text codec", () => {
  it("serializes a single JSON object, never a quoted JSON string", () => {
    const raw = serializeMissionText(payload);
    expect(raw.startsWith("{")).toBe(true);
    expect(raw.startsWith('"')).toBe(false);
    expect(JSON.parse(raw)).toMatchObject({ he: payload.he, difficulty: "easy" });
  });

  it("parses canonical object JSON written by older clients", () => {
    const parsed = parseMissionText(serializeMissionText(payload));
    expect(parsed).toMatchObject({ he: payload.he, concept: true, targetId: payload.targetId });
  });

  it("parses legacy double-encoded rows from fill_room_missions", () => {
    const doubleEncoded = JSON.stringify(serializeMissionText(payload));
    expect(doubleEncoded.startsWith('"')).toBe(true);
    const parsed = parseMissionText(doubleEncoded);
    expect(parsed).toMatchObject({
      he: payload.he,
      en: payload.en,
      difficulty: "easy",
      concept: true,
    });
  });

  it("canonicalizes both object and double-encoded text to the same payload", () => {
    const canonical = serializeMissionText(payload);
    const doubled = JSON.stringify(canonical);
    expect(canonicalMissionText(canonical)).toBe(canonicalMissionText(doubled));
    expect(parseMissionText(canonicalMissionText(doubled))?.he).toBe(payload.he);
  });

  it("builds fill_room_missions offers with mission_text as an object", () => {
    const offer = toFillOffer({
      roomId: "room",
      playerId: "player",
      missionId: "concept-home-window",
      family: "view",
      payload,
    });
    expect(typeof offer.mission_text).toBe("object");
    expect(offer.mission_text).toMatchObject({ he: payload.he, difficulty: "easy" });
  });

  it("returns null for irreparably malformed mission_text", () => {
    expect(parseMissionText("not-json")).toBeNull();
    expect(parseMissionText("{}")).toBeNull();
  });
});
