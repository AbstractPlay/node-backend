import {
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../ddb.js';
import { isOgsLadderRankMode } from './ladderRankMode.js';
import { ladderPlayerSk } from './keys.js';
import { appendLadderEvent } from './ladderEventLog.js';
import { queryLadderPlayers } from './ladderStore.js';
import {
  activeMembers,
  assignInitialRanksFromGlicko,
  memberRankStates,
  sortByStoredRank,
  usesIntegerRankLadder,
} from './rankBoard.js';
import { compactRanksAfterRemoval } from './ogsRankSettlement.js';
import type { LadderPlayerRecord, LadderRecord, LadderRankChangeRecord } from './types.js';

const TABLE = () => process.env.ABSTRACT_PLAY_TABLE!;

export function ogsJoinRank(
  ladder: LadderRecord,
  activeCountAfterJoin: number,
): number | undefined {
  if (!isOgsLadderRankMode() || !usesIntegerRankLadder(ladder)) {
    return undefined;
  }
  return activeCountAfterJoin;
}

export async function ogsSeedRanksOnActivation(
  ladderId: string,
  previousEverActivated: boolean,
  everActivatedNow: boolean,
): Promise<void> {
  if (!isOgsLadderRankMode() || previousEverActivated || !everActivatedNow) {
    return;
  }
  const members = activeMembers(await queryLadderPlayers(ladderId));
  const rankMap = assignInitialRanksFromGlicko(members);
  const at = Date.now();
  const transactItems = [...rankMap.entries()].map(([userid, rank]) => ({
    Update: {
      TableName: TABLE(),
      Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(ladderId, userid) },
      UpdateExpression: 'SET #r = :r',
      ExpressionAttributeNames: { '#r': 'rank' },
      ExpressionAttributeValues: { ':r': rank },
    },
  }));
  if (transactItems.length > 0) {
    await ddbDocClient.send(new TransactWriteCommand({ TransactItems: transactItems }));
  }
  await appendLadderEvent(ddbDocClient, TABLE(), {
    ladderId,
    at,
    kind: 'activated',
    subjectUserid: ladderId,
    activeMemberCountAtEvent: members.length,
  });
}

export async function ogsApplyLeaveCompaction(
  ladderId: string,
  leaving: LadderPlayerRecord,
  membersBeforeLeave: LadderPlayerRecord[],
  activeMemberCountAfter: number,
): Promise<void> {
  if (!isOgsLadderRankMode()) {
    return;
  }
  if (leaving.rank === undefined) {
    return;
  }
  const members = activeMembers(membersBeforeLeave);
  const { rankChanges, next } = compactRanksAfterRemoval(memberRankStates(members), leaving.userid);
  const at = Date.now();
  const transactItems = next.map((m) => ({
    Update: {
      TableName: TABLE(),
      Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(ladderId, m.userid) },
      UpdateExpression: 'SET #r = :r',
      ExpressionAttributeNames: { '#r': 'rank' },
      ExpressionAttributeValues: { ':r': m.rank },
    },
  }));
  if (transactItems.length > 0) {
    await ddbDocClient.send(new TransactWriteCommand({ TransactItems: transactItems }));
  }
  await appendLadderEvent(ddbDocClient, TABLE(), {
    ladderId,
    at,
    kind: 'leave',
    subjectUserid: leaving.userid,
    activeMemberCountAtEvent: activeMemberCountAfter,
    rankChanges,
  });
}

export async function ogsSetJoinRank(
  ladderId: string,
  userid: string,
  rank: number,
): Promise<void> {
  await ddbDocClient.send(new UpdateCommand({
    TableName: TABLE(),
    Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(ladderId, userid) },
    UpdateExpression: 'SET #r = :r',
    ExpressionAttributeNames: { '#r': 'rank' },
    ExpressionAttributeValues: { ':r': rank },
  }));
}

export async function ogsAppendJoinEvent(
  ladderId: string,
  userid: string,
  activeMemberCount: number,
): Promise<void> {
  if (!isOgsLadderRankMode()) {
    return;
  }
  await appendLadderEvent(ddbDocClient, TABLE(), {
    ladderId,
    at: Date.now(),
    kind: 'join',
    subjectUserid: userid,
    activeMemberCountAtEvent: activeMemberCount,
  });
}

export type OgsBootResult = {
  rankChanges: LadderRankChangeRecord[];
  remainingActiveCount: number;
};

/** Compact ranks and mark users left; caller updates LADDER counts separately. */
export function ogsPlanBootUsers(
  members: LadderPlayerRecord[],
  userids: string[],
): {
  rankChanges: LadderRankChangeRecord[];
  rankUpdates: { userid: string; rank: number }[];
  booted: string[];
} {
  let states = memberRankStates(members);
  const allChanges: LadderRankChangeRecord[] = [];
  for (const userid of userids) {
    const { rankChanges, next } = compactRanksAfterRemoval(states, userid);
    allChanges.push(...rankChanges);
    states = next;
  }
  return {
    rankChanges: allChanges,
    rankUpdates: states,
    booted: userids,
  };
}

export function ogsActiveCountAfterBoot(
  members: LadderPlayerRecord[],
  bootedUserids: string[],
): number {
  return activeMembers(members).filter((m) => !bootedUserids.includes(m.userid)).length;
}

export async function ogsAppendBootEvents(
  ladderId: string,
  booted: string[],
  rankChanges: LadderRankChangeRecord[],
  activeMemberCount: number,
  gameId: string,
  reason: string,
): Promise<void> {
  const at = Date.now();
  for (const subjectUserid of booted) {
    await appendLadderEvent(ddbDocClient, TABLE(), {
      ladderId,
      at,
      kind: 'boot',
      subjectUserid,
      activeMemberCountAtEvent: activeMemberCount,
      rankChanges,
      gameId,
      reason,
    });
  }
}

export function ogsBoardSort(members: LadderPlayerRecord[]): LadderPlayerRecord[] {
  if (members.every((m) => m.rank !== undefined)) {
    return sortByStoredRank(members);
  }
  return members;
}