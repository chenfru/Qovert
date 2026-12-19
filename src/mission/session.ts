import { missionFromRow, serializeMissionText, toFillOffer } from "./codec";
import { dealMissions } from "./pool";
import type { DealtMission, GameMode, PlayerSeat, Spice, StoredMissionRow } from "./types";

const MAX_FILL_RETRIES = 3;

interface PlayerView {
  mission: DealtMission | null;
  waiting: boolean;
  buttonsDisabled: boolean;
  error: string | null;
  retryCount: number;
}

export class LiveMissionSession {
  readonly players: PlayerSeat[];
  private readonly conceptText: string;
  private readonly spice: Spice;
  private readonly gameMode: GameMode;
  private failFills: number;
  private rows: StoredMissionRow[] = [];
  private local = new Map<string, DealtMission[]>();
  private connected = new Set<string>();
  private errors = new Map<string, string | null>();
  private retries = new Map<string, number>();
  private scores = new Map<string, number>();
  private alerts: string[] = [];
  private accusations: string[] = [];
  private published = false;
  private finished = false;
  private nextRow = 1;

  constructor(input: {
    players: PlayerSeat[];
    conceptText: string;
    spice: Spice;
    gameMode: GameMode;
    failFills?: number;
  }) {
    this.players = input.players;
    this.conceptText = input.conceptText;
    this.spice = input.spice;
    this.gameMode = input.gameMode;
    this.failFills = input.failFills ?? 0;
    for (const player of input.players) {
      this.connected.add(player.id);
      this.local.set(player.id, []);
      this.errors.set(player.id, null);
      this.retries.set(player.id, 0);
      this.scores.set(player.id, 0);
    }
  }

  storedRows(): StoredMissionRow[] {
    return this.rows.map((row) => ({ ...row }));
  }

  view(playerId: string): PlayerView {
    const records = this.local.get(playerId) ?? [];
    const mission = records.find((record) => record.playerId === playerId && record.status === "active") ?? null;
    const error = this.errors.get(playerId) ?? null;
    const waiting = !mission && !error && this.published;
    return {
      mission,
      waiting,
      buttonsDisabled: !mission && !error,
      error,
      retryCount: this.retries.get(playerId) ?? 0,
    };
  }

  async joinAndSync(): Promise<void> {
    for (const player of this.players) this.connected.add(player.id);
  }

  async start(options?: { persist?: boolean }): Promise<void> {
    const persist = options?.persist ?? true;
    const dealt = dealMissions({
      players: this.players,
      conceptText: this.conceptText,
      spice: this.spice,
      gameMode: this.gameMode,
      usedIds: this.rows.map((row) => row.mission_id),
    });
    for (const player of this.players) {
      const mine = dealt.filter((mission) => mission.playerId === player.id);
      this.local.set(player.id, mine);
      this.errors.set(player.id, null);
    }
    if (!persist) {
      this.published = true;
      return;
    }
    await this.fillFromLocal();
    await this.rehydrateAll();
    this.published = true;
  }

  corruptStoredRowsAsDoubleEncoded(): void {
    this.rows = this.rows.map((row) => ({
      ...row,
      mission_text: JSON.stringify(row.mission_text),
    }));
  }

  replaceStoredRowsWithGarbage(): void {
    this.rows = this.rows.map((row) => ({ ...row, mission_text: "not-json" }));
  }

  async rehydrateAll(): Promise<void> {
    for (const player of this.players) await this.syncFromServer(player.id);
  }

  async syncFromServer(playerId: string): Promise<void> {
    if (!this.connected.has(playerId)) return;
    const parsed = this.rows
      .filter((row) => row.player_id === playerId || this.isHost(playerId))
      .map((row) => missionFromRow(row))
      .filter((row): row is DealtMission => row !== null)
      .map((row) => ({ ...row, playerId: row.playerId === playerId ? playerId : row.playerId }));

    const previous = this.local.get(playerId) ?? [];
    if (parsed.length === 0 && previous.some((record) => record.status === "active")) {
      return;
    }
    if (parsed.length === 0 && this.rows.some((row) => row.player_id === playerId)) {
      this.errors.set(playerId, "mission-unreadable");
      return;
    }
    const visible = parsed.filter((record) => record.playerId === playerId);
    this.local.set(playerId, visible.length ? visible : previous);
  }

