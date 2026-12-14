import type { LadderPlayerRecord, LadderRecord } from './types.js';

export function activeMembers(players: LadderPlayerRecord[]): LadderPlayerRecord[] {
  return players.filter((p) => p.membershipStatus === 'active');
}

export function usesIntegerRankLadder(ladder: Pick<LadderRecord, 'status' | 'everActivated'>): boolean {
  return ladder.everActivated || ladder.status === 'active' || ladder.status === 'suspended';
}

/** Forming preview order: Glicko low desc, joinedAt asc. */
export function sortFormingPreview(members: LadderPlayerRecord[]): LadderPlayerRecord[] {
  return [...members].sort((a, b) => {
    const ra = a.startingRatingLow ?? 0;
    const rb = b.startingRatingLow ?? 0;
    if (rb !== ra) {
      return rb - ra;
    }
    return a.joinedAt - b.joinedAt;
  });
}

export function sortByStoredRank(members: LadderPlayerRecord[]): LadderPlayerRecord[] {
  return [...members].sort((a, b) => {
    const ra = a.rank ?? 999_999;
    const rb = b.rank ?? 999_999;
    if (ra !== rb) {
      return ra - rb;
    }
    return a.userid.localeCompare(b.userid);
  });
}

export function assignInitialRanksFromGlicko(
  members: LadderPlayerRecord[],
): Map<string, number> {
  const sorted = sortFormingPreview(members);
  const ranks = new Map<string, number>();
  for (let i = 0; i < sorted.length; i++) {
    ranks.set(sorted[i]!.userid, i + 1);
  }
  return ranks;
}

export function memberRankStates(members: LadderPlayerRecord[]): { userid: string; rank: number }[] {
  return members
    .filter((m) => m.rank !== undefined)
    .map((m) => ({ userid: m.userid, rank: m.rank! }));
}

/** Display rank for hub + dashboard (stored rank or forming preview; never points). */
export function displayRankForActiveMember(
  ladder: Pick<LadderRecord, 'status' | 'everActivated'>,
  players: LadderPlayerRecord[],
  userid: string,
): number | undefined {
  const row = players.find((p) => p.userid === userid);
  if (row === undefined || row.membershipStatus !== 'active') {
    return undefined;
  }
  if (row.rank !== undefined) {
    return row.rank;
  }
  if (!usesIntegerRankLadder(ladder)) {
    const preview = sortFormingPreview(activeMembers(players));
    const index = preview.findIndex((m) => m.userid === userid);
    return index >= 0 ? index + 1 : undefined;
  }
  return undefined;
}