import {
  DeleteCommand,
  GetCommand,
  TransactWriteCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import { ladderGameSk, ladderPlayerSk } from './keys.js';
import { ladderPairOpenGameDecrementTransactItem } from './pairHistory.js';
import type { LadderGameRecord } from './types.js';

/**
 * Remove LADDERGAME (and undo open-game counters) when an admin hard-deletes a game.
 * Settled links only need the row deleted; unsettled links mirror settlement counter decrements.
 */
export async function purgeLadderIndexesForAdminDeletedGame(
  client: DynamoDBDocumentClient,
  tableName: string,
  ladderId: string,
  gameId: string,
  seatPlayerIds: string[],
): Promise<{ ladderGameRemoved: boolean }> {
  const lgKey = { pk: 'LADDERGAME', sk: ladderGameSk(ladderId, gameId) };
  const lgRow = await client.send(new GetCommand({
    TableName: tableName,
    Key: lgKey,
  }));
  if (lgRow.Item === undefined) {
    return { ladderGameRemoved: false };
  }

  const lg = lgRow.Item as LadderGameRecord;
  const unsettled = lg.settled !== true;
  const p0 = seatPlayerIds[0];
  const p1 = seatPlayerIds[1];

  if (unsettled && p0 !== undefined && p1 !== undefined) {
    await Promise.all([p0, p1].map((userid) =>
      client.send(new UpdateCommand({
        TableName: tableName,
        Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(ladderId, userid) },
        UpdateExpression: 'ADD activeLadderGameCount :neg',
        ConditionExpression: 'activeLadderGameCount > :zero',
        ExpressionAttributeValues: { ':neg': -1, ':zero': 0 },
      })).catch(() => undefined),
    ));

    if (lg.defenderId !== undefined && lg.defenseSlotKind !== undefined) {
      const isImmediate = lg.defenseSlotKind === 'immediate_below';
      const names: Record<string, string> = {};
      const attr = isImmediate ? 'incomingImmediateGames' : 'incomingGeneralGames';
      names['#slot'] = attr;
      await client.send(new UpdateCommand({
        TableName: tableName,
        Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(ladderId, lg.defenderId) },
        UpdateExpression: 'ADD #slot :neg',
        ConditionExpression: '#slot > :zero',
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: { ':neg': -1, ':zero': 0 },
      })).catch(() => undefined);
    }

    try {
      await client.send(new TransactWriteCommand({
        TransactItems: [
          ladderPairOpenGameDecrementTransactItem(tableName, ladderId, p0, p1),
        ],
      }));
    } catch {
      // Pair open count may already be zero after partial failures.
    }
  }

  await client.send(new DeleteCommand({
    TableName: tableName,
    Key: lgKey,
  }));

  return { ladderGameRemoved: true };
}