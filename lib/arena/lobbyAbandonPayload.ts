export type ArenaLobbyAbandonPayload = {
  metaGame: string;
  tableId: string;
  lobbyVacantGeneration: number;
};

export type ArenaLobbyAbandonTableSlice = {
  lobbyVacantGeneration?: number;
};

export function parseArenaLobbyAbandonPayload(raw: unknown): ArenaLobbyAbandonPayload | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.metaGame !== 'string' || o.metaGame === '') {
    return null;
  }
  if (typeof o.tableId !== 'string' || o.tableId === '') {
    return null;
  }
  if (typeof o.lobbyVacantGeneration !== 'number' || !Number.isFinite(o.lobbyVacantGeneration)) {
    return null;
  }
  return {
    metaGame: o.metaGame,
    tableId: o.tableId,
    lobbyVacantGeneration: o.lobbyVacantGeneration,
  };
}

export function shouldSkipArenaLobbyAbandonWorker(
  payload: ArenaLobbyAbandonPayload,
  table: ArenaLobbyAbandonTableSlice | null | undefined,
): { skip: boolean; reason?: string } {
  if (!table) {
    return { skip: true, reason: 'table_not_found' };
  }
  const gen = table.lobbyVacantGeneration ?? 0;
  if (payload.lobbyVacantGeneration !== gen) {
    return { skip: true, reason: 'stale_generation' };
  }
  return { skip: false };
}