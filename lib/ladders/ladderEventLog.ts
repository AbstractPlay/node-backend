import { PutCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { LadderEventKind, LadderRankChangeRecord } from './types.js';

export function ladderEventSk(
  ladderId: string,
  at: number,
  kind: LadderEventKind,
  subjectUserid: string,
): string {
  return `${ladderId}#${at}#${kind}#${subjectUserid}`;
}

export async function appendLadderEvent(
  client: DynamoDBDocumentClient,
  tableName: string,
  params: {
    ladderId: string;
    at: number;
    kind: LadderEventKind;
    subjectUserid: string;
    displayName?: string;
    activeMemberCountAtEvent: number;
    rankChanges?: LadderRankChangeRecord[];
    gameId?: string;
    reason?: string;
  },
): Promise<void> {
  await client.send(new PutCommand({
    TableName: tableName,
    Item: {
      pk: 'LADDEREVENT',
      sk: ladderEventSk(params.ladderId, params.at, params.kind, params.subjectUserid),
      ladderId: params.ladderId,
      at: params.at,
      kind: params.kind,
      subjectUserid: params.subjectUserid,
      ...(params.displayName !== undefined ? { displayName: params.displayName } : {}),
      activeMemberCountAtEvent: params.activeMemberCountAtEvent,
      ...(params.rankChanges !== undefined && params.rankChanges.length > 0
        ? { rankChanges: params.rankChanges }
        : {}),
      ...(params.gameId !== undefined ? { gameId: params.gameId } : {}),
      ...(params.reason !== undefined ? { reason: params.reason } : {}),
    },
  }));
}