import { GetCommand, UpdateCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

export function correspondenceGameSk(metaGame: string, leg: 0 | 1, gameId: string): string {
  return `${metaGame}#${leg}#${gameId}`;
}

export type ResolvedLadderGameRow =
  | { leg: 0 | 1; hasLadderTag: boolean }
  | { absent: true };

export async function resolveGameRowForLadderLink(
  client: DynamoDBDocumentClient,
  tableName: string,
  metaGame: string,
  gameId: string,
): Promise<ResolvedLadderGameRow> {
  for (const leg of [0, 1] as const) {
    const result = await client.send(new GetCommand({
      TableName: tableName,
      Key: { pk: 'GAME', sk: correspondenceGameSk(metaGame, leg, gameId) },
      ProjectionExpression: 'ladderId',
    }));
    if (result.Item !== undefined) {
      return {
        leg,
        hasLadderTag: result.Item.ladderId !== undefined,
      };
    }
  }
  return { absent: true };
}

export type LadderLinkMigrateTally = {
  /** In-progress game still at metaGame#0# with ladder tags */
  gamesDetachedActive: number;
  /** Completed game at metaGame#1# with ladder tags */
  gamesDetachedCompleted: number;
  /** GAME exists but ladderId already cleared */
  gamesAlreadyUntagged: number;
  /** No GAME row at #0# or #1# — real index/orphan problem */
  orphanGameIds: string[];
};

export function tallyLadderLinkResolution(
  tally: LadderLinkMigrateTally,
  resolution: ResolvedLadderGameRow,
  gameId: string,
): void {
  if ('absent' in resolution && resolution.absent) {
    tally.orphanGameIds.push(gameId);
    return;
  }
  if (!('leg' in resolution)) {
    return;
  }
  if (!resolution.hasLadderTag) {
    tally.gamesAlreadyUntagged += 1;
    return;
  }
  if (resolution.leg === 0) {
    tally.gamesDetachedActive += 1;
  } else {
    tally.gamesDetachedCompleted += 1;
  }
}

export function emptyLadderLinkMigrateTally(): LadderLinkMigrateTally {
  return {
    gamesDetachedActive: 0,
    gamesDetachedCompleted: 0,
    gamesAlreadyUntagged: 0,
    orphanGameIds: [],
  };
}

export async function detachLadderTagsFromGameRow(
  client: DynamoDBDocumentClient,
  tableName: string,
  metaGame: string,
  gameId: string,
): Promise<boolean> {
  const resolution = await resolveGameRowForLadderLink(client, tableName, metaGame, gameId);
  if ('absent' in resolution && resolution.absent) {
    return false;
  }
  if (!('leg' in resolution) || !resolution.hasLadderTag) {
    return 'leg' in resolution;
  }
  await client.send(new UpdateCommand({
    TableName: tableName,
    Key: {
      pk: 'GAME',
      sk: correspondenceGameSk(metaGame, resolution.leg, gameId),
    },
    UpdateExpression: 'REMOVE ladderId, ladderSeries',
    ConditionExpression: 'attribute_exists(pk)',
  }));
  return true;
}