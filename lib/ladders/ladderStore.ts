import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddbDocClient } from '../ddb.js';
import { formatLadderDisplayName } from './displayName.js';
import {
  displayRankForActiveMember,
  sortByStoredRank,
  sortFormingPreview,
  usesIntegerRankLadder,
} from './rankBoard.js';
import { canChallengeOpponentOgs } from './ogsEligibility.js';
import type {
  LadderBoardEntry,
  LadderPlayerRecord,
  LadderRecord,
  LadderSeriesRecord,
  LadderViewerInfo,
} from './types.js';
import { ladderPlayerSk, ladderSeriesSk } from './keys.js';
import { normalizeLadderPlayerRecord } from './normalizePlayerRecord.js';

const TABLE = () => process.env.ABSTRACT_PLAY_TABLE!;

export async function getLadderRecord(ladderId: string): Promise<LadderRecord | undefined> {
  const result = await ddbDocClient.send(new GetCommand({
    TableName: TABLE(),
    Key: { pk: 'LADDER', sk: ladderId },
  }));
  return result.Item as LadderRecord | undefined;
}

export async function getLadderSeriesByKey(seriesSk: string): Promise<LadderSeriesRecord | undefined> {
  const result = await ddbDocClient.send(new GetCommand({
    TableName: TABLE(),
    Key: { pk: 'LADDERSERIES', sk: seriesSk },
  }));
  return result.Item as LadderSeriesRecord | undefined;
}

export async function queryLadderPlayers(ladderId: string): Promise<LadderPlayerRecord[]> {
  const items: LadderPlayerRecord[] = [];
  let lastKey: Record<string, unknown> | undefined;
  do {
    const result = await ddbDocClient.send(new QueryCommand({
      TableName: TABLE(),
      KeyConditionExpression: '#pk = :pk AND begins_with(#sk, :sk)',
      ExpressionAttributeNames: { '#pk': 'pk', '#sk': 'sk' },
      ExpressionAttributeValues: { ':pk': 'LADDERPLAYER', ':sk': `${ladderId}#` },
      ExclusiveStartKey: lastKey,
    }));
    if (result.Items) {
      for (const raw of result.Items as LadderPlayerRecord[]) {
        items.push(normalizeLadderPlayerRecord(raw));
      }
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  return items;
}

export async function getLadderPlayer(
  ladderId: string,
  userid: string,
): Promise<LadderPlayerRecord | undefined> {
  const result = await ddbDocClient.send(new GetCommand({
    TableName: TABLE(),
    Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(ladderId, userid) },
  }));
  const item = result.Item as LadderPlayerRecord | undefined;
  return item === undefined ? undefined : normalizeLadderPlayerRecord(item);
}

export async function listAllLadders(): Promise<LadderRecord[]> {
  const items: LadderRecord[] = [];
  let lastKey: Record<string, unknown> | undefined;
  do {
    const result = await ddbDocClient.send(new QueryCommand({
      TableName: TABLE(),
      KeyConditionExpression: '#pk = :pk',
      ExpressionAttributeNames: { '#pk': 'pk' },
      ExpressionAttributeValues: { ':pk': 'LADDER' },
      ExclusiveStartKey: lastKey,
    }));
    if (result.Items) {
      items.push(...result.Items as LadderRecord[]);
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  return items;
}

export function buildLadderBoard(
  players: LadderPlayerRecord[],
  maxRows = 500,
  opts?: { ladder?: LadderRecord; viewer?: LadderPlayerRecord },
): LadderBoardEntry[] {
  if (opts?.ladder === undefined) {
    return [];
  }
  return buildRankLadderBoard(players, opts.ladder, opts.viewer, maxRows);
}

function buildRankLadderBoard(
  players: LadderPlayerRecord[],
  ladder: LadderRecord,
  viewer: LadderPlayerRecord | undefined,
  maxRows = 500,
): LadderBoardEntry[] {
  const active = players.filter((p) => p.membershipStatus === 'active');
  const sorted = usesIntegerRankLadder(ladder)
    ? sortByStoredRank(active)
    : sortFormingPreview(active);
  return sorted.slice(0, maxRows).map((p, index) => {
    const rank = p.rank ?? index + 1;
    let canChallenge: boolean | undefined;
    let challengeBlockReason: string | undefined;
    if (
      viewer !== undefined
      && viewer.membershipStatus === 'active'
      && viewer.userid !== p.userid
    ) {
      const block = canChallengeOpponentOgs(ladder, viewer, p);
      canChallenge = block === null;
      challengeBlockReason = block ?? undefined;
    }
    return {
      userid: p.userid,
      points: p.points,
      rank,
      activeLadderGameCount: p.activeLadderGameCount ?? 0,
      defenseStreak: p.defenseStreak,
      canChallenge,
      challengeBlockReason,
    };
  });
}

export function buildLadderViewer(
  players: LadderPlayerRecord[],
  viewerUserId: string | undefined,
  ladder?: LadderRecord,
): LadderViewerInfo | undefined {
  if (viewerUserId === undefined) {
    return undefined;
  }
  const row = players.find((p) => p.userid === viewerUserId);
  if (row === undefined) {
    return undefined;
  }
  const rank = ladder !== undefined && row.membershipStatus === 'active'
    ? displayRankForActiveMember(ladder, players, viewerUserId)
    : row.membershipStatus === 'active'
      ? row.rank
      : undefined;
  return {
    membershipStatus: row.membershipStatus,
    points: row.points,
    rank,
    defenseStreak: row.defenseStreak,
    incomingImmediateGames: row.incomingImmediateGames,
    incomingGeneralGames: row.incomingGeneralGames,
  };
}

export function ladderToListItem(ladder: LadderRecord) {
  return {
    ladderId: ladder.id,
    displayName: formatLadderDisplayName(ladder.metaGame, ladder.variants),
    metaGame: ladder.metaGame,
    variants: ladder.variants,
    status: ladder.status,
    activeMemberCount: ladder.activeMemberCount,
    minActiveMembers: ladder.minActiveMembers,
    seriesKey: ladderSeriesSk(ladder.metaGame, ladder.variants),
    activeMemberIds: ladder.activeMemberIds ?? [],
  };
}