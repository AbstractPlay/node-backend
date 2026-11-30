import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import {
  collectGameWatchKeysFromConnection,
  reconcileArenaLobbyForChangedWatchKeys,
  symDiffGameWatchKeys,
} from './lobbyWatchPresence.js';
import type { WsConnectionItem } from '../../wsConnectionStore.js';
import { watchingGamesFromRefs } from '../../wsConnectionStore.js';

const REGION = 'us-east-1';
const clnt = new DynamoDBClient({ region: REGION });
const ddbDocClient = DynamoDBDocumentClient.from(clnt, {
  marshallOptions: { convertEmptyValues: false, removeUndefinedValues: true },
});

function abstractPlayTable(): string | undefined {
  return process.env.ABSTRACT_PLAY_TABLE;
}

/** Fire-and-forget arena lobby vacancy reconcile for changed watch keys. */
export function scheduleArenaLobbyReconcileForWatchChange(
  previous: WsConnectionItem | undefined,
  nextWatchKeys: Set<string>,
): void {
  const tableName = abstractPlayTable();
  if (!tableName) {
    return;
  }
  const prevKeys = collectGameWatchKeysFromConnection(previous);
  const changed = symDiffGameWatchKeys(prevKeys, nextWatchKeys);
  if (changed.size === 0) {
    return;
  }
  void reconcileArenaLobbyForChangedWatchKeys(
    ddbDocClient,
    tableName,
    changed,
  ).catch((err) => {
    console.error('arena lobby watch reconcile failed', err);
  });
}

export function scheduleArenaLobbyReconcileFromGameRefs(
  previous: WsConnectionItem | undefined,
  games: unknown,
): void {
  const next = watchingGamesFromRefs(games);
  scheduleArenaLobbyReconcileForWatchChange(previous, next);
}

export function scheduleArenaLobbyReconcileOnDisconnect(
  conn: WsConnectionItem | undefined,
): void {
  if (!conn) {
    return;
  }
  const keys = collectGameWatchKeysFromConnection(conn);
  const tableName = abstractPlayTable();
  if (!tableName || keys.size === 0) {
    return;
  }
  void reconcileArenaLobbyForChangedWatchKeys(
    ddbDocClient,
    tableName,
    keys,
  ).catch((err) => {
    console.error('arena lobby disconnect reconcile failed', err);
  });
}