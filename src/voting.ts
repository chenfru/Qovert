import type { CompletionAlert, MissionRecord, Player, VoteResult } from './types';

export type VotePhase = 'idle' | 'summary' | 'voting' | 'podium';

export function votePhaseFrom(value: string | null | undefined): VotePhase {
  if (value === 'summary' || value === 'voting' || value === 'podium') return value;
  return 'idle';
}
export type BallotChoice = 'approved' | 'rejected';

export interface Ballot {
  voterId: string;
  itemIndex: number;
  choice: BallotChoice;
}

/** Completed and impossible missions, in the same order every phone and the database use. */
export function votingItems(records: MissionRecord[]): MissionRecord[] {
  return records
    .filter((record) => record.status === 'completed' || record.status === 'impossible')
    .slice()
    .sort(
      (a, b) =>
        (a.resolvedAt ?? Number.POSITIVE_INFINITY) - (b.resolvedAt ?? Number.POSITIVE_INFINITY) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
}

/** Everyone seated votes EXCEPT the mission owner (N - 1 eligible voters). */
export function votersForItem(players: Player[], item: MissionRecord | undefined): string[] {
  const seated = seatedIds(players);
  if (!item) return seated;
  return seated.filter((id) => id !== item.playerId);
}

export function seatedIds(players: Player[]): string[] {
  return players.filter((player) => player.joined && !player.left).map((player) => player.id);
}

export function everyoneVoted(playerIds: string[], ballots: Ballot[], index: number): boolean {
  if (!playerIds.length) return false;
  const voted = new Set(ballots.filter((ballot) => ballot.itemIndex === index).map((ballot) => ballot.voterId));
  return playerIds.every((id) => voted.has(id));
}

export function decisionFor(ballots: Ballot[], index: number): VoteResult | null {
  const rows = ballots.filter((ballot) => ballot.itemIndex === index);
  if (!rows.length) return null;
  const approves = rows.filter((ballot) => ballot.choice === 'approved').length;
  return approves > rows.length - approves ? 'approved' : 'rejected';
}

/** Writes settled ballots onto missions. `decidedThrough` is the first index that is still open. */
export function applySettledVotes(records: MissionRecord[], ballots: Ballot[], decidedThrough: number): MissionRecord[] {
  const items = votingItems(records);
  const results = new Map<string, VoteResult>();
  items.forEach((item, index) => {
    if (index >= decidedThrough) return;
    if (item.status === 'impossible') {
      if (item.voteResult === 'voided' || item.voteResult === 'rejected') {
        results.set(item.id, item.voteResult);
        return;
      }
      const dissent = ballots.some((ballot) => ballot.itemIndex === index && ballot.voterId !== item.playerId && ballot.choice === 'rejected');
      results.set(item.id, dissent ? 'rejected' : 'voided');
      return;
    }
    const eligibleBallots = ballots.filter((ballot) => ballot.voterId !== item.playerId);
    const result = decisionFor(eligibleBallots, index);
    if (result) results.set(item.id, result);
  });
  if (!results.size) return records;
  return records.map((record) => {
    const result = results.get(record.id);
    return result ? { ...record, voteResult: result } : record;
  });
}

export function remoteCompletionAlerts(
  previous: Player[],
  next: Player[],
  couple: boolean,
  screen: string,
  alerts: CompletionAlert[],
): CompletionAlert[] {
  if (screen !== 'game') return alerts;
  void couple;
  const added: CompletionAlert[] = [];
  for (const player of next) {
    if (player.isYou) continue;
    const before = previous.find((item) => item.id === player.id)?.doneCount ?? 0;
    const after = player.doneCount ?? 0;
    if (after > before) added.push({ source: 'remote', missionId: `done-${player.id}-${after}` });
  }
  return added.length ? [...alerts, ...added] : alerts;
}
