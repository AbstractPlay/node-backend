import {
  GetCommand,
  QueryCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import { tournamentSeriesCounterSk } from './matchLegs.js';

export type OpenSignupTournament = {
  id: string;
  metaGame: string;
  variants: string[];
  matchLegs?: 1 | 2;
  number: number;
  started: boolean;
  dateEnded?: number;
  nextid?: string;
};

function isSignupRow(row: OpenSignupTournament): boolean {
  return row.started !== true && row.dateEnded === undefined;
}

function seriesKeyFor(row: Pick<OpenSignupTournament, 'metaGame' | 'variants' | 'matchLegs'>): string {
  return tournamentSeriesCounterSk(row.metaGame, row.variants ?? [], row.matchLegs);
}

function variantsMatch(a: string[], b: string[]): boolean {
  const sa = [...a].sort().join('|');
  const sb = [...b].sort().join('|');
  return sa === sb;
}

function sameSeries(a: OpenSignupTournament, b: OpenSignupTournament): boolean {
  return a.metaGame === b.metaGame
    && variantsMatch(a.variants ?? [], b.variants ?? [])
    && seriesKeyFor(a) === seriesKeyFor(b);
}

export async function loadTournamentRow(
  client: DynamoDBDocumentClient,
  tableName: string,
  tournamentId: string,
): Promise<OpenSignupTournament | undefined> {
  const data = await client.send(new GetCommand({
    TableName: tableName,
    Key: { pk: 'TOURNAMENT', sk: tournamentId },
  }));
  if (data.Item === undefined) {
    return undefined;
  }
  return data.Item as OpenSignupTournament;
}

/** Open registration row for the series containing `tournamentId`. */
export async function resolveOpenSignupTournament(
  client: DynamoDBDocumentClient,
  tableName: string,
  tournamentId: string,
): Promise<OpenSignupTournament | undefined> {
  const row = await loadTournamentRow(client, tableName, tournamentId);
  if (row === undefined) {
    return undefined;
  }
  if (isSignupRow(row)) {
    return row;
  }
  if (row.started === true && row.nextid !== undefined) {
    const next = await loadTournamentRow(client, tableName, row.nextid);
    if (next !== undefined && isSignupRow(next) && sameSeries(row, next)) {
      return next;
    }
  }
  const seriesKey = seriesKeyFor(row);
  return resolveOpenSignupForSeriesKey(client, tableName, seriesKey);
}

export async function resolveOpenSignupForSeriesKey(
  client: DynamoDBDocumentClient,
  tableName: string,
  seriesKey: string,
): Promise<OpenSignupTournament | undefined> {
  const items: OpenSignupTournament[] = [];
  let lastKey: Record<string, unknown> | undefined;
  do {
    const result = await client.send(new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: '#pk = :pk',
      ExpressionAttributeNames: { '#pk': 'pk' },
      ExpressionAttributeValues: { ':pk': 'TOURNAMENT' },
      ExclusiveStartKey: lastKey,
    }));
    for (const item of result.Items ?? []) {
      const t = item as OpenSignupTournament;
      if (seriesKeyFor(t) !== seriesKey) {
        continue;
      }
      if (isSignupRow(t)) {
        items.push(t);
      }
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  if (items.length === 0) {
    return undefined;
  }
  items.sort((a, b) => (b.number ?? 0) - (a.number ?? 0));
  return items[0];
}