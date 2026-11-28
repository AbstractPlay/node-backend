import {
  BatchGetCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import { decompressGameState } from './gameState.js';
import {
  resolveNumMoves,
  toCurrentSummary,
  type GameRecord,
} from './gameProjector.js';

/** Dynamo keys for active-GAME list/summary queries (omit `state`). */
export const GAME_ACTIVE_SUMMARY_ATTR_NAMES = {
  '#pk': 'pk',
  '#sk': 'sk',
} as const;

/** Attributes required by `toCurrentSummary` / public current-game list. */
export const GAME_ACTIVE_SUMMARY_PROJECTION = [
  'pk',
  'sk',
  'id',
  'metaGame',
  'numPlayers',
  'players',
  'clockHard',
  'noExplore',
  'toMove',
  'lastMoveTime',
  'gameStarted',
  'numMoves',
  'variants',
  'commented',
  'ladderId',
  'tournament',
  'event',
  'playMode',
  'arenaTcId',
  'arenaClock',
].join(', ');

function gameRecordKey(record: GameRecordListSlice): { pk: string; sk: string } {
  const pk = record.pk ?? 'GAME';
  const sk = record.sk ?? `${record.metaGame}#0#${record.id}`;
  return { pk, sk };
}

/** Minimal attrs for ladder concurrency reconcile (open-game counts). */
export const GAME_LADDER_RECONCILE_PROJECTION = 'pk, sk, toMove, players';

export type PublicCurrentGameListItem = {
  id: string;
  metaGame: string;
  players: GameRecord['players'];
  toMove: GameRecord['toMove'];
  gameStarted?: number;
  numMoves: number;
  variants: string[];
  commented: number;
  playMode?: 'arena';
};

export type GameRecordListSlice = Pick<GameRecord, 'pk' | 'sk' | 'id' | 'metaGame'> &
  Partial<GameRecord>;

export function toPublicCurrentGameListItem(game: GameRecordListSlice): PublicCurrentGameListItem {
  const full = game as GameRecord;
  return {
    id: game.id,
    metaGame: game.metaGame,
    players: game.players ?? [],
    toMove: game.toMove ?? '',
    gameStarted: game.gameStarted,
    numMoves: resolveNumMoves(full),
    variants: game.variants ?? [],
    commented: game.commented ?? 0,
    ...(game.playMode === 'arena' ? { playMode: 'arena' as const } : {}),
  };
}

async function batchGetStateBySk(
  client: DynamoDBDocumentClient,
  tableName: string,
  keys: Array<{ pk: string; sk: string }>,
): Promise<Map<string, string>> {
  const stateBySk = new Map<string, string>();
  for (let i = 0; i < keys.length; i += 100) {
    let pending = keys.slice(i, i + 100);
    while (pending.length > 0) {
      const batch = await client.send(new BatchGetCommand({
        RequestItems: {
          [tableName]: {
            Keys: pending,
            ProjectionExpression: '#st',
            ExpressionAttributeNames: { '#st': 'state' },
          },
        },
      }));
      for (const item of batch.Responses?.[tableName] ?? []) {
        const sk = String(item.sk);
        if (typeof item.state === 'string') {
          stateBySk.set(sk, item.state);
        }
      }
      const unprocessed = batch.UnprocessedKeys?.[tableName]?.Keys;
      pending = (unprocessed ?? []) as Array<{ pk: string; sk: string }>;
    }
  }
  return stateBySk;
}

/** Load `state` only for rows missing `numMoves` (legacy GAME records). */
export async function attachStateForMissingNumMoves(
  client: DynamoDBDocumentClient,
  tableName: string,
  records: GameRecordListSlice[],
): Promise<GameRecord[]> {
  const missing = records.filter((r) => r.numMoves === undefined);
  const stateBySk = missing.length > 0
    ? await batchGetStateBySk(
      client,
      tableName,
      missing.map((r) => gameRecordKey(r)),
    )
    : new Map<string, string>();

  return records.map((record) => {
    const { pk, sk } = gameRecordKey(record);
    const rawState = record.state ?? stateBySk.get(sk) ?? '';
    const state = rawState !== '' ? decompressGameState(rawState) : '';
    return {
      ...record,
      pk,
      sk,
      numPlayers: record.numPlayers ?? (record.players?.length ?? 2),
      players: record.players ?? [],
      clockHard: record.clockHard ?? false,
      toMove: record.toMove ?? '',
      lastMoveTime: record.lastMoveTime ?? 0,
      state,
    } as GameRecord;
  });
}

export function toCurrentSummaryFromListSlice(record: GameRecordListSlice): ReturnType<typeof toCurrentSummary> {
  const withState = record.state !== undefined
    ? (record as GameRecord)
    : { ...record, state: '', pk: record.pk ?? 'GAME' } as GameRecord;
  return toCurrentSummary(withState);
}