import { nextAvatar } from './avatars';
import { hebrewMissionText } from './missionClaim';
import type { CoupleChallenge, Difficulty, GameMode, Guess, MissionRecord, Player, PlanTier, SpiceLevel , ServerPodium } from './types';

export type RoomStatus = 'lobby' | 'playing' | 'summary' | 'finished';
export type MissionDbStatus = 'active' | 'completed' | 'skipped' | 'caught' | 'impossible';

export interface RoomRow {
  id: string;
  code: string;
  status: RoomStatus;
  concept_text: string | null;
  spice_level: string;
  language: string;
  vip_ad_free: boolean;
  game_mode?: string | null;
  voting_index?: number | null;
  voting_phase?: string | null;
  last_completed_mission_id?: string | null;
  last_completed_by?: string | null;
  last_completed_seq?: number | null;
}

export interface PlayerRow {
  id: string;
  room_id: string;
  session_id: string;
  display_name: string;
  is_host: boolean;
  score: number;
  skips_used: number;
  plan: PlanTier;
  player_type?: string | null;
  avatar?: string | null;
  wants_finish?: boolean | null;
  done_count?: number | null;
  ready?: boolean | null;
}

export interface MissionRow {
  id: string;
  room_id: string;
  player_id: string;
  mission_id: string;
  mission_family: string;
  mission_text: string;
  status: MissionDbStatus;
  vote_result?: string | null;
  assigned_at?: string | null;
  resolved_at?: string | null;
}

export interface VoteRow {
  id: string;
  room_id: string;
  target_mission_id: string | null;
  accuser_player_id: string;
  suspect_player_id: string | null;
  guess_text: string | null;
  guess_audio?: string | null;
  status: 'voting' | 'confirmed' | 'rejected';
  votes: Record<string, string>;
  created_at?: string | null;
}

export interface DbError {
  code?: string;
  message: string;
}

export interface DbResult<T> {
  data: T;
  error: DbError | null;
}

export interface LiveQuery {
  insert(row: Record<string, unknown>): LiveQuery;
  update(row: Record<string, unknown>): LiveQuery;
  select(columns?: string): LiveQuery;
  eq(column: string, value: string): LiveQuery;
  order?(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): LiveQuery;
  range?(from: number, to: number): LiveQuery;
  single(): Promise<DbResult<unknown>>;
  then<T>(onFulfilled: (value: DbResult<unknown[]>) => T, onRejected?: (reason: unknown) => T): Promise<T>;
}

export function isRoomRevealed(room: Pick<RoomRow, 'status' | 'voting_phase'> | null | undefined): boolean {
  if (!room) return false;
  return room.status === 'summary' || room.status === 'finished' || room.voting_phase === 'voting' || room.voting_phase === 'podium';
}

export interface LiveChannel {
  on(event: string, filter: Record<string, string>, callback: () => void): LiveChannel;
  subscribe(callback?: (status?: string) => void): LiveChannel;
}

export interface LiveDb {
  auth: {
    getSession(): Promise<{ data: { session: { user: { id: string } } | null } }>;
    signInAnonymously(): Promise<{ data: { user: { id: string } | null }; error: DbError | null }>;
  };
  rpc(name: string, args: Record<string, unknown>): Promise<DbResult<unknown>>;
  from(table: string): LiveQuery;
  channel(name: string): LiveChannel;
  removeChannel(channel: LiveChannel): Promise<unknown>;
}

export class DuplicateAssignment extends Error {
  constructor(kind: 'mission' | 'family' | 'text') {
    super(
      kind === 'family'
        ? 'mission family already used in this room'
        : kind === 'text'
          ? 'mission text already used in this room'
          : 'mission already used in this room',
    );
    this.name = 'DuplicateAssignment';
  }
}

