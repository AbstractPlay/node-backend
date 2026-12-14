#!/usr/bin/env node
/* eslint-env node */
/**
 * Purge preview-era Game Move layout feedback events from DynamoDB.
 *
 * Deletes items under pk LAYOUTFB#<userId> (one partition per user).
 * Preview analytics (`log_layout_feedback_event`, layout-feedback-analytics cron)
 * were removed in permanent-layouts Phase 3; S3 rollups under
 * gamemove-layout/analytics/ are kept as an archive.
 *
 * Discovers rows via USER directory Query and per-user partition Query — no Scan.
 *
 * Usage:
 *   node scripts/purge-layout-feedback-events.mjs [--stage dev|prod] [--dry-run]
 *     [--user-id <cognitoSub>]
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  BatchWriteCommand,
  DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import { queryPartitionItems } from './lib/ddb-query-partition.mjs';

const LAYOUT_FB_PK_PREFIX = 'LAYOUTFB#';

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

const BATCH_WRITE_SIZE = 25;
const BATCH_RETRY_MS = 200;

function usage() {
  console.error(`Usage: node scripts/purge-layout-feedback-events.mjs [options]

Options:
  --stage dev|prod          AWS profile + DynamoDB table (default: dev)
  --dry-run                 Count actions only; do not write
  --user-id <cognitoSub>    Delete one user's LAYOUTFB# partition only
  --help, -h                Show this help
`);
  process.exit(1);
}

function parseArgs(argv) {
  let stage = 'dev';
  let dryRun = false;
  let userId;

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      usage();
    } else if (arg === '--stage' && argv[i + 1]) {
      stage = argv[++i];
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--user-id' && argv[i + 1]) {
      userId = argv[++i];
    } else {
      console.error(`Unknown argument: ${arg}`);
      usage();
    }
  }

  if (!STAGES[stage]) {
    console.error(`Invalid --stage: ${stage}`);
    usage();
  }

  return { stage, dryRun, userId };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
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

async function collectLayoutFeedbackKeys(docClient, tableName, userIds) {
  const keys = [];
  let partitionsWithRows = 0;
  for (const id of userIds) {
    const rows = await queryPartitionItems(docClient, tableName, `${LAYOUT_FB_PK_PREFIX}${id}`, {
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

async function batchDeleteKeys(docClient, tableName, keys, dryRun) {
  if (keys.length === 0) {
    return 0;
  }
  if (dryRun) {
    return keys.length;
  }

  let deleted = 0;
  for (let i = 0; i < keys.length; i += BATCH_WRITE_SIZE) {
    let pending = keys.slice(i, i + BATCH_WRITE_SIZE);

    while (pending.length > 0) {
      const result = await docClient.send(new BatchWriteCommand({
        RequestItems: {
          [tableName]: pending.map(key => ({ DeleteRequest: { Key: key } })),
        },
      }));

      const unprocessed = result.UnprocessedItems?.[tableName] ?? [];
      deleted += pending.length - unprocessed.length;
      pending = unprocessed.map(req => req.DeleteRequest.Key);
      if (pending.length > 0) {
        await sleep(BATCH_RETRY_MS);
      }
    }
  }

  return deleted;
}

async function main() {
  const { stage, dryRun, userId } = parseArgs(process.argv);
  const { profile, table } = STAGES[stage];

  const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({
    region: 'us-east-1',
    profile,
  }), {
    marshallOptions: {
      convertEmptyValues: false,
      removeUndefinedValues: true,
    },
  });

  console.log(`Stage: ${stage}`);
  console.log(`Table: ${table}`);
  console.log(`Profile: ${profile}`);
  console.log(`Dry run: ${dryRun}`);
  if (userId) {
    console.log(`User id: ${userId}`);
  }

  console.log('\nPurging LAYOUTFB# layout feedback events…');

  const userIds = userId !== undefined ? [userId] : await queryAllUserIds(docClient, table);
  const { keys, partitionsWithRows } = await collectLayoutFeedbackKeys(docClient, table, userIds);

  if (userId === undefined) {
    console.log(
      `  checked ${userIds.length} USER id(s); ${partitionsWithRows} had LAYOUTFB# row(s)`,
    );
  } else {
    console.log(`  partitions with rows: ${partitionsWithRows}`);
  }
  console.log(`  found ${keys.length} item(s)`);

  const deleted = await batchDeleteKeys(docClient, table, keys, dryRun);
  console.log('\nLAYOUTFB# purge:');
  console.log(`  deleted: ${deleted}${dryRun ? ' (dry run)' : ''}`);
  console.log('\nDone.');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});