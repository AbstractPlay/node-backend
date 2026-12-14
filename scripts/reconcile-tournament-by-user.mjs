#!/usr/bin/env node
/**
 * Reconcile TOURNAMENTBYUSER# index rows — delete stale entries.
 *
 * Loads index rows by querying each user's TOURNAMENTBYUSER#<userId> partition
 * (USER directory Query — no full-table Scan). Deletes a row when:
 * - TOURNAMENT record is missing
 * - tournament has dateEnded
 * - tournament is not started
 * - TOURNAMENTPLAYER row for user+division is missing (when index has division)
 *
 * Partitions for deleted USER profiles are not visited; run per-user cleanup via
 * abandoned-account deletion or pass --user-id when known.
 *
 * Usage:
 *   npm run reconcile-tournament-by-user -- --stage dev
 *   npm run reconcile-tournament-by-user -- --stage dev --live
 *   npm run reconcile-tournament-by-user -- --stage dev --user-id <cognitoSub>
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  DeleteCommand,
  GetCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';
import { queryPartitionItems } from './lib/ddb-query-partition.mjs';

const INDEX_PREFIX = 'TOURNAMENTBYUSER#';

function tableNameForStage(stage) {
  if (stage === 'prod') {
    return process.env.ABSTRACT_PLAY_TABLE_PROD ?? 'abstract-play-prod';
  }
  return process.env.ABSTRACT_PLAY_TABLE ?? 'abstract-play-dev';
}

function parseArgs(argv) {
  const args = { stage: 'dev', live: false, userId: undefined };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--stage' && argv[i + 1]) {
      args.stage = argv[++i];
    } else if (arg === '--live') {
      args.live = true;
    } else if (arg === '--dry-run') {
      args.live = false;
    } else if (arg === '--user-id' && argv[i + 1]) {
      args.userId = argv[++i];
    } else if (arg === '--help' || arg === '-h') {
      console.error(`Usage: npm run reconcile-tournament-by-user -- --stage dev|prod [--live] [--user-id <cognitoSub>]

Default is dry-run. Pass --live to delete stale index rows.
`);
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(1);
    }
  }
  return args;
}

function userIdFromIndexPk(pk) {
  return String(pk).slice(INDEX_PREFIX.length);
}

function tournamentByUserPk(userId) {
  return `${INDEX_PREFIX}${userId}`;
}

async function queryAllUserIds(docClient, tableName) {
  const userIds = [];
  await queryPartitionItems(docClient, tableName, 'USER', {
    expressionAttributeNames: { '#sk': 'sk' },
    projectionExpression: '#pk, #sk',
    onPage: (page) => {
      for (const item of page) {
        if (item.sk) {
          userIds.push(String(item.sk));
        }
      }
      if (userIds.length > 0 && userIds.length % 500 === 0) {
        process.stdout.write(`\r  queried USER rows: ${userIds.length}`);
      }
    },
  });
  if (userIds.length >= 500) {
    process.stdout.write('\n');
  }
  return userIds;
}

async function loadIndexRowsForUser(docClient, tableName, userId) {
  return queryPartitionItems(docClient, tableName, tournamentByUserPk(userId), {
    expressionAttributeNames: { '#pk': 'pk', '#sk': 'sk', '#division': 'division' },
    projectionExpression: '#pk, #sk, #division',
  });
}

/**
 * @param {import('@aws-sdk/lib-dynamodb').DynamoDBDocumentClient} docClient
 * @param {string} tableName
 * @param {string | undefined} singleUserId
 */
async function loadAllIndexRows(docClient, tableName, singleUserId) {
  const userIds = singleUserId !== undefined
    ? [singleUserId]
    : await queryAllUserIds(docClient, tableName);

  const items = [];
  let usersWithIndex = 0;
  for (const userId of userIds) {
    const rows = await loadIndexRowsForUser(docClient, tableName, userId);
    if (rows.length > 0) {
      usersWithIndex += 1;
      items.push(...rows);
    }
  }
  return { items, usersQueried: userIds.length, usersWithIndex };
}

