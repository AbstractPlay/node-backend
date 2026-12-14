#!/usr/bin/env node
/* eslint-env node */
/**
 * Purge arena soak feedback rows (ARENAFB#*) from DynamoDB.
 *
 * One partition per user (pk = ARENAFB#<userId>). Discovers rows via USER directory
 * Query and per-user partition Query — no full-table Scan.
 *
 *   node scripts/purge-arena-feedback.mjs [--stage dev|prod] [--dry-run] [--user-id <cognitoSub>]
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  BatchWriteCommand,
  DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import { queryPartitionItems } from './lib/ddb-query-partition.mjs';

const PK_PREFIX = 'ARENAFB#';
const STAGES = {
  dev: { profile: 'AbstractPlayDev', table: 'abstract-play-dev' },
  prod: { profile: 'AbstractPlayProd', table: 'abstract-play-prod' },
};
const BATCH_WRITE_SIZE = 25;

function usage() {
  console.error(`Usage: node scripts/purge-arena-feedback.mjs [--stage dev|prod] [--dry-run] [--user-id <sub>]`);
  process.exit(1);
}

function parseArgs(argv) {
  let stage = 'dev';
  let dryRun = false;
  let userId;
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--stage' && argv[i + 1]) stage = argv[++i];
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--user-id' && argv[i + 1]) userId = argv[++i];
    else if (arg === '--help' || arg === '-h') usage();
    else usage();
  }
  if (!STAGES[stage]) usage();
  return { stage, dryRun, userId };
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

async function collectArenaFeedbackKeys(docClient, tableName, userIds) {
  const keys = [];
  let partitionsWithRows = 0;
  for (const id of userIds) {
    const rows = await queryPartitionItems(docClient, tableName, `${PK_PREFIX}${id}`, {
      expressionAttributeNames: { '#pk': 'pk', '#sk': 'sk' },
      projectionExpression: '#pk, #sk',
    });
    if (rows.length > 0) {
      partitionsWithRows += 1;
      for (const row of rows) {
        keys.push({ pk: row.pk, sk: row.sk });
      }
    }
  }
  return { keys, partitionsWithRows };
}

async function batchDelete(docClient, tableName, keys, dryRun) {
  if (dryRun || keys.length === 0) return keys.length;
  let deleted = 0;
  for (let i = 0; i < keys.length; i += BATCH_WRITE_SIZE) {
    const chunk = keys.slice(i, i + BATCH_WRITE_SIZE);
    await docClient.send(new BatchWriteCommand({
      RequestItems: {
        [tableName]: chunk.map((Key) => ({ DeleteRequest: { Key } })),
      },
    }));
    deleted += chunk.length;
  }
  return deleted;
}

async function main() {
  const { stage, dryRun, userId } = parseArgs(process.argv);
  const { profile, table } = STAGES[stage];
  const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({
    region: 'us-east-1',
    profile,
  }));

  const userIds = userId !== undefined ? [userId] : await queryAllUserIds(docClient, table);
  const { keys, partitionsWithRows } = await collectArenaFeedbackKeys(docClient, table, userIds);

  if (userId === undefined) {
    console.log(
      `Checked ${userIds.length} USER id(s); ${partitionsWithRows} had ARENAFB# row(s)`,
    );
  }

  console.log(`Stage ${stage}: ${keys.length} ARENAFB# item(s)${dryRun ? ' (dry run)' : ''}`);
  const deleted = await batchDelete(docClient, table, keys, dryRun);
  console.log(dryRun ? `Would delete ${deleted}` : `Deleted ${deleted}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});