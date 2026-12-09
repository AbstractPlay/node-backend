import { BatchGetCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { ladderPairSk } from './pairHistory.js';
import type { LadderBoardEntry } from './types.js';

const BATCH_SIZE = 100;

/** Open unsettled ladder games between viewer and each opponent (from `LADDERPAIR.openLadderGameCount`). */
export async function batchOpenLadderGamesBetweenViewerAndOpponents(
  client: DynamoDBDocumentClient,
  tableName: string,
  ladderId: string,
  viewerUserId: string,
  opponentIds: string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (opponentIds.length === 0) {
    return counts;
  }
  for (let i = 0; i < opponentIds.length; i += BATCH_SIZE) {
    const chunk = opponentIds.slice(i, i + BATCH_SIZE);
    const skToOpponent = new Map<string, string>();
    const keys = chunk.map((opponentId) => {
      const sk = ladderPairSk(ladderId, viewerUserId, opponentId);
      skToOpponent.set(sk, opponentId);
      return { pk: 'LADDERPAIR', sk };
    });
    const result = await client.send(new BatchGetCommand({
      RequestItems: {
        [tableName]: {
          Keys: keys,
          ProjectionExpression: 'sk, openLadderGameCount',
        },
      },
    }));
    const items = result.Responses?.[tableName] ?? [];
    for (const item of items) {
      const sk = item.sk as string;
      const opponentId = skToOpponent.get(sk);
      if (opponentId === undefined) {
        continue;
      }
      const raw = item.openLadderGameCount;
      const open = typeof raw === 'number' && raw > 0 ? raw : 0;
      if (open > 0) {
        counts.set(opponentId, open);
      }
    }
  }
  return counts;
}

export function ogsBoardBlockOpenGamesBetweenViewer(
  board: LadderBoardEntry[],
  viewerUserId: string,
  openByOpponentId: Map<string, number>,
): LadderBoardEntry[] {
  return board.map((row) => {
    if (row.userid === viewerUserId || row.canChallenge !== true) {
      return row;
    }
    if ((openByOpponentId.get(row.userid) ?? 0) > 0) {
      return {
        ...row,
        canChallenge: false,
        challengeBlockReason: 'open_ladder_game_between_players',
      };
    }
    return row;
  });
}