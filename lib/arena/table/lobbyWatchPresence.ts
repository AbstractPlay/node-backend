import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import {
  gameWatchKey,
  listAllConnections,
  watchingGamesHas,
  type WsConnectionItem,
} from '../../wsConnectionStore.js';
import { ARENA_LOBBY_VACANT_MS } from '../constants.js';
import type { ArenaLobbyAbandonPayload } from '../lobbyAbandonPayload.js';
import {
  deleteArenaLobbyAbandonSchedule,
  upsertArenaLobbyAbandonSchedule,
} from '../lobbyAbandonSchedule.js';
import { abandonArenaTableRecord } from './tableMutations.js';
import { getArenaTable, getArenaUserTableId, putArenaTable } from './store.js';
import type { ArenaTableListItem, ArenaTableRecord } from './types.js';

export const ARENA_LOBBY_LIST_SWEEP_MAX_CHECKS = 10;
export const ARENA_LOBBY_LIST_SWEEP_MAX_ABANDONS = 5;

function stageFromEnv(): string {
  return process.env.WEBSOCKET_STAGE ?? process.env.SLS_STAGE ?? 'dev';
}

function schedulerEnv():
  | { ok: true; workerArn: string; schedulerRoleArn: string; stage: string }
  | { ok: false } {
  const workerArn = process.env.ARENA_LOBBY_ABANDON_WORKER_ARN;
  const schedulerRoleArn = process.env.ARENA_SCHEDULER_ROLE_ARN;
  if (!workerArn || !schedulerRoleArn) {
    return { ok: false };
  }
  return { ok: true, workerArn, schedulerRoleArn, stage: stageFromEnv() };
}

export function isArenaLobbyTableState(
  state: ArenaTableRecord['state'],
): boolean {
  return state === 'open' || state === 'seated';
}

export function countConnectionsWatchingGameKey(
  connections: WsConnectionItem[],
  gameKey: string,
): number {
  let n = 0;
  for (const conn of connections) {
    if (watchingGamesHas(conn, gameKey)) {
      n += 1;
    }
  }
  return n;
}

export function lobbyVacantStartMs(
  table: Pick<ArenaTableRecord, 'lobbyVacantSince' | 'createdAt'>,
): number {
  return table.lobbyVacantSince ?? table.createdAt;
}

export function isArenaLobbyAbandonEligible(
  table: ArenaTableRecord,
  watcherCount: number,
  nowMs: number = Date.now(),
): boolean {
  if (!isArenaLobbyTableState(table.state)) {
    return false;
  }
  if (watcherCount > 0) {
    return false;
  }
  const vacantStart = lobbyVacantStartMs(table);
  return nowMs - vacantStart >= ARENA_LOBBY_VACANT_MS;
}

export function collectGameWatchKeysFromConnection(
  conn: WsConnectionItem | undefined,
): Set<string> {
  const keys = new Set<string>();
  if (!conn?.watchingGames) {
    return keys;
  }
  if (conn.watchingGames instanceof Set) {
    for (const k of conn.watchingGames) {
      keys.add(k);
    }
    return keys;
  }
  if (Array.isArray(conn.watchingGames)) {
    for (const k of conn.watchingGames) {
      if (typeof k === 'string') {
        keys.add(k);
      }
    }
  }
  return keys;
}

export function symDiffGameWatchKeys(
  previous: Set<string>,
  next: Set<string>,
): Set<string> {
  const changed = new Set<string>();
  for (const k of previous) {
    if (!next.has(k)) {
      changed.add(k);
    }
  }
  for (const k of next) {
    if (!previous.has(k)) {
      changed.add(k);
    }
  }
  return changed;
}

function parseGameWatchKey(gameKey: string): { metaGame: string; id: string } | null {
  const idx = gameKey.indexOf('#');
  if (idx <= 0 || idx >= gameKey.length - 1) {
    return null;
  }
  return { metaGame: gameKey.slice(0, idx), id: gameKey.slice(idx + 1) };
}

