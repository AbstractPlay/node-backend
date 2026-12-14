import { QueryCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { formatLadderDisplayName } from './displayName.js';
import { getLadderPlayer, getLadderRecord, queryLadderPlayers } from './ladderStore.js';
import { ladderByUserPk } from './keys.js';
import { displayRankForActiveMember } from './rankBoard.js';
import type { LadderRecord } from './types.js';

export type DashboardLadderMembership = {
  ladderId: string;
  displayName: string;
  metaGame: string;
  variants: string[];
  rank: number;
  activeLadderGameCount: number;
  ladderStatus: LadderRecord['status'];
};

async function listLadderIdsForUser(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
): Promise<string[]> {
  const ids: string[] = [];
  let lastKey: Record<string, unknown> | undefined;
  do {
    const result = await client.send(new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: '#pk = :pk',
      ExpressionAttributeNames: { '#pk': 'pk' },
      ExpressionAttributeValues: { ':pk': ladderByUserPk(userId) },
      ExclusiveStartKey: lastKey,
    }));
    for (const row of result.Items ?? []) {
      const ladderId = String(row.ladderId ?? row.sk ?? '');
      if (ladderId.length > 0) {
        ids.push(ladderId);
      }
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  return ids;
}

export async function resolveLadderMembershipsForDashboard(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
): Promise<DashboardLadderMembership[]> {
  const ladderIds = await listLadderIdsForUser(client, tableName, userId);
  if (ladderIds.length === 0) {
    return [];
  }
  const memberships: DashboardLadderMembership[] = [];
  for (const ladderId of ladderIds) {
    const [ladder, player] = await Promise.all([
      getLadderRecord(ladderId),
      getLadderPlayer(ladderId, userId),
    ]);
    if (ladder === undefined || player === undefined || player.membershipStatus !== 'active') {
      continue;
    }
    const allPlayers = await queryLadderPlayers(ladderId);
    const rank = displayRankForActiveMember(ladder, allPlayers, userId) ?? 0;
    memberships.push({
      ladderId,
      displayName: formatLadderDisplayName(ladder.metaGame, ladder.variants),
      metaGame: ladder.metaGame,
      variants: [...ladder.variants],
      rank,
      activeLadderGameCount: player.activeLadderGameCount ?? 0,
      ladderStatus: ladder.status,
    });
  }
  return memberships;
}

export function filterCurrentLadderGames<T extends { ladderId?: string }>(games: T[]): T[] {
  return games.filter(g => g.ladderId !== undefined && g.ladderId !== '');
}