  async complete(playerId: string): Promise<void> {
    await this.resolve(playerId, "completed");
  }

  async skip(playerId: string): Promise<void> {
    await this.resolve(playerId, "skipped");
  }

  async impossible(playerId: string): Promise<void> {
    await this.resolve(playerId, "impossible");
  }

  async accuse(accuserId: string, suspectId: string): Promise<void> {
    this.accusations.push(`${accuserId}->${suspectId}`);
  }

  async broadcastCompletion(playerId: string): Promise<void> {
    this.alerts.push(playerId);
  }

  async score(playerId: string): Promise<number> {
    return this.scores.get(playerId) ?? 0;
  }

  disconnect(playerId: string): void {
    this.connected.delete(playerId);
  }

  async reconnect(playerId: string): Promise<void> {
    this.connected.add(playerId);
    await this.syncFromServer(playerId);
  }

  async podium(): Promise<void> {
    this.finished = true;
  }

  podiumReady(): boolean {
    return this.finished;
  }

  private isHost(playerId: string): boolean {
    return this.players.some((player) => player.id === playerId && player.isHost);
  }

  private async fillFromLocal(): Promise<void> {
    let attempt = 0;
    while (attempt < MAX_FILL_RETRIES) {
      attempt += 1;
      for (const player of this.players) this.retries.set(player.id, attempt);
      if (this.failFills > 0) {
        this.failFills -= 1;
        continue;
      }
      const offers = [...this.local.values()].flat().filter((mission) => mission.status === "active");
      for (const mission of offers) {
        if (this.rows.some((row) => row.player_id === mission.playerId && row.status === "active")) continue;
        const payload = {
          he: mission.he,
          en: mission.en,
          difficulty: mission.difficulty,
          concept: mission.concept,
          targetId: mission.targetId,
          kind: mission.kind,
          points: mission.points,
        };
        const offer = toFillOffer({
          roomId: "room",
          playerId: mission.playerId,
          missionId: mission.templateId,
          family: mission.family,
          payload,
        });
        this.rows.push({
          id: `row-${this.nextRow++}`,
          room_id: offer.room_id,
          player_id: offer.player_id,
          mission_id: offer.mission_id,
          mission_family: offer.mission_family,
          mission_text: serializeMissionText(payload),
          status: "active",
        });
      }
      return;
    }
    for (const player of this.players) {
      this.errors.set(player.id, "mission-fill-failed");
      this.retries.set(player.id, MAX_FILL_RETRIES);
    }
  }

  private async resolve(playerId: string, status: "completed" | "skipped" | "impossible"): Promise<void> {
    const records = this.local.get(playerId) ?? [];
    const active = records.find((record) => record.status === "active");
    if (!active) return;
    active.status = status;
    const row = this.rows.find((item) => item.player_id === playerId && item.status === "active");
    if (row) row.status = status;
    if (status === "completed") this.scores.set(playerId, (this.scores.get(playerId) ?? 0) + active.points);
    if (status === "skipped") this.scores.set(playerId, (this.scores.get(playerId) ?? 0) - 1);

    const next = dealMissions({
      players: this.players.filter((player) => player.id === playerId),
      conceptText: this.conceptText,
      spice: this.spice,
      gameMode: this.gameMode,
      usedIds: this.rows.map((item) => item.mission_id),
    })[0];
    if (!next) {
      this.errors.set(playerId, null);
      return;
    }
    next.playerId = playerId;
    this.local.set(playerId, [...records, next]);
    await this.fillFromLocal();
    await this.syncFromServer(playerId);
  }
}