async function getTournament(client, tableName, tournamentId) {
  const data = await client.send(new GetCommand({
    TableName: tableName,
    Key: { pk: 'TOURNAMENT', sk: tournamentId },
  }));
  return data.Item;
}

async function getTournamentPlayer(client, tableName, sk) {
  const data = await client.send(new GetCommand({
    TableName: tableName,
    Key: { pk: 'TOURNAMENTPLAYER', sk },
  }));
  return data.Item;
}

async function hasAssignedPlayerRow(client, tableName, tournamentId, userId) {
  const prefix = `${tournamentId}#`;
  let lastKey;
  do {
    const result = await client.send(new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: '#pk = :pk and begins_with(#sk, :sk)',
      ExpressionAttributeNames: { '#pk': 'pk', '#sk': 'sk' },
      ExpressionAttributeValues: {
        ':pk': 'TOURNAMENTPLAYER',
        ':sk': prefix,
      },
      ExclusiveStartKey: lastKey,
    }));
    for (const row of result.Items ?? []) {
      if (row.playerid === userId && row.division !== undefined && row.division !== null) {
        return true;
      }
      const parts = String(row.sk).split('#');
      if (parts.length >= 3 && parts[2] === userId && row.division !== undefined) {
        return true;
      }
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  return false;
}

async function main() {
  const args = parseArgs(process.argv);
  const tableName = tableNameForStage(args.stage);
  const dryRun = !args.live;
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  console.log(`Table: ${tableName}`);
  console.log(`Mode: ${dryRun ? 'dry-run' : 'live'}`);
  if (args.userId) {
    console.log(`User: ${args.userId}`);
  }

  const { items: indexRows, usersQueried, usersWithIndex } = await loadAllIndexRows(
    client,
    tableName,
    args.userId,
  );
  console.log(
    `Loaded ${indexRows.length} index row(s) from ${usersWithIndex} user partition(s) `
      + `(${usersQueried} USER id(s) checked)`,
  );

  const stats = {
    kept: 0,
    deleted: 0,
    missingTournament: 0,
    ended: 0,
    notStarted: 0,
    playerGone: 0,
  };

  for (const row of indexRows) {
    const pk = String(row.pk);
    const tournamentId = String(row.sk);
    const userId = userIdFromIndexPk(pk);
    const tournament = await getTournament(client, tableName, tournamentId);

    let reason;
    if (tournament === undefined) {
      reason = 'missingTournament';
      stats.missingTournament += 1;
    } else if (tournament.dateEnded !== undefined && tournament.dateEnded !== null) {
      reason = 'ended';
      stats.ended += 1;
    } else if (tournament.started !== true) {
      reason = 'notStarted';
      stats.notStarted += 1;
    } else if (row.division !== undefined && row.division !== null) {
      const playerSk = `${tournamentId}#${row.division}#${userId}`;
      const playerRow = await getTournamentPlayer(client, tableName, playerSk);
      if (playerRow === undefined) {
        reason = 'playerGone';
        stats.playerGone += 1;
      }
    } else {
      const assigned = await hasAssignedPlayerRow(client, tableName, tournamentId, userId);
      if (!assigned) {
        reason = 'playerGone';
        stats.playerGone += 1;
      }
    }

    if (reason === undefined) {
      stats.kept += 1;
      continue;
    }

    stats.deleted += 1;
    console.log(`delete ${pk} / ${tournamentId} (${userId}): ${reason}`);
    if (!dryRun) {
      await client.send(new DeleteCommand({
        TableName: tableName,
        Key: { pk, sk: tournamentId },
      }));
    }
  }

  console.log('Summary:');
  console.log(`  index rows checked: ${indexRows.length}`);
  console.log(`  kept: ${stats.kept}`);
  console.log(`  ${dryRun ? 'would delete' : 'deleted'}: ${stats.deleted}`);
  if (stats.deleted > 0) {
    console.log(`    missing tournament: ${stats.missingTournament}`);
    console.log(`    ended: ${stats.ended}`);
    console.log(`    not started: ${stats.notStarted}`);
    console.log(`    player row gone: ${stats.playerGone}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});