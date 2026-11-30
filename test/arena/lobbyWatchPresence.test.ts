import { describe, expect, it } from 'vitest';
import {
  countConnectionsWatchingGameKey,
  isArenaLobbyAbandonEligible,
  isArenaLobbyTableState,
  lobbyVacantStartMs,
  symDiffGameWatchKeys,
} from '../../lib/arena/table/lobbyWatchPresence.js';
import { ARENA_LOBBY_VACANT_MS } from '../../lib/arena/constants.js';
import type { ArenaTableRecord } from '../../lib/arena/table/types.js';
import type { WsConnectionItem } from '../../lib/wsConnectionStore.js';
import {
  parseArenaLobbyAbandonPayload,
  shouldSkipArenaLobbyAbandonWorker,
} from '../../lib/arena/lobbyAbandonPayload.js';

function lobbyTable(overrides: Partial<ArenaTableRecord> = {}): ArenaTableRecord {
  const now = Date.now();
  return {
    pk: 'ARENATABLE',
    sk: 't1',
    tableId: 't1',
    state: 'open',
    indexState: 'waiting',
    metaGame: 'hex',
    variants: [],
    arenaTcId: 'blitz_5_3',
    arenaClock: { startSec: 300, incSec: 3, maxSec: 300 },
    open: true,
    hostId: 'host',
    seats: [{ userId: 'host', seatIndex: 0, ready: false }, { userId: '', seatIndex: 1, ready: false }],
    createdAt: now - ARENA_LOBBY_VACANT_MS - 1000,
    updatedAt: now,
    ...overrides,
  };
}

function conn(watching: string[]): WsConnectionItem {
  return {
    pk: 'wsConnections',
    sk: 'c1',
    connectionId: 'c1',
    userId: 'u1',
    endpoint: 'https://example/ws',
    ttl: 0,
    watchingGames: watching,
    watchVersion: 1,
  };
}

describe('lobbyWatchPresence', () => {
  it('isArenaLobbyTableState is open and seated only', () => {
    expect(isArenaLobbyTableState('open')).toBe(true);
    expect(isArenaLobbyTableState('seated')).toBe(true);
    expect(isArenaLobbyTableState('playing')).toBe(false);
  });

  it('countConnectionsWatchingGameKey', () => {
    const connections = [
      conn(['hex#t1', 'other#x']),
      conn(['foo#bar']),
    ];
    expect(countConnectionsWatchingGameKey(connections, 'hex#t1')).toBe(1);
    expect(countConnectionsWatchingGameKey(connections, 'hex#t2')).toBe(0);
  });

  it('lobbyVacantStartMs prefers lobbyVacantSince over createdAt', () => {
    const table = lobbyTable({ lobbyVacantSince: 42, createdAt: 1 });
    expect(lobbyVacantStartMs(table)).toBe(42);
  });

  it('isArenaLobbyAbandonEligible respects watchers and timeout', () => {
    const table = lobbyTable();
    const now = table.createdAt + ARENA_LOBBY_VACANT_MS + 1;
    expect(isArenaLobbyAbandonEligible(table, 0, now)).toBe(true);
    expect(isArenaLobbyAbandonEligible(table, 1, now)).toBe(false);
    expect(isArenaLobbyAbandonEligible(
      lobbyTable({ state: 'playing' }),
      0,
      now,
    )).toBe(false);
  });

  it('symDiffGameWatchKeys', () => {
    const a = new Set(['hex#1', 'hex#2']);
    const b = new Set(['hex#2', 'hex#3']);
    const diff = symDiffGameWatchKeys(a, b);
    expect(diff).toEqual(new Set(['hex#1', 'hex#3']));
  });
});

describe('lobbyAbandonPayload', () => {
  it('parseArenaLobbyAbandonPayload', () => {
    expect(parseArenaLobbyAbandonPayload({
      metaGame: 'hex',
      tableId: 't1',
      lobbyVacantGeneration: 2,
    })).toEqual({
      metaGame: 'hex',
      tableId: 't1',
      lobbyVacantGeneration: 2,
    });
    expect(parseArenaLobbyAbandonPayload({ bad: true })).toBeNull();
  });

  it('shouldSkipArenaLobbyAbandonWorker on stale generation', () => {
    const payload = { metaGame: 'hex', tableId: 't1', lobbyVacantGeneration: 2 };
    expect(shouldSkipArenaLobbyAbandonWorker(payload, { lobbyVacantGeneration: 2 }).skip).toBe(false);
    expect(shouldSkipArenaLobbyAbandonWorker(payload, { lobbyVacantGeneration: 3 }).skip).toBe(true);
  });
});