import { describe, expect, it } from "vitest";
import { LiveMissionSession } from "../src/mission/session";

const SLA = {
  joinSyncMs: 1000,
  firstMissionMs: 2000,
  nextMissionMs: 1000,
  completionAlertMs: 1000,
  accusationMs: 1000,
  scoreMs: 1000,
  skipReplaceMs: 1000,
  podiumMs: 2000,
};

function roster(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `player-${index + 1}`,
    name: `P${index + 1}`,
    isHost: index === 0,
  }));
}

async function timed<T>(fn: () => Promise<T> | T): Promise<{ value: T; ms: number }> {
  const start = performance.now();
  const value = await fn();
  return { value, ms: performance.now() - start };
}

describe("performance and load SLAs", () => {
  for (const count of [2, 3, 5, 10, 20]) {
    it(`meets gameplay SLAs with ${count} players, including simultaneous actions and reconnect`, async () => {
      const session = new LiveMissionSession({
        players: roster(count),
        conceptText: count % 2 === 0 ? "" : "birthday party for Yoav",
        spice: "family",
        gameMode: "group",
      });

      const join = await timed(() => session.joinAndSync());
      expect(join.ms).toBeLessThanOrEqual(SLA.joinSyncMs);

      const first = await timed(() => session.start());
      expect(first.ms).toBeLessThanOrEqual(SLA.firstMissionMs);
      for (const player of session.players) {
        expect(session.view(player.id).mission).not.toBeNull();
      }

      const complete = await timed(() => session.complete("player-1"));
      expect(complete.ms).toBeLessThanOrEqual(SLA.nextMissionMs);

      const alert = await timed(() => session.broadcastCompletion("player-1"));
      expect(alert.ms).toBeLessThanOrEqual(SLA.completionAlertMs);

      const accusation = await timed(() => session.accuse("player-2", "player-1"));
      expect(accusation.ms).toBeLessThanOrEqual(SLA.accusationMs);

      const score = await timed(() => session.score("player-1"));
      expect(score.ms).toBeLessThanOrEqual(SLA.scoreMs);

      const skip = await timed(() => session.skip("player-2"));
      expect(skip.ms).toBeLessThanOrEqual(SLA.skipReplaceMs);

      await Promise.all(session.players.map((player) => session.complete(player.id)));
      session.disconnect("player-1");
      await session.reconnect("player-1");
      await Promise.all(session.players.map((player) => session.complete(player.id)));

      const podium = await timed(() => session.podium());
      expect(podium.ms).toBeLessThanOrEqual(SLA.podiumMs);
      expect(session.podiumReady()).toBe(true);
    });
  }
});
