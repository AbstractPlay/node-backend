export type LadderRankChange = {
  userid: string;
  rankBefore: number;
  rankAfter: number;
};

export type MemberRankState = {
  userid: string;
  rank: number;
};

/**
 * OGS async leapfrog at game end using live integer ranks (lower rank # = higher on ladder).
 * Challenger below defender: challengerRank > defenderRank numerically.
 */
export function computeOgsRankSettlement(
  members: MemberRankState[],
  winnerId: string,
  loserId: string,
): { rankChanges: LadderRankChange[]; next: MemberRankState[] } {
  const byUser = new Map(members.map((m) => [m.userid, m.rank]));
  const rW = byUser.get(winnerId);
  const rL = byUser.get(loserId);
  if (rW === undefined || rL === undefined) {
    return { rankChanges: [], next: members };
  }
  if (rW <= rL) {
    return { rankChanges: [], next: members };
  }

  const next = new Map(byUser);
  const changes: LadderRankChange[] = [];

  const record = (userid: string, before: number, after: number) => {
    if (before !== after) {
      changes.push({ userid, rankBefore: before, rankAfter: after });
    }
    next.set(userid, after);
  };

  for (const [userid, rank] of byUser) {
    if (userid === winnerId) {
      continue;
    }
    if (rank >= rL && rank < rW) {
      record(userid, rank, rank + 1);
    }
  }
  record(winnerId, rW, rL);

  const nextList = [...next.entries()]
    .map(([userid, rank]) => ({ userid, rank }))
    .sort((a, b) => a.rank - b.rank);
  return { rankChanges: changes, next: nextList };
}

/** Compact ranks after removing `removedRank` (leave/boot). */
export function compactRanksAfterRemoval(
  members: MemberRankState[],
  removedUserid: string,
): { rankChanges: LadderRankChange[]; next: MemberRankState[] } {
  const removed = members.find((m) => m.userid === removedUserid);
  if (removed === undefined) {
    return { rankChanges: [], next: members.filter((m) => m.userid !== removedUserid) };
  }
  const removedRank = removed.rank;
  const changes: LadderRankChange[] = [];
  const next: MemberRankState[] = [];
  for (const m of members) {
    if (m.userid === removedUserid) {
      continue;
    }
    let after = m.rank;
    if (m.rank > removedRank) {
      after = m.rank - 1;
    }
    if (after !== m.rank) {
      changes.push({ userid: m.userid, rankBefore: m.rank, rankAfter: after });
    }
    next.push({ userid: m.userid, rank: after });
  }
  return { rankChanges: changes, next: next.sort((a, b) => a.rank - b.rank) };
}

export type DefenseStreakDelta = {
  winnerId?: string;
  loserId?: string;
  winnerStreakAfter?: number;
  loserStreakAfter?: number;
};

/** Ranks at game end, before leapfrog (for streak rules). */
export function computeDefenseStreakDelta(
  winnerId: string,
  loserId: string,
  winnerRank: number,
  loserRank: number,
  winnerStreakBefore: number,
  loserStreakBefore: number,
): DefenseStreakDelta {
  let winnerAfter = winnerStreakBefore;
  let loserAfter = loserStreakBefore;
  if (winnerRank < loserRank) {
    winnerAfter = winnerStreakBefore + 1;
  }
  if (loserRank < winnerRank) {
    loserAfter = 0;
  }
  return {
    winnerId,
    loserId,
    winnerStreakAfter: winnerAfter,
    loserStreakAfter: loserAfter,
  };
}