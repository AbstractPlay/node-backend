#!/usr/bin/env node
/**
 * Remove legacy per-ladder `tuning` attribute from LADDER rows (platform tuning lives in code).
 *
 * Usage:
 *   npm run strip-ladder-tuning -- --stage dev [--dry-run]
 *   npm run strip-ladder-tuning -- --stage prod --live
 *   npm run strip-ladder-tuning -- --stage prod --status active --live
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';

const REGION = 'us-east-1';

function tableNameForStage(stage) {
  if (stage === 'prod') {
    return process.env.ABSTRACT_PLAY_TABLE_PROD ?? 'abstract-play-prod';
  }
  return process.env.ABSTRACT_PLAY_TABLE ?? 'abstract-play-dev';
}

function parseArgs(argv) {
  const args = {
    stage: 'dev',
    live: false,
    status: 'all',
  };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--stage' && argv[i + 1]) {
      args.stage = argv[++i];
    } else if (arg === '--status' && argv[i + 1]) {
      args.status = argv[++i];
    } else if (arg === '--live') {
      args.live = true;
    } else if (arg === '--dry-run') {
      args.live = false;
    } else if (arg === '--help' || arg === '-h') {
      console.error(`Usage: npm run strip-ladder-tuning -- --stage dev|prod [--status all|active|forming|suspended] [--dry-run|--live]

Removes the \`tuning\` map from each matching LADDER item. Default is dry-run.`);
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(1);
    }
  }
  return args;
}

async function queryLadders(client, tableName) {
  const items = [];
  let lastKey;
  do {
    const result = await client.send(new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: '#pk = :pk',
      ExpressionAttributeNames: { '#pk': 'pk' },
      ExpressionAttributeValues: { ':pk': 'LADDER' },
      ExclusiveStartKey: lastKey,
    }));
    if (result.Items) {
      items.push(...result.Items);
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  return items;
}

async function main() {
  const args = parseArgs(process.argv);
  const tableName = tableNameForStage(args.stage);
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

  const rows = await queryLadders(client, tableName);
  const filtered = args.status === 'all'
    ? rows
    : rows.filter((row) => row.status === args.status);

  const toStrip = filtered.filter((row) => row.tuning !== undefined);

  const report = {
    tableName,
    stage: args.stage,
    statusFilter: args.status,
    live: args.live,
    laddersScanned: filtered.length,
    laddersWithTuning: toStrip.length,
    stripped: 0,
    ladderIds: toStrip.map((row) => ({
      ladderId: row.sk,
      metaGame: row.metaGame,
      status: row.status,
    })),
  };

  for (const row of toStrip) {
    if (args.live) {
      await client.send(new UpdateCommand({
        TableName: tableName,
        Key: { pk: 'LADDER', sk: row.sk },
        UpdateExpression: 'REMOVE #tuning',
        ExpressionAttributeNames: { '#tuning': 'tuning' },
      }));
    }
    report.stripped += 1;
  }

  console.log(JSON.stringify(report, null, 2));
  if (!args.live && report.stripped > 0) {
    console.error('Dry run — re-run with --live to apply');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});