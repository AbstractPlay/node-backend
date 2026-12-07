import type { LadderPlayerRecord, LadderRecord } from './types.js';
import {
  activeMembers,
  assignInitialRanksFromGlicko,
  usesIntegerRankLadder,
} from './rankBoard.js';

export type OgsLadderMigratePlan = {
  ladderId: string;
  status: LadderRecord['status'];
  ladderGamesDeleted: number;
  gamesDetached: number;
  poolRowsDeleted: number;
  pairRowsDeleted: number;
  playersRanked: number;
  playersCleared: number;
  activeMemberCount: number;
};

export function planOgsPlayerRanks(
  ladder: Pick<LadderRecord, 'status' | 'everActivated'>,
  players: LadderPlayerRecord[],
): Map<string, number> | undefined {
  if (!usesIntegerRankLadder(ladder)) {
    return undefined;
  }
  const members = activeMembers(players);
  if (members.length === 0) {
    return new Map();
  }
  return assignInitialRanksFromGlicko(members);
}

export function buildOgsMigratePlan(
  ladder: LadderRecord,
  players: LadderPlayerRecord[],
  ladderGameCount: number,
  poolCount: number,
  pairCount: number,
  gamesToDetach: number,
): OgsLadderMigratePlan {
  const rankMap = planOgsPlayerRanks(ladder, players);
  const active = activeMembers(players);
  return {
    ladderId: ladder.id,
    status: ladder.status,
    ladderGamesDeleted: ladderGameCount,
    gamesDetached: gamesToDetach,
    poolRowsDeleted: poolCount,
    pairRowsDeleted: pairCount,
    playersRanked: rankMap?.size ?? 0,
    playersCleared: players.filter((p) => p.membershipStatus === 'left').length,
    activeMemberCount: active.length,
  };
}