async function armLobbyAbandonSchedule(
  table: ArenaTableRecord,
  vacantSinceMs: number,
): Promise<void> {
  const env = schedulerEnv();
  if (!env.ok) {
    return;
  }
  const generation = table.lobbyVacantGeneration ?? 1;
  const payload: ArenaLobbyAbandonPayload = {
    metaGame: table.metaGame,
    tableId: table.tableId,
    lobbyVacantGeneration: generation,
  };
  await upsertArenaLobbyAbandonSchedule({
    stage: env.stage,
    workerArn: env.workerArn,
    schedulerRoleArn: env.schedulerRoleArn,
    payload,
    vacantSinceMs,
  });
}

async function disarmLobbyAbandonSchedule(tableId: string): Promise<void> {
  const env = schedulerEnv();
  if (!env.ok) {
    return;
  }
  await deleteArenaLobbyAbandonSchedule(env.stage, tableId);
}

export type ReconcileArenaLobbyWatchResult =
  | { ok: true; abandoned?: boolean; watched: boolean }
  | { ok: false; reason: 'not_found' | 'not_lobby' };

/** Update vacancy fields and scheduler; optional immediate abandon when past timeout. */
export async function reconcileArenaLobbyWatchPresence(
  client: DynamoDBDocumentClient,
  tableName: string,
  metaGame: string,
  tableId: string,
  connections?: WsConnectionItem[],
  nowMs: number = Date.now(),
): Promise<ReconcileArenaLobbyWatchResult> {
  const table = await getArenaTable(client, tableName, tableId);
  if (table === undefined) {
    return { ok: false, reason: 'not_found' };
  }
  if (!isArenaLobbyTableState(table.state)) {
    return { ok: false, reason: 'not_lobby' };
  }
  if (table.metaGame !== metaGame) {
    return { ok: false, reason: 'not_found' };
  }

  const conns = connections ?? await listAllConnections();
  const gameKey = gameWatchKey(metaGame, tableId);
  const watcherCount = countConnectionsWatchingGameKey(conns, gameKey);

  if (watcherCount > 0) {
    if (table.lobbyVacantSince !== undefined) {
      table.lobbyVacantSince = undefined;
      await putArenaTable(client, tableName, table);
    }
    await disarmLobbyAbandonSchedule(tableId);
    return { ok: true, watched: true };
  }

  let next = table;
  if (table.lobbyVacantSince === undefined) {
    next = {
      ...table,
      lobbyVacantSince: nowMs,
      lobbyVacantGeneration: (table.lobbyVacantGeneration ?? 0) + 1,
    };
    await putArenaTable(client, tableName, next);
    await armLobbyAbandonSchedule(next, nowMs);
  } else {
    await armLobbyAbandonSchedule(table, table.lobbyVacantSince);
  }

  if (isArenaLobbyAbandonEligible(next, 0, nowMs)) {
    await abandonArenaTableRecord(client, tableName, next);
    await disarmLobbyAbandonSchedule(tableId);
    return { ok: true, abandoned: true, watched: false };
  }

  return { ok: true, watched: false };
}

export async function abandonArenaLobbyIfStillVacant(
  client: DynamoDBDocumentClient,
  tableName: string,
  tableId: string,
  metaGame: string,
  expectedGeneration?: number,
  connections?: WsConnectionItem[],
  nowMs: number = Date.now(),
): Promise<boolean> {
  const table = await getArenaTable(client, tableName, tableId);
  if (table === undefined || !isArenaLobbyTableState(table.state)) {
    return false;
  }
  if (table.metaGame !== metaGame) {
    return false;
  }
  if (expectedGeneration !== undefined) {
    const gen = table.lobbyVacantGeneration ?? 0;
    if (gen !== expectedGeneration) {
      return false;
    }
  }

  const conns = connections ?? await listAllConnections();
  const gameKey = gameWatchKey(metaGame, tableId);
  const watcherCount = countConnectionsWatchingGameKey(conns, gameKey);
  if (!isArenaLobbyAbandonEligible(table, watcherCount, nowMs)) {
    return false;
  }

  await abandonArenaTableRecord(client, tableName, table);
  await disarmLobbyAbandonSchedule(tableId);
  return true;
}

