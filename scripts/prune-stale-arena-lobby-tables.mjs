#!/usr/bin/env node
/* eslint-env node */
/**
 * Abandon open/seated arena lobby tables with no watchGames watchers
 * and vacant >= 5 minutes (same rules as list/create sweeps).
 *
 * Usage:
 *   npx tsx scripts/prune-stale-arena-lobby-tables.mjs --stage dev --dry-run
 *   npx tsx scripts/prune-stale-arena-lobby-tables.mjs --stage prod --apply
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { queryPartitionItems } from './lib/ddb-query-partition.mjs';
import { listAllConnections } from '../lib/wsConnectionStore.ts';
import {
  abandonArenaLobbyIfStillVacant,
  isArenaLobbyAbandonEligible,
  isArenaLobbyTableState,
  countConnectionsWatchingGameKey,
  lobbyVacantStartMs,
} from '../lib/arena/table/lobbyWatchPresence.ts';
import { gameWatchKey } from '../lib/wsConnectionStore.ts';
import { ARENA_LOBBY_VACANT_MS } from '../lib/arena/constants.ts';
import { arenaIndexPk } from '../lib/arena/table/keys.ts';

const STAGES = {
  dev: {
    profile: 'AbstractPlayDev',
    table: 'abstract-play-dev',
  },
  prod: {
    profile: 'AbstractPlayProd',
    table: 'abstract-play-prod',
  },
};

function usage() {
  console.error(`Usage: npx tsx scripts/prune-stale-arena-lobby-tables.mjs --stage dev|prod [--dry-run|--apply]

Options:
  --stage dev|prod   AWS profile + DynamoDB table (default: dev)
  --dry-run          Report tables that would be abandoned (default)
  --apply            Abandon eligible lobby tables
  --help, -h         Show this help
`);
  process.exit(1);
}

function parseArgs(argv) {
  let stage = 'dev';
  let apply = false;

  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--stage' && argv[i + 1]) {
      stage = argv[++i];
    } else if (arg === '--dry-run') {
      apply = false;
    } else if (arg === '--apply') {
      apply = true;
    } else if (arg === '--help' || arg === '-h') {
      usage();
    } else {
      console.error(`Unknown argument: ${arg}`);
      usage();
    }
  }

  if (!STAGES[stage]) {
    console.error(`Unknown stage: ${stage}`);
    usage();
  }

  return { stage, apply, ...STAGES[stage] };
}

async function listLobbyTableIds(docClient, tableName) {
  const ids = new Set();
  for (const indexState of ['waiting', 'seated']) {
    const rows = await queryPartitionItems(docClient, tableName, arenaIndexPk(indexState));
    for (const row of rows) {
      if (row.tableId) {
        ids.add(String(row.tableId));
      }
    }
  }
  return [...ids];
}

async function main() {
  const { stage, apply, profile, table } = parseArgs(process.argv);
  const client = new DynamoDBClient({ region: 'us-east-1', profile });
  const docClient = DynamoDBDocumentClient.from(client);

  process.env.ABSTRACT_PLAY_TABLE = table;
  const tableIds = await listLobbyTableIds(docClient, table);
  const connections = await listAllConnections();
  const now = Date.now();

  const { getArenaTable } = await import('../lib/arena/table/store.ts');
  let eligible = 0;
  let abandoned = 0;

  console.log(
    `${apply ? 'APPLY' : 'DRY-RUN'}: arena lobby prune on ${table} (${tableIds.length} indexed lobby tables)`,
  );

  for (const tableId of tableIds) {
    const record = await getArenaTable(docClient, table, tableId);
    if (!record || !isArenaLobbyTableState(record.state)) {
      continue;
    }
    const gameKey = gameWatchKey(record.metaGame, tableId);
    const watchers = countConnectionsWatchingGameKey(connections, gameKey);
    const vacantStart = lobbyVacantStartMs(record);
    if (!isArenaLobbyAbandonEligible(record, watchers, now)) {
      if (watchers === 0 && now - vacantStart < ARENA_LOBBY_VACANT_MS) {
        console.log(`  skip (vacant < 5m): ${tableId} ${record.metaGame}`);
      }
      continue;
    }
    eligible += 1;
    console.log(`  eligible: ${tableId} ${record.metaGame} vacantSince=${vacantStart}`);
    if (apply) {
      const did = await abandonArenaLobbyIfStillVacant(
        docClient,
        table,
        tableId,
        record.metaGame,
        undefined,
        connections,
        now,
      );
      if (did) {
        abandoned += 1;
      }
    }
  }

  console.log(`Done: ${eligible} eligible, ${abandoned} abandoned`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});