export function isUniqueError(error: DbError | null): boolean {
  if (!error) return false;
  return error.code === '23505' || /duplicate key|already used/i.test(error.message);
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

interface MissionPayload {
  he: string;
  en: string;
  difficulty: Difficulty;
  concept: boolean;
  /** Absent or null on a solo mission. Older rows always stored a player id. */
  targetId: string | null;
  points?: number;
  kind?: 'target' | 'self';
}

export function encodeMission(payload: MissionPayload): string {
  const body: Record<string, unknown> = {
    he: payload.he,
    en: payload.en,
    difficulty: payload.difficulty,
    concept: payload.concept,
  };
  if (payload.kind === 'self') body.kind = 'self';
  else if (payload.targetId) body.targetId = payload.targetId;
  if (typeof payload.points === 'number') body.points = payload.points;
  return JSON.stringify(body);
}

export function decodeMission(text: string): MissionPayload | null {
  try {
    // 1.0.12 P0: tolerate mission_text stored as a JSON string (double-encoded by the 1.0.11 RPC path).
    let parsed = JSON.parse(text) as Partial<MissionPayload> | string;
    if (typeof parsed === 'string') parsed = JSON.parse(parsed) as Partial<MissionPayload> | string;
    if (typeof parsed === 'string') parsed = JSON.parse(parsed) as Partial<MissionPayload>;
    if (!parsed || typeof parsed.he !== 'string' || typeof parsed.en !== 'string') return null;
    if (parsed.difficulty !== 'easy' && parsed.difficulty !== 'medium' && parsed.difficulty !== 'hard') return null;
    const kind = parsed.kind === 'self' ? 'self' : 'target';
    const targetId = kind === 'self' || typeof parsed.targetId !== 'string' || !parsed.targetId ? null : parsed.targetId;
    return {
      he: parsed.he,
      en: parsed.en,
      difficulty: parsed.difficulty,
      concept: Boolean(parsed.concept),
      targetId,
      kind,
      points: typeof parsed.points === 'number' ? parsed.points : undefined,
    };
  } catch {
    return null;
  }
}

export function encodeGuess(who: string, what: string): string {
  return JSON.stringify({ who, what });
}

export function decodeGuess(text: string): { who: string; what: string } {
  try {
    const parsed = JSON.parse(text) as { who?: string; what?: string };
    if (parsed && typeof parsed.who === 'string' && typeof parsed.what === 'string') return { who: parsed.who, what: parsed.what };
  } catch {
    /* plain text from an older client */
  }
  const [who, what] = text.split(' — ');
  return { who: who ?? text, what: what ?? text };
}

export function localPlayerId(rowId: string, selfId: string): string {
  return rowId === selfId ? 'you' : rowId;
}

export function remotePlayerId(localId: string | null | undefined, selfId: string): string {
  if (!localId) return '';
  return localId === 'you' ? selfId : localId;
}

export function dbStatus(record: MissionRecord): MissionDbStatus {
  if (record.voteResult === 'caught') return 'caught';
  return record.status;
}

export function rowFromRecord(record: MissionRecord, roomId: string, selfId: string): Record<string, unknown> {
  return {
    room_id: roomId,
    player_id: remotePlayerId(record.playerId, selfId),
    mission_id: record.templateId,
    mission_family: record.family,
    mission_text: encodeMission({
      he: record.he,
      en: record.en,
      difficulty: record.difficulty,
      concept: record.concept,
      targetId: record.kind === 'self' || !record.targetId ? null : remotePlayerId(record.targetId, selfId),
      kind: record.kind === 'self' ? 'self' : 'target',
      points: record.points,
    }),
    status: dbStatus(record),
  };
}

export function recordFromRow(row: MissionRow, selfId: string): MissionRecord | null {
  const payload = decodeMission(row.mission_text);
  if (!payload) return null;
  const caught = row.status === 'caught';
  return {
    id: row.id,
    templateId: row.mission_id,
    family: row.mission_family,
    playerId: localPlayerId(row.player_id, selfId),
    targetId: payload.targetId ? localPlayerId(payload.targetId, selfId) : null,
    kind: payload.kind === 'self' ? 'self' : 'target',
    difficulty: payload.difficulty,
    he: payload.he,
    en: payload.en,
    concept: payload.concept,
    points: payload.points,
    status: row.status === 'caught' ? 'completed' : row.status,
    receivedAt: Date.parse(row.assigned_at ?? '') || Date.now(),
    resolvedAt: row.resolved_at ? Date.parse(row.resolved_at) : undefined,
    voteResult: caught
      ? 'caught'
      : row.vote_result === 'approved' || row.vote_result === 'rejected' || row.vote_result === 'caught' || row.vote_result === 'voided'
        ? row.vote_result
        : undefined,
  };
}

export function playersFromRows(rows: PlayerRow[], selfId: string): Player[] {
  const used = new Set<string>();
  return rows.map((row) => {
    const stored = row.avatar && !used.has(row.avatar) ? row.avatar : nextAvatar(used);
    used.add(stored);
    return {
      id: localPlayerId(row.id, selfId),
      nameHe: row.display_name,
      nameEn: row.display_name,
      customName: row.display_name,
      isHost: row.is_host,
      isSim: false,
      isYou: row.id === selfId,
      ready: typeof row.ready === 'boolean' ? row.ready : Boolean(row.is_host),
      joined: true,
      left: false,
      kind: 'adult',
      avatar: stored,
      score: row.score ?? 0,
      finishReady: Boolean(row.wants_finish),
      doneCount: row.done_count ?? 0,
      skipsUsed: row.skips_used ?? 0,
    };
  });
}

function accuserName(text: string | null | undefined): string | undefined {
  try {
    const parsed = JSON.parse(text ?? '') as { accuserName?: string };
    if (typeof parsed.accuserName !== 'string') return undefined;
    const name = parsed.accuserName.trim();
    if (!name || isUuid(name)) return undefined;
    return name;
  } catch {
    return undefined;
  }
}

export function isCoupleCatch(text: string | null | undefined): boolean {
  if (!text) return false;
  try {
    return (JSON.parse(text) as { kind?: string }).kind === 'couple-catch';
  } catch {
    return false;
  }
}

export function coupleFromVotes(votes: VoteRow[], selfId: string): { pending: CoupleChallenge | null; verdict: CoupleChallenge | null } {
  const rows = votes.filter((vote) => isCoupleCatch(vote.guess_text));
  const mapRow = (vote: VoteRow): CoupleChallenge | null => {
    try {
      const body = JSON.parse(vote.guess_text ?? '') as { he?: string; en?: string; templateId?: string };
      if (typeof body.he !== 'string' || typeof body.en !== 'string') return null;
      const status = vote.status === 'confirmed' ? 'caught' : vote.status === 'rejected' ? 'escaped' : 'pending';
      return {
        id: vote.id,
        challengerId: localPlayerId(vote.accuser_player_id, selfId),
        targetId: localPlayerId(vote.suspect_player_id ?? '', selfId),
        missionId: vote.target_mission_id ?? '',
        templateId: body.templateId ?? '',
        he: body.he,
        en: body.en,
        status,
        openedAt: Date.parse(vote.created_at ?? '') || Date.now(),
      };
    } catch {
      return null;
    }
  };
  const pending = rows.map(mapRow).find((row) => row?.status === 'pending') ?? null;
  const verdicts = rows.map(mapRow).filter((row): row is CoupleChallenge => Boolean(row && row.status !== 'pending'));
  return { pending, verdict: verdicts.at(-1) ?? null };
}

export function guessesFromVotes(votes: VoteRow[], selfId: string): Guess[] {
  return votes.flatMap<Guess>((vote) => {
    if (isCoupleCatch(vote.guess_text)) {
      if (vote.status !== 'confirmed' && vote.status !== 'rejected') return [];
      return [{
        id: vote.id,
        missionId: vote.target_mission_id ?? '',
        guesserId: localPlayerId(vote.accuser_player_id, selfId),
        guesserName: accuserName(vote.guess_text),
        who: '',
        what: '',
        caught: vote.status === 'confirmed',
      }];
    }
    const text = decodeGuess(vote.guess_text ?? '');
    if (!text.who && !text.what) return [];
    const votes: Record<string, 'caught' | 'clear'> = {};
    if (vote.votes && typeof vote.votes === 'object') {
      for (const [voterId, choice] of Object.entries(vote.votes)) {
        if (choice === 'caught' || choice === 'clear') {
          votes[localPlayerId(voterId, selfId)] = choice;
        }
      }
    }
    return [{
      id: vote.id,
      missionId: vote.target_mission_id ?? '',
      guesserId: localPlayerId(vote.accuser_player_id, selfId),
      who: text.who,
      what: text.what,
      caught: vote.status === 'confirmed' ? true : vote.status === 'rejected' ? false : null,
      votes,
    }];
  });
}

function progress(record: MissionRecord): number {
  if (record.voteResult === 'caught') return 3;
  if (record.status === 'completed' || record.status === 'skipped' || record.status === 'impossible') return 2;
  return 1;
}

export function mergeRecords(local: MissionRecord[], remote: MissionRecord[]): MissionRecord[] {
  const remoteByKey = new Map(remote.map((row) => [`${row.playerId}:${row.templateId}`, row]));
  const remoteById = new Map(remote.map((row) => [row.id, row]));
  const seen = new Set<string>();
  const seenIds = new Set<string>();
  const merged: MissionRecord[] = [];
  for (const row of local) {
    const key = `${row.playerId}:${row.templateId}`;
    const next = remoteByKey.get(key) ?? remoteById.get(row.id);
    if (!next) {
      if (!seenIds.has(row.id)) {
        seenIds.add(row.id);
        merged.push(row);
      }
      continue;
    }
    seen.add(`${next.playerId}:${next.templateId}`);
    const chosen = progress(next) >= progress(row) ? { ...next, freeSkip: row.freeSkip } : { ...row, id: next.id };
    if (!seenIds.has(chosen.id)) {
      seenIds.add(chosen.id);
      merged.push({ ...chosen, voteResult: next.voteResult ?? row.voteResult });
    }
  }
  for (const row of remote) {
    const key = `${row.playerId}:${row.templateId}`;
    if (!seen.has(key) && !seenIds.has(row.id)) {
      seen.add(key);
      seenIds.add(row.id);
      merged.push(row);
    }
  }
  return merged;
}

function normGuessText(value: string): string {
  return value.trim().toLocaleLowerCase();
}

function guessContentKey(guess: Guess): string {
  return `${guess.missionId}|${guess.guesserId}|${normGuessText(guess.who)}|${normGuessText(guess.what)}`;
}

function guessLooseKey(guess: Guess): string {
  return `${guess.missionId}|${normGuessText(guess.who)}|${normGuessText(guess.what)}`;
}

function guessSyntheticKey(guess: Guess): string {
  return `${guess.guesserId}|${normGuessText(guess.who)}|${normGuessText(guess.what)}`;
}

export function mergeGuesses(local: Guess[], remote: Guess[]): Guess[] {
  const remoteIds = new Set(remote.map((g) => g.id));
  const remoteContentKeys = new Set(remote.map(guessContentKey));
  const remoteLooseKeys = new Set(remote.map(guessLooseKey));
  const remoteSyntheticKeys = new Set(remote.map(guessSyntheticKey));
  const remoteMissionAccuser = new Set(
    remote
      .filter((g) => g.caught !== null)
      .map((g) => `${g.missionId}|${g.guesserId}|${g.caught}`),
  );
  const pending = local.filter((guess) => {
    if (remoteIds.has(guess.id)) return false;
    if (remoteContentKeys.has(guessContentKey(guess))) return false;
    if (remoteLooseKeys.has(guessLooseKey(guess))) return false;
    if (guess.missionId.startsWith('done-') && remoteSyntheticKeys.has(guessSyntheticKey(guess))) return false;
    if (guess.caught !== null && remoteMissionAccuser.has(`${guess.missionId}|${guess.guesserId}|${guess.caught}`)) return false;
    return true;
  });
  return [...remote, ...pending];
}

/** In-memory room that enforces the same uniqueness and secrecy as the database. */
export class RoomServer {
  rooms: RoomRow[] = [];
  players: PlayerRow[] = [];
  missions: MissionRow[] = [];
  votes: VoteRow[] = [];
  private seq = 1;

  private nextId(): string {
    const value = this.seq;
    this.seq += 1;
    return `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
  }

  createRoom(userId: string, input: { code: string; concept: string; spice: SpiceLevel; language: string; vip: boolean }): RoomRow {
    const code = input.code.trim().toUpperCase();
    if (this.rooms.some((room) => room.code === code)) throw new Error('duplicate code');
    const room: RoomRow = {
      id: this.nextId(),
      code,
      status: 'lobby',
      concept_text: input.concept,
      spice_level: input.spice,
      language: input.language,
      vip_ad_free: input.vip,
      game_mode: 'group',
    };
    this.creator.set(room.id, userId);
    this.rooms.push(room);
    return room;
  }

  findByCode(code: string): RoomRow | null {
    return this.rooms.find((room) => room.code === code.trim().toUpperCase()) ?? null;
  }

  join(userId: string, roomId: string, name: string, plan: PlanTier, profile?: { avatar?: string }): PlayerRow {
    const room = this.rooms.find((item) => item.id === roomId);
    if (!room) throw new Error('missing room');
    const existing = this.players.find((player) => player.room_id === roomId && player.session_id === userId);
    if (existing) return existing;
    const row: PlayerRow = {
      id: this.nextId(),
      room_id: roomId,
      session_id: userId,
      display_name: name,
      is_host: this.creator.get(roomId) === userId,
      score: 0,
      skips_used: 0,
      plan,
      player_type: 'adult',
      avatar: profile?.avatar ?? null,
    };
    this.players.push(row);
    return row;
  }

  private creator = new Map<string, string>();

  visibleMissions(userId: string, roomId: string): MissionRow[] {
    const room = this.rooms.find((item) => item.id === roomId);
    const self = this.players.find((player) => player.room_id === roomId && player.session_id === userId);
    if (!room || !self) return [];
    const revealed = room.status === 'summary' || room.status === 'finished';
    if (revealed || self.is_host) return this.missions.filter((mission) => mission.room_id === roomId);
    return this.missions.filter((mission) => mission.room_id === roomId && mission.player_id === self.id);
  }

  addMission(userId: string, input: Omit<MissionRow, 'id' | 'assigned_at' | 'resolved_at'>): MissionRow {
    const self = this.players.find((player) => player.room_id === input.room_id && player.session_id === userId);
    if (!self?.is_host) throw new Error('only the host assigns missions');
    const siblings = this.missions.filter((mission) => mission.room_id === input.room_id);
    if (siblings.some((mission) => mission.mission_id === input.mission_id)) throw new DuplicateAssignment('mission');
    if (siblings.some((mission) => mission.mission_family === input.mission_family)) throw new DuplicateAssignment('family');
    const nextText = hebrewMissionText(input.mission_text);
    if (nextText && siblings.some((mission) => hebrewMissionText(mission.mission_text) === nextText)) {
      throw new DuplicateAssignment('text');
    }
    const row: MissionRow = { ...input, id: this.nextId(), assigned_at: new Date().toISOString(), resolved_at: null };
    this.missions.push(row);
    return row;
  }

  setStatus(roomId: string, status: RoomStatus) {
    const room = this.rooms.find((item) => item.id === roomId);
    if (room) room.status = status;
  }
}

let anonymousSignIn: Promise<string> | null = null;

export function ensureAnonymousUser(client: LiveDb): Promise<string> {
  if (anonymousSignIn) return anonymousSignIn;
  anonymousSignIn = (async () => {
    const existing = await client.auth.getSession();
    const current = existing.data.session?.user?.id;
    if (current) return current;
    const signed = await client.auth.signInAnonymously();
    if (signed.error || !signed.data.user) throw new Error(signed.error?.message || 'anonymous sign-in failed');
    return signed.data.user.id;
  })().finally(() => {
    anonymousSignIn = null;
  });
  return anonymousSignIn;
}

async function one<T>(query: LiveQuery): Promise<T> {
  const result = await query.single();
  if (result.error || !result.data) throw new Error(result.error?.message || 'empty');
  return result.data as T;
}

export async function lookupRoom(client: LiveDb, code: string): Promise<RoomRow | null> {
  const result = await client.rpc('find_room_by_code', { p_code: code.trim() });
  if (result.error) throw new Error(result.error.message);
  const rows = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];
  return (rows[0] as RoomRow | undefined) ?? null;
}

export async function hostRoom(
  client: LiveDb,
  input: { code: string; concept: string; spice: SpiceLevel; language: string; vip: boolean; gameMode?: GameMode },
): Promise<RoomRow> {
  const query = client
    .from('rooms')
    .insert({
      code: input.code.trim(),
      concept_text: input.concept.trim(),
      spice_level: input.spice,
      language: input.language,
      vip_ad_free: input.vip,
      game_mode: input.gameMode ?? 'group',
      status: 'lobby',
    })
    .select('id, code, status, concept_text, spice_level, language, vip_ad_free, game_mode, voting_index, voting_phase, last_completed_mission_id, last_completed_by, last_completed_seq');
  const result = await query.single();
  if (!result.error && result.data) return result.data as RoomRow;
  if (isUniqueError(result.error)) throw new Error('room code already in use');
  throw new Error(result.error?.message || 'could not open the room');
}

export async function enterRoom(
  client: LiveDb,
  roomId: string,
  name: string,
  plan: PlanTier,
  userId: string,
  profile: { avatar?: string } = {},
): Promise<PlayerRow> {
  const room = await readRoom(client, roomId);
  if (room?.game_mode === 'couple') {
    const seated = await listPlayers(client, roomId);
    if (seated.length >= 2 && !seated.some((player) => player.session_id === userId)) throw new Error('couples room is full');
  }
  const query = client
    .from('room_players')
    .insert({
      room_id: roomId,
      display_name: name.slice(0, 24),
      plan,
      player_type: 'adult',
      avatar: profile.avatar ?? null,
    })
    .select('id, room_id, session_id, display_name, is_host, score, skips_used, plan, player_type, avatar, ready');
  const result = await query.single();
  if (!result.error && result.data) return result.data as PlayerRow;
  if (isUniqueError(result.error)) {
    const listed = await client.from('room_players').select('*').eq('room_id', roomId);
    const mine = (listed.data ?? []).find((row) => (row as PlayerRow).session_id === userId) as PlayerRow | undefined;
    if (mine) return mine;
  }
  throw new Error(result.error?.message || 'could not join the room');
}

export async function listPlayers(client: LiveDb, roomId: string): Promise<PlayerRow[]> {
  const result = await client.from('room_players').select('*').eq('room_id', roomId);
  if (result.error) throw new Error(result.error.message);
  return (result.data ?? []) as PlayerRow[];
}

const PAGE_SIZE = 1000;

async function fetchAllRoomRows<T>(
  client: LiveDb,
  table: string,
  columns: string,
  roomId: string,
  orders: Array<{ column: string; ascending?: boolean; nullsFirst?: boolean }>,
): Promise<T[]> {
  const probe = client.from(table).select(columns).eq('room_id', roomId);
  if (typeof probe.range !== 'function') {
    const result = await probe;
    if (result.error) throw new Error(result.error.message);
    return (result.data ?? []) as T[];
  }
  const all: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    let q = client.from(table).select(columns).eq('room_id', roomId);
    if (typeof q.order === 'function') {
      for (const ord of orders) { if (q.order) q = q.order(ord.column, { ascending: ord.ascending ?? true, nullsFirst: ord.nullsFirst }); }
    }
    const result = await (q.range ? q.range(from, from + PAGE_SIZE - 1) : q);
    if (result.error) throw new Error(result.error.message);
    const batch = (result.data ?? []) as T[];
    all.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return all;
}

export async function listMissions(client: LiveDb, roomId: string): Promise<MissionRow[]> {
  return fetchAllRoomRows<MissionRow>(client, 'room_missions', '*', roomId, [
    { column: 'resolved_at', ascending: true, nullsFirst: false },
    { column: 'id', ascending: true },
  ]);
}

export async function listVotes(client: LiveDb, roomId: string): Promise<VoteRow[]> {
  return fetchAllRoomRows<VoteRow>(client, 'room_catch_votes', '*', roomId, [
    { column: 'created_at', ascending: true, nullsFirst: false },
    { column: 'id', ascending: true },
  ]);
}

export async function readRoom(client: LiveDb, roomId: string): Promise<RoomRow | null> {
  const result = await client
    .from('rooms')
    .select('id, code, status, concept_text, spice_level, language, vip_ad_free, game_mode, voting_index, voting_phase, last_completed_mission_id, last_completed_by, last_completed_seq')
    .eq('id', roomId);
  if (result.error) throw new Error(result.error.message);
  if (!result.data?.length) return null;
  return result.data[0] as RoomRow;
}

export async function updateRoomMode(client: LiveDb, roomId: string, gameMode: GameMode): Promise<void> {
  const result = await client.from('rooms').update({ game_mode: gameMode }).eq('id', roomId);
  if (result.error) throw new Error(result.error.message);
}

export async function startRoomGame(
  client: LiveDb,
  roomId: string,
  offers: Record<string, unknown>[],
): Promise<MissionRow[] | 'missing'> {
  const result = await client.rpc('start_room_game', { p_room_id: roomId, p_offers: offers });
  if (result.error) {
    if (rpcMissing(result.error)) return 'missing';
    throw new Error(result.error.message);
  }
  const body = (result.data ?? {}) as { missions?: MissionRow[] };
  return Array.isArray(body.missions) ? body.missions : [];
}

export async function submitGroupGuess(
  client: LiveDb,
  input: { roomId: string; missionId: string | null; suspectId: string | null; who: string; what: string },
): Promise<string | 'missing'> {
  const result = await client.rpc('submit_group_guess', {
    p_room_id: input.roomId,
    p_suspect_id: input.suspectId,
    p_who: input.who,
    p_what: input.what,
    p_mission_id: input.missionId && isUuid(input.missionId) ? input.missionId : null,
  });
  if (result.error) {
    if (rpcMissing(result.error)) return 'missing';
    throw new Error(result.error.message);
  }
  return typeof result.data === 'string' ? result.data : '';
}

export async function publishMissions(client: LiveDb, roomId: string, records: MissionRecord[], selfId: string): Promise<MissionRow[]> {
  const existing = await listMissions(client, roomId);
  const seenId = new Set(existing.map((row) => row.mission_id));
  const seenFamily = new Set(existing.map((row) => row.mission_family));
  const seenText = new Set(existing.map((row) => hebrewMissionText(row.mission_text)).filter(Boolean));
  for (const record of records) {
    const row = rowFromRecord(record, roomId, selfId);
    const missionId = String(row.mission_id);
    const family = String(row.mission_family);
    const text = hebrewMissionText(record.he);
    if (seenId.has(missionId) || seenFamily.has(family) || (text && seenText.has(text))) continue;
    const result = await client.from('room_missions').insert(row).select('*').single();
    if (result.error && !isUniqueError(result.error)) throw new Error(result.error.message);
    if (!result.error) {
      seenId.add(missionId);
      seenFamily.add(family);
      if (text) seenText.add(text);
    }
  }
  return listMissions(client, roomId);
}

export async function insertMission(client: LiveDb, roomId: string, record: MissionRecord, selfId: string): Promise<MissionRow> {
  return one<MissionRow>(client.from('room_missions').insert(rowFromRecord(record, roomId, selfId)).select('*'));
}

export async function updateMissionStatus(client: LiveDb, id: string, status: MissionDbStatus): Promise<void> {
  const result = await client
    .from('room_missions')
    .update({ status, resolved_at: status === 'active' ? null : new Date().toISOString() })
    .eq('id', id);
  if (result.error) throw new Error(result.error.message);
}

export async function setRoomStatus(client: LiveDb, roomId: string, status: RoomStatus): Promise<void> {
  const result = await client.from('rooms').update({ status }).eq('id', roomId);
  if (result.error) throw new Error(result.error.message);
}

export async function insertVote(
  client: LiveDb,
  input: { roomId: string; missionId: string; accuserId: string; suspectId: string; who: string; what: string },
): Promise<VoteRow> {
  return one<VoteRow>(
    client
      .from('room_catch_votes')
      .insert({
        room_id: input.roomId,
        target_mission_id: input.missionId,
        accuser_player_id: input.accuserId,
        suspect_player_id: input.suspectId,
        guess_text: encodeGuess(input.who, input.what),
        status: 'voting',
        votes: {},
      })
      .select('*'),
  );
}

export async function updateVoteStatus(client: LiveDb, id: string, status: VoteRow['status']): Promise<void> {
  const result = await client.from('room_catch_votes').update({ status }).eq('id', id);
  if (result.error) throw new Error(result.error.message);
}

export interface GroupGuessVoteResult {
  resolved: boolean;
  status: 'voting' | 'confirmed' | 'rejected';
  caught: boolean | null;
  castCount: number;
  eligibleCount: number;
}

export async function judgeGroupGuess(
  client: LiveDb,
  voteId: string,
  caught: boolean,
): Promise<GroupGuessVoteResult | 'missing'> {
  const result = await client.rpc('judge_group_guess', {
    p_vote_id: voteId,
    p_caught: caught,
  });
  if (result.error) {
    if (rpcMissing(result.error)) return 'missing';
    throw new Error(result.error.message);
  }
  const body = (result.data ?? {}) as Record<string, unknown>;
  const status = body.status === 'confirmed' || body.status === 'rejected' ? body.status : 'voting';
  return {
    resolved: Boolean(body.resolved),
    status,
    caught: typeof body.caught === 'boolean' ? body.caught : null,
    castCount: typeof body.cast_count === 'number' ? body.cast_count : 0,
    eligibleCount: typeof body.eligible_count === 'number' ? body.eligible_count : 0,
  };
}

export function subscribeRoom(
  client: LiveDb,
  roomId: string,
  onChange: (table: string) => void,
  onSubscribed?: () => void,
): () => void {
  const channel = client.channel(`qovert-${roomId}`);
  for (const table of ['rooms', 'room_players', 'room_missions', 'room_catch_votes', 'room_ballots']) {
    const filter = table === 'rooms' ? `id=eq.${roomId}` : `room_id=eq.${roomId}`;
    channel.on('postgres_changes', { event: '*', schema: 'public', table, filter }, () => onChange(table));
  }
  channel.subscribe((status?: string) => {
    if (status === 'SUBSCRIBED') onSubscribed?.();
  });
  return () => {
    void client.removeChannel(channel);
  };
}

export function gameModeFromRoom(value: string | null | undefined): GameMode {
  return value === 'couple' ? 'couple' : 'group';
}

export async function updateSelf(
  client: LiveDb,
  playerId: string,
  patch: { score?: number; wants_finish?: boolean; done_count?: number; ready?: boolean },
): Promise<void> {
  const result = await client.from('room_players').update(patch).eq('id', playerId);
  if (result.error) throw new Error(result.error.message);
}

export async function callCouple(
  client: LiveDb,
  name: 'couple_challenge' | 'couple_verdict' | 'couple_complete',
  args: Record<string, string | boolean | number | null>,
): Promise<void> {
  const result = await client.rpc(name, args);
  if (result.error) throw new Error(result.error.message);
}

export interface BallotRow {
  room_id: string;
  voter_id: string;
  item_index: number;
  choice: string;
}

export async function listBallots(client: LiveDb, roomId: string): Promise<BallotRow[]> {
  try {
    return await fetchAllRoomRows<BallotRow>(client, 'room_ballots', 'room_id, voter_id, item_index, choice', roomId, [
      { column: 'item_index', ascending: true },
      { column: 'voter_id', ascending: true },
    ]);
  } catch {
    return [];
  }
}

export function ballotsFromRows(rows: BallotRow[], selfId: string): { voterId: string; itemIndex: number; choice: 'approved' | 'rejected' }[] {
  return rows.flatMap((row) => {
    if (row.choice !== 'approved' && row.choice !== 'rejected') return [];
    return [{ voterId: localPlayerId(row.voter_id, selfId), itemIndex: row.item_index, choice: row.choice }];
  });
}

export async function callRoom(
  client: LiveDb,
  name: 'set_vote_phase' | 'cast_ballot' | 'advance_vote' | 'approve_all_to_podium' | 'settle_couple_impossible',
  args: Record<string, string | boolean | number>,
): Promise<void> {
  const result = await client.rpc(name, args);
  if (result.error) throw new Error(result.error.message);
}

export function rpcMissing(error: DbError | null): boolean {
  if (!error) return false;
  return error.code === 'PGRST202' || error.code === '42883' || /could not find the function|schema cache|does not exist/i.test(error.message);
}

export interface MissionGaps {
  needs: string[];
  usedTemplates: string[];
  usedFamilies: string[];
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

/** Who still needs an active mission, without revealing anyone else's text. */
export async function roomMissionGaps(client: LiveDb, roomId: string): Promise<MissionGaps | 'missing'> {
  const result = await client.rpc('room_mission_gaps', { p_room_id: roomId });
  if (rpcMissing(result.error)) return 'missing';
  if (result.error) throw new Error(result.error.message);
  const data = (result.data ?? {}) as { needs?: unknown; usedTemplates?: unknown; usedFamilies?: unknown };
  return {
    needs: stringList(data.needs),
    usedTemplates: stringList(data.usedTemplates),
    usedFamilies: stringList(data.usedFamilies),
  };
}

export interface FillResult {
  inserted: string[];
  busy: string[];
}

/** Any seated phone can fill the gaps. A 1.0.9 database reports 'missing'. */
export async function fillRoomMissions(
  client: LiveDb,
  roomId: string,
  offers: Record<string, unknown>[],
): Promise<'missing' | FillResult> {
  // 1.0.12 P0: send mission_text as a JSON object (not a stringified string) so the RPC stores canonical JSON.
  const normalizedOffers = (offers ?? []).map((offer) => {
    let text: unknown = offer?.mission_text;
    if (typeof text === 'string') {
      try {
        text = JSON.parse(text);
        if (typeof text === 'string') text = JSON.parse(text);
      } catch {
        /* leave as-is; the server canonicalizes or keeps the raw text */
      }
    }
    return { ...offer, mission_text: text };
  });
  const result = await client.rpc('fill_room_missions', { p_room_id: roomId, p_offers: normalizedOffers });
  if (rpcMissing(result.error)) return 'missing';
  if (result.error) throw new Error(result.error.message);
  const data = (result.data ?? {}) as { inserted?: unknown; busy?: unknown };
  return { inserted: stringList(data.inserted), busy: stringList(data.busy) };
}

function normalizeOffers(offers: Record<string, unknown>[]): Record<string, unknown>[] {
  return (offers ?? []).map((offer) => {
    let text: unknown = offer?.mission_text;
    if (typeof text === 'string') {
      try {
        text = JSON.parse(text);
        if (typeof text === 'string') text = JSON.parse(text);
      } catch {
        /* leave as-is */
      }
    }
    return { ...offer, mission_text: text };
  });
}

export interface AtomicMissionResult {
  ok: boolean;
  idempotent: boolean;
  missionId: string;
  nextMission: MissionRecord | null;
  playerScore: number;
  doneCount: number;
  skipsUsed: number;
  scores: Array<{ playerId: string; score: number; doneCount: number; skipsUsed: number }>;
}

export async function resolveMissionAtomic(
  client: LiveDb,
  rpcName: 'complete_mission' | 'skip_mission' | 'report_impossible_mission',
  roomId: string,
  missionId: string,
  clientActionId: string,
  offers: Record<string, unknown>[],
  selfId: string,
): Promise<AtomicMissionResult | 'missing'> {
  const result = await client.rpc(rpcName, {
    p_room_id: roomId,
    p_mission_id: missionId,
    p_client_action_id: clientActionId,
    p_offers: normalizeOffers(offers),
  });
  if (rpcMissing(result.error)) return 'missing';
  if (result.error) throw new Error(result.error.message);
  const data = (result.data ?? {}) as {
    ok?: boolean;
    idempotent?: boolean;
    mission_id?: string;
    next_mission?: MissionRow | null;
    player_score?: number;
    done_count?: number;
    skips_used?: number;
    scores?: Array<{ player_id?: string; score?: number; done_count?: number; skips_used?: number }>;
  };
  const nextMission = data.next_mission ? recordFromRow(data.next_mission, selfId) : null;
  return {
    ok: Boolean(data.ok),
    idempotent: Boolean(data.idempotent),
    missionId: data.mission_id ?? missionId,
    nextMission,
    playerScore: Number(data.player_score ?? 0),
    doneCount: Number(data.done_count ?? 0),
    skipsUsed: Number(data.skips_used ?? 0),
    scores: Array.isArray(data.scores)
      ? data.scores.map((s) => ({
          playerId: localPlayerId(String(s.player_id ?? ''), selfId),
          score: Number(s.score ?? 0),
          doneCount: Number(s.done_count ?? 0),
          skipsUsed: Number(s.skips_used ?? 0),
        }))
      : [],
  };
}

export async function fetchRoomPodium(client: LiveDb, roomId: string, selfId: string): Promise<ServerPodium | null> {
  const result = await client.rpc('get_room_podium', { p_room_id: roomId });
  if (rpcMissing(result.error)) return null;
  if (result.error) throw new Error(result.error.message);
  const data = (result.data ?? {}) as {
    room_id?: string;
    room_status?: string;
    voting_phase?: string;
    game_mode?: string;
    standings?: Array<{
      player_id: string;
      name: string;
      avatar?: string;
      is_host?: boolean;
      approved?: number;
      skips?: number;
      caught?: number;
      catches?: number;
      misses?: number;
      score?: number;
      difficulties?: { easy?: number; medium?: number; hard?: number };
      rank?: number;
    }>;
    winner_ids?: string[];
    is_tie?: boolean;
  };
  if (!Array.isArray(data.standings)) return null;
  return {
    roomId: data.room_id ?? roomId,
    roomStatus: data.room_status ?? 'finished',
    votingPhase: data.voting_phase ?? 'podium',
    gameMode: gameModeFromRoom(data.game_mode),
    standings: data.standings.map((row) => ({
      playerId: localPlayerId(row.player_id, selfId),
      name: row.name,
      avatar: row.avatar,
      isHost: Boolean(row.is_host),
      approved: Number(row.approved ?? 0),
      skips: Number(row.skips ?? 0),
      caught: Number(row.caught ?? 0),
      catches: Number(row.catches ?? 0),
      misses: Number(row.misses ?? 0),
      score: Number(row.score ?? 0),
      difficulties: {
        easy: Number(row.difficulties?.easy ?? 0),
        medium: Number(row.difficulties?.medium ?? 0),
        hard: Number(row.difficulties?.hard ?? 0),
      },
      rank: Number(row.rank ?? 1),
    })),
    winnerIds: Array.isArray(data.winner_ids) ? data.winner_ids.map((id) => localPlayerId(id, selfId)) : [],
    isTie: Boolean(data.is_tie),
  };
}

export function spiceFromRoom(value: string): SpiceLevel {
  if (value === 'family' || value === 'bold' || value === 'friends') return value;
  return 'friends';
}