export async function maybeAbandonStaleArenaLobbyTable(
  client: DynamoDBDocumentClient,
  tableName: string,
  tableId: string,
  connections?: WsConnectionItem[],
  nowMs: number = Date.now(),
): Promise<boolean> {
  const table = await getArenaTable(client, tableName, tableId);
  if (table === undefined) {
    return false;
  }
  const result = await reconcileArenaLobbyWatchPresence(
    client,
    tableName,
    table.metaGame,
    tableId,
    connections,
    nowMs,
  );
  return result.ok === true && result.abandoned === true;
}

export async function abandonStaleArenaUserLobbySlot(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  connections?: WsConnectionItem[],
  nowMs: number = Date.now(),
): Promise<boolean> {
  const tableId = await getArenaUserTableId(client, tableName, userId);
  if (tableId === undefined) {
    return false;
  }
  return maybeAbandonStaleArenaLobbyTable(
    client,
    tableName,
    tableId,
    connections,
    nowMs,
  );
}

export async function reconcileArenaLobbyForGameWatchKey(
  client: DynamoDBDocumentClient,
  tableName: string,
  gameKey: string,
  connections?: WsConnectionItem[],
  nowMs: number = Date.now(),
): Promise<void> {
  const parsed = parseGameWatchKey(gameKey);
  if (!parsed) {
    return;
  }
  const table = await getArenaTable(client, tableName, parsed.id);
  if (table === undefined || !isArenaLobbyTableState(table.state)) {
    return;
  }
  if (table.metaGame !== parsed.metaGame) {
    return;
  }
  await reconcileArenaLobbyWatchPresence(
    client,
    tableName,
    parsed.metaGame,
    parsed.id,
    connections,
    nowMs,
  );
}

export async function reconcileArenaLobbyForChangedWatchKeys(
  client: DynamoDBDocumentClient,
  tableName: string,
  changedKeys: Iterable<string>,
  connections?: WsConnectionItem[],
): Promise<void> {
  const conns = connections ?? await listAllConnections();
  for (const key of changedKeys) {
    await reconcileArenaLobbyForGameWatchKey(client, tableName, key, conns);
  }
}

export async function sweepStaleArenaLobbyTablesOnList(
  client: DynamoDBDocumentClient,
  tableName: string,
  listItems: ArenaTableListItem[],
  opts?: {
    maxChecks?: number;
    maxAbandons?: number;
    nowMs?: number;
  },
): Promise<Set<string>> {
  const maxChecks = opts?.maxChecks ?? ARENA_LOBBY_LIST_SWEEP_MAX_CHECKS;
  const maxAbandons = opts?.maxAbandons ?? ARENA_LOBBY_LIST_SWEEP_MAX_ABANDONS;
  const nowMs = opts?.nowMs ?? Date.now();
  const abandoned = new Set<string>();

  const lobbyItems = listItems
    .filter((t) => t.state === 'waiting' || t.state === 'seated')
    .sort((a, b) => a.updatedAt - b.updatedAt);
  const toCheck = lobbyItems.slice(0, maxChecks);

  const connections = await listAllConnections();
  let abandonCount = 0;

  for (const item of toCheck) {
    if (abandonCount >= maxAbandons) {
      break;
    }
    // Bounded sequential abandons (typically fewer than maxAbandons).
    const didAbandon = await maybeAbandonStaleArenaLobbyTable(
      client,
      tableName,
      item.tableId,
      connections,
      nowMs,
    );
    if (didAbandon) {
      abandoned.add(item.tableId);
      abandonCount += 1;
    }
  }

  return abandoned;
}