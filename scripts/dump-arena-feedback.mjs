#!/usr/bin/env node
/* eslint-env node */
/**
 * Dump arena post-game feedback rows (ARENAFB#*) as JSONL.
 *
 * One partition per user (pk = ARENAFB#<userId>). Loads via USER directory Query
 * and per-user partition Query — no full-table Scan.
 *
 *   node scripts/dump-arena-feedback.mjs [--stage dev|prod] [--from YYYY-MM-DD] [--to YYYY-MM-DD]
 *   node scripts/dump-arena-feedback.mjs --stage prod --user-id <cognitoSub>
 *
 * Requires AWS profile AbstractPlayDev or AbstractPlayProd.
 */
import { createWriteStream } from 'node:fs';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { queryPartitionItems } from './lib/ddb-query-partition.mjs';

const PK_PREFIX = 'ARENAFB#';

const STAGES = {
  dev: { profile: 'AbstractPlayDev', table: 'abstract-play-dev' },
  prod: { profile: 'AbstractPlayProd', table: 'abstract-play-prod' },
};

function usage() {
  console.error(`Usage: node scripts/dump-arena-feedback.mjs [options]

Options:
  --stage dev|prod     Table + profile (default: dev)
  --from YYYY-MM-DD    Inclusive UTC start (server ts)
  --to YYYY-MM-DD      Inclusive UTC end
  --user-id <sub>      Dump one user's ARENAFB# partition only
  --out <path>         Write to file (default: stdout)
  --help, -h
`);
  process.exit(1);
}

function parseDateKey(value, label) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    console.error(`Invalid ${label}: ${value}`);
    usage();
  }
  const [y, m, d] = value.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function parseArgs(argv) {
  let stage = 'dev';
  let fromMs;
  let toMs;
  let outPath;
  let userId;

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') usage();
    else if (arg === '--stage' && argv[i + 1]) stage = argv[++i];
    else if (arg === '--from' && argv[i + 1]) fromMs = parseDateKey(argv[++i], '--from');
    else if (arg === '--to' && argv[i + 1]) {
      const start = parseDateKey(argv[++i], '--to');
      toMs = start + 86_400_000 - 1;
    } else if (arg === '--out' && argv[i + 1]) outPath = argv[++i];
    else if (arg === '--user-id' && argv[i + 1]) userId = argv[++i];
    else usage();
  }

  if (!STAGES[stage]) {
    console.error(`Invalid --stage: ${stage}`);
    usage();
  }
  return { stage, fromMs, toMs, outPath, userId };
}

function exportRow(item) {
  return {
    ts: item.ts,
    userId: String(item.pk).slice(PK_PREFIX.length),
    metaGame: item.metaGame,
    gameId: item.gameId,
    arenaTcId: item.arenaTcId,
    tier: item.tier,
    clockFairness: item.clockFairness,
    responsiveness: item.responsiveness,
    tcFit: item.tcFit,
    unfairFlag: item.unfairFlag,
    queueAgain: item.queueAgain,
    comment: item.comment,
  };
}

function inTimeRange(ts, fromMs, toMs) {
  if (fromMs !== undefined && ts < fromMs) {
    return false;
  }
  if (toMs !== undefined && ts > toMs) {
    return false;
  }
  return true;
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
        process.stderr.write(`\r  queried USER rows: ${userIds.length}`);
      }
    },
  });
  if (userIds.length >= 500) {
    process.stderr.write('\n');
  }
  return userIds;
}

async function main() {
  const { stage, fromMs, toMs, outPath, userId } = parseArgs(process.argv);
  const cfg = STAGES[stage];
  process.env.AWS_PROFILE = cfg.profile;

  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));
  const out = outPath ? createWriteStream(outPath, { encoding: 'utf8' }) : process.stdout;

  const userIds = userId !== undefined ? [userId] : await queryAllUserIds(doc, cfg.table);
  let count = 0;
  let partitionsWithRows = 0;

  for (const id of userIds) {
    const items = await queryPartitionItems(doc, cfg.table, `${PK_PREFIX}${id}`);
    let wroteFromPartition = 0;
    for (const item of items) {
      const ts = Number(item.ts);
      if (!Number.isFinite(ts) || !inTimeRange(ts, fromMs, toMs)) {
        continue;
      }
      out.write(`${JSON.stringify(exportRow(item))}\n`);
      count += 1;
      wroteFromPartition += 1;
    }
    if (wroteFromPartition > 0) {
      partitionsWithRows += 1;
    }
  }

  if (userId === undefined) {
    console.error(
      `  checked ${userIds.length} USER id(s); ${partitionsWithRows} had matching ARENAFB# row(s)`,
    );
  }

  if (outPath) {
    out.end();
  }
  console.error(`\nWrote ${count} arena feedback row(s) (${stage}).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});