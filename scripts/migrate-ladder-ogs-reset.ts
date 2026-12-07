#!/usr/bin/env npx tsx
/**
 * OGS ladder turnover: detach GAME.ladderId, delete LADDERGAME/LADDERPOOL/LADDERPAIR,
 * re-seed integer ranks on active members, strip legacy point/decay fields.
 *
 *   ABSTRACT_PLAY_TABLE=abstract-play-dev AWS_PROFILE=AbstractPlayDev \
 *     npx tsx scripts/migrate-ladder-ogs-reset.ts --dry-run
 *
 *   ... --live [--ladderId <uuid>]
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  BatchWriteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { buildOgsMigratePlan, planOgsPlayerRanks } from '../lib/ladders/migrateOgsReset.js';
import type { LadderPlayerRecord, LadderRecord } from '../lib/ladders/types.js';

const REGION = 'us-east-1';

type Args = {
  live: boolean;
  ladderId?: string;
  stage: string;
};

function parseArgs(argv: string[]): Args {
  const args: Args = { live: false, stage: 'dev' };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--live') {
      args.live = true;
    } else if (arg === '--dry-run') {
      args.live = false;
    } else if (arg === '--stage' && argv[i + 1]) {
      args.stage = argv[++i]!;
    } else if (arg === '--ladderId' && argv[i + 1]) {
      args.ladderId = argv[++i];
    } else if (arg === '--help' || arg === '-h') {
      console.error(`Usage: npx tsx scripts/migrate-ladder-ogs-reset.ts [--stage dev|prod] [--ladderId <uuid>] [--dry-run|--live]

Default: dry-run. Requires ABSTRACT_PLAY_TABLE or --stage (abstract-play-<stage>).`);
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(1);
    }
  }
  return args;
}

function tableForStage(stage: string): string {
  if (process.env.ABSTRACT_PLAY_TABLE) {
    return process.env.ABSTRACT_PLAY_TABLE;
  }
  return stage === 'prod' ? 'abstract-play-prod' : 'abstract-play-dev';
}

async function queryAll(
  client: DynamoDBDocumentClient,
  tableName: string,
  pk: string,
  skPrefix?: string,
): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [];
  let lastKey: Record<string, unknown> | undefined;
  const values: Record<string, unknown> = { ':pk': pk };
  const names: Record<string, string> = { '#pk': 'pk' };
  let condition = '#pk = :pk';
  if (skPrefix !== undefined) {
    values[':sk'] = skPrefix;
    names['#sk'] = 'sk';
    condition += ' AND begins_with(#sk, :sk)';
  }
  do {
    const result = await client.send(new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: condition,
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
      ExclusiveStartKey: lastKey,
    }));
    if (result.Items) {
      items.push(...result.Items);
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  return items;
}

async function batchDelete(
  client: DynamoDBDocumentClient,
  tableName: string,
  keys: { pk: string; sk: string }[],
  live: boolean,
): Promise<number> {
  let deleted = 0;
  for (let i = 0; i < keys.length; i += 25) {
    const chunk = keys.slice(i, i + 25);
    if (live) {
      await client.send(new BatchWriteCommand({
        RequestItems: {
          [tableName]: chunk.map((Key) => ({
            DeleteRequest: { Key },
          })),
        },
      }));
    }
    deleted += chunk.length;
  }
  return deleted;
}

async function migrateOneLadder(
  client: DynamoDBDocumentClient,
  tableName: string,
  ladder: LadderRecord,
  live: boolean,
): Promise<Record<string, unknown>> {
  const ladderId = ladder.id;
  const metaGame = ladder.metaGame;

  const links = await queryAll(client, tableName, 'LADDERGAME', `${ladderId}#`);
  const players = (await queryAll(client, tableName, 'LADDERPLAYER', `${ladderId}#`)) as LadderPlayerRecord[];
  const poolRows = await queryAll(client, tableName, 'LADDERPOOL', `${ladderId}#`);
  const pairRows = await queryAll(client, tableName, 'LADDERPAIR', `${ladderId}#`);

  let gamesDetached = 0;
  const missingGames: string[] = [];
  for (const link of links) {
    const gameId = link.gameId as string;
    if (gameId === undefined) {
      continue;
    }
    const gameKey = { pk: 'GAME', sk: `${metaGame}#0#${gameId}` };
    if (live) {
      try {
        await client.send(new UpdateCommand({
          TableName: tableName,
          Key: gameKey,
          UpdateExpression: 'REMOVE ladderId, ladderSeries',
          ConditionExpression: 'attribute_exists(pk)',
        }));
        gamesDetached += 1;
      } catch {
        missingGames.push(gameId);
      }
    } else {
      const row = await client.send(new GetCommand({ TableName: tableName, Key: gameKey }));
      if (row.Item?.ladderId !== undefined) {
        gamesDetached += 1;
      } else if (row.Item === undefined) {
        missingGames.push(gameId);
      }
    }
  }

  const rankMap = planOgsPlayerRanks(ladder, players);
  const plan = buildOgsMigratePlan(
    ladder,
    players,
    links.length,
    poolRows.length,
    pairRows.length,
    gamesDetached,
  );

  if (live) {
    await batchDelete(
      client,
      tableName,
      links.map((row) => ({ pk: 'LADDERGAME', sk: row.sk as string })),
      true,
    );
    await batchDelete(
      client,
      tableName,
      poolRows.map((row) => ({ pk: 'LADDERPOOL', sk: row.sk as string })),
      true,
    );
    await batchDelete(
      client,
      tableName,
      pairRows.map((row) => ({ pk: 'LADDERPAIR', sk: row.sk as string })),
      true,
    );

    for (const player of players) {
      const sk = player.sk;
      const parts: string[] = [
        'SET activeLadderGameCount = :zero, defenseStreak = :zero, incomingImmediateGames = :zero, incomingGeneralGames = :zero',
      ];
      const values: Record<string, unknown> = { ':zero': 0 };
      const names: Record<string, string> = {};
      const removes = ['points', 'lastDecayAt'];

      if (player.membershipStatus === 'active' && rankMap !== undefined) {
        const rank = rankMap.get(player.userid);
        if (rank !== undefined) {
          parts.push('#rank = :rank');
          names['#rank'] = 'rank';
          values[':rank'] = rank;
        } else {
          removes.push('rank');
        }
      } else {
        removes.push('rank');
      }

      let expr = parts.join(', ');
      if (removes.length > 0) {
        expr += ` REMOVE ${removes.join(', ')}`;
      }

      await client.send(new UpdateCommand({
        TableName: tableName,
        Key: { pk: 'LADDERPLAYER', sk },
        UpdateExpression: expr,
        ...(Object.keys(names).length > 0 ? { ExpressionAttributeNames: names } : {}),
        ExpressionAttributeValues: values,
      }));
    }
  }

  return {
    ...plan,
    missingGameRows: missingGames,
    live,
  };
}

async function main() {
  const args = parseArgs(process.argv);
  const tableName = tableForStage(args.stage);
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

  let ladderList: LadderRecord[];
  if (args.ladderId !== undefined) {
    const one = await client.send(new GetCommand({
      TableName: tableName,
      Key: { pk: 'LADDER', sk: args.ladderId },
    }));
    if (one.Item === undefined) {
      console.error(`Ladder ${args.ladderId} not found`);
      process.exit(1);
    }
    ladderList = [{ ...(one.Item as LadderRecord), id: args.ladderId }];
  } else {
    ladderList = (await queryAll(client, tableName, 'LADDER')).map((row) => ({
      ...(row as LadderRecord),
      id: row.sk as string,
    }));
  }

  const results: Record<string, unknown>[] = [];
  for (const ladder of ladderList) {
    const rec = await migrateOneLadder(client, tableName, ladder, args.live);
    results.push(rec);
  }

  const summary = {
    tableName,
    live: args.live,
    ladderCount: ladderList.length,
    totals: results.reduce(
      (acc, row) => {
        acc.ladderGamesDeleted += row.ladderGamesDeleted as number;
        acc.gamesDetached += row.gamesDetached as number;
        acc.poolRowsDeleted += row.poolRowsDeleted as number;
        acc.pairRowsDeleted += row.pairRowsDeleted as number;
        acc.playersRanked += row.playersRanked as number;
        return acc;
      },
      {
        ladderGamesDeleted: 0,
        gamesDetached: 0,
        poolRowsDeleted: 0,
        pairRowsDeleted: 0,
        playersRanked: 0,
      },
    ),
    ladders: results,
  };

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});