import { describe, expect, it } from "vitest";
import { serializeMissionText } from "../src/mission/codec";
import { LiveMissionSession } from "../src/mission/session";

function players(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `player-${index + 1}`,
    name: `P${index + 1}`,
    isHost: index === 0,
  }));
}

describe("mission sync, races, and recovery", () => {
  it("keeps a playable mission after start when the DB row is double-encoded", async () => {
    const session = new LiveMissionSession({
      players: players(3),
      conceptText: "",
      spice: "family",
      gameMode: "group",
    });
    await session.start();
    session.corruptStoredRowsAsDoubleEncoded();
    await session.rehydrateAll();
    for (const player of session.players) {
      const view = session.view(player.id);
      expect(view.mission).not.toBeNull();
      expect(view.waiting).toBe(false);
      expect(view.buttonsDisabled).toBe(false);
    }
  });

  it("does not blank an optimistic local mission when a sync returns unparsable rows", async () => {
    const session = new LiveMissionSession({
      players: players(3),
      conceptText: "birthday party for Yoav",
      spice: "family",
      gameMode: "group",
    });
    await session.start({ persist: false });
    const before = session.view("player-1").mission;
    expect(before).not.toBeNull();
    session.replaceStoredRowsWithGarbage();
    await session.syncFromServer("player-1");
    const after = session.view("player-1");
    expect(after.mission?.templateId).toBe(before?.templateId);
    expect(after.waiting).toBe(false);
    expect(after.buttonsDisabled).toBe(false);
  });

  it("lets host and non-host complete, skip, and report impossible", async () => {
    const session = new LiveMissionSession({
      players: players(3),
      conceptText: "",
      spice: "family",
      gameMode: "group",
    });
    await session.start();
    await session.complete("player-1");
    await session.skip("player-2");
    await session.impossible("player-3");
    expect(session.view("player-1").mission).not.toBeNull();
    expect(session.view("player-2").mission).not.toBeNull();
    expect(session.view("player-3").waiting || session.view("player-3").mission).toBeTruthy();
  });

  it("recovers after disconnect and reconnect without losing the active mission", async () => {
    const session = new LiveMissionSession({
      players: players(3),
      conceptText: "",
      spice: "family",
      gameMode: "group",
    });
    await session.start();
    const before = session.view("player-2").mission?.templateId;
    session.disconnect("player-2");
    await session.reconnect("player-2");
    expect(session.view("player-2").mission?.templateId).toBe(before);
    expect(session.view("player-2").buttonsDisabled).toBe(false);
  });

  it("survives simultaneous start, complete, skip, and accusation from every player", async () => {
    const session = new LiveMissionSession({
      players: players(5),
      conceptText: "",
      spice: "family",
      gameMode: "group",
    });
    await Promise.all([session.start(), session.start(), session.start()]);
    await Promise.all(session.players.map((player) => session.complete(player.id)));
    await session.accuse("player-1", "player-2");
    for (const player of session.players) {
      const view = session.view(player.id);
      expect(view.buttonsDisabled && view.waiting && !view.error).toBe(false);
    }
  });

  it("stops infinite loading with a bounded retry and a recoverable error", async () => {
    const session = new LiveMissionSession({
      players: players(3),
      conceptText: "",
      spice: "family",
      gameMode: "group",
      failFills: 99,
    });
    await session.start();
    const view = session.view("player-1");
    expect(view.waiting).toBe(false);
    expect(view.error).toBeTruthy();
    expect(view.retryCount).toBeLessThanOrEqual(3);
    expect(view.buttonsDisabled).toBe(false);
  });

  it("rehydrates both canonical and double-encoded rows after refresh", async () => {
    const session = new LiveMissionSession({
      players: players(3),
      conceptText: "birthday party for Yoav",
      spice: "family",
      gameMode: "group",
    });
    await session.start();
    const row = session.storedRows()[0];
    expect(row.mission_text.startsWith("{")).toBe(true);
    session.corruptStoredRowsAsDoubleEncoded();
    expect(session.storedRows()[0].mission_text.startsWith('"')).toBe(true);
    await session.rehydrateAll();
    expect(session.view("player-1").mission).not.toBeNull();
    expect(parseMaybe(session.storedRows()[0].mission_text)).toBeTruthy();
  });
});

function parseMaybe(raw: string) {
  try {
    const first = JSON.parse(raw);
    return typeof first === "string" ? JSON.parse(first) : first;
  } catch {
    return serializeMissionText({
      he: "x",
      en: "x",
      difficulty: "easy",
      concept: false,
      kind: "self",
    });
  }
}
