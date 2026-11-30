import { ddbDocClient } from '../lib/ddb.js';
import {
  parseArenaLobbyAbandonPayload,
  shouldSkipArenaLobbyAbandonWorker,
} from '../lib/arena/lobbyAbandonPayload.js';
import { abandonArenaLobbyIfStillVacant } from '../lib/arena/table/lobbyWatchPresence.js';
import { getArenaTable } from '../lib/arena/table/store.js';

function parseWorkerEvent(raw: unknown): unknown {
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

export async function handler(rawEvent: unknown): Promise<void> {
  const eventBody = parseWorkerEvent(rawEvent);
  const payload = parseArenaLobbyAbandonPayload(eventBody);
  if (!payload) {
    console.log(JSON.stringify({
      arenaLobbyAbandonWorker: 'reject',
      reason: 'invalid_payload',
      raw: eventBody,
    }));
    return;
  }

  const tableName = process.env.ABSTRACT_PLAY_TABLE;
  if (!tableName) {
    console.log(JSON.stringify({
      arenaLobbyAbandonWorker: 'reject',
      reason: 'missing_table_env',
      payload,
    }));
    return;
  }

  const table = await getArenaTable(ddbDocClient, tableName, payload.tableId);
  const skip = shouldSkipArenaLobbyAbandonWorker(payload, table);
  if (skip.skip) {
    console.log(JSON.stringify({
      arenaLobbyAbandonWorker: 'skip',
      reason: skip.reason,
      payload,
    }));
    return;
  }

  const abandoned = await abandonArenaLobbyIfStillVacant(
    ddbDocClient,
    tableName,
    payload.tableId,
    payload.metaGame,
    payload.lobbyVacantGeneration,
  );

  console.log(JSON.stringify({
    arenaLobbyAbandonWorker: abandoned ? 'abandoned' : 'no_op',
    payload,
  }));
}