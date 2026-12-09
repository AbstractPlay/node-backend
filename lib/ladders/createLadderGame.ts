import { DeleteCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { v4 as uuid } from 'uuid';
import {
  AUTOMATED_TOURNAMENT_CLOCK_INC,
  AUTOMATED_TOURNAMENT_CLOCK_MAX,
  tournamentInitialBankMs,
} from '../tournaments/clock.js';
import {
  buildTournamentGamePlayers,
  type TournamentPairingPlayer,
} from '../tournaments/createTournamentPairingGame.js';
import { prepareGameStateForStorage } from '../gameState.js';
import { gameinfo, GameFactory } from '@abstractplay/gameslib';
import { initialToMove } from '../games/initialToMove.js';
import { enqueueGameStartNotifications } from '../notifications.js';
import { getLadderRecord } from './ladderStore.js';
import { ladderGameSk, ladderPlayerSk, ladderSeriesSk } from './keys.js';
import { ladderPairOpenGameIncrementTransactItem } from './pairHistory.js';
import { effectiveLadderTuning } from './tuning.js';
import { isOgsLadderRankMode } from './ladderRankMode.js';
import type { DefenseSlotKind } from './defenseSlots.js';
import { effectiveOgsLadderTuning } from './ogsTuning.js';

export type CreateLadderGameOgsMeta = {
  challengerId: string;
  defenderId: string;
  defenseSlotKind: DefenseSlotKind;
};

export type CreateLadderGameParams = {
  client: DynamoDBDocumentClient;
  tableName: string;
  ladderId: string;
  players: [TournamentPairingPlayer, TournamentPairingPlayer];
  gameId?: string;
  now?: number;
  ogs?: CreateLadderGameOgsMeta;
};

export async function createLadderGame(params: CreateLadderGameParams): Promise<{ gameId: string }> {
  const {
    client,
    tableName,
    ladderId,
    players,
  } = params;
  const now = params.now ?? Date.now();
  const gameId = params.gameId ?? uuid();

  const ladder = await getLadderRecord(ladderId);
  if (ladder === undefined) {
    throw new Error(`Unknown ladder ${ladderId}`);
  }
  const ogsMode = isOgsLadderRankMode() || params.ogs !== undefined;
  const maxGames = effectiveLadderTuning().maxConcurrentLadderGames;
  const ogsTuning = effectiveOgsLadderTuning();
  const metaGame = ladder.metaGame;
  const variants = ladder.variants;
  const clockStart = AUTOMATED_TOURNAMENT_CLOCK_MAX;
  const clockInc = AUTOMATED_TOURNAMENT_CLOCK_INC;
  const clockMax = AUTOMATED_TOURNAMENT_CLOCK_MAX;
  const bankMs = tournamentInitialBankMs(clockMax);
  const pairingPlayers: [TournamentPairingPlayer, TournamentPairingPlayer] = [
    { ...players[0], time: bankMs },
    { ...players[1], time: bankMs },
  ];

  const gamePlayers = buildTournamentGamePlayers(metaGame, pairingPlayers);
  const info = gameinfo.get(metaGame);

  let engine;
  if (info && info.playercounts.length > 1) {
    engine = GameFactory(metaGame, 2, variants);
  } else {
    engine = GameFactory(metaGame, undefined, variants);
  }
  if (!engine) {
    throw new Error(`Unknown metaGame ${metaGame}`);
  }
  const whoseTurn = initialToMove(engine, metaGame, gamePlayers.length, variants);
  const state = engine.serialize();
  const gameSk = `${metaGame}#0#${gameId}`;
  const seriesKey = ladderSeriesSk(metaGame, variants);

  const gameItem: Record<string, unknown> = {
    pk: 'GAME',
    sk: gameSk,
    id: gameId,
    metaGame,
    numPlayers: 2,
    rated: true,
    players: gamePlayers,
    clockStart,
    clockInc,
    clockMax,
    clockHard: true,
    state,
    toMove: whoseTurn,
    lastMoveTime: now,
    gameStarted: now,
    variants: engine.variants,
    ladderId,
    ladderSeries: seriesKey,
  };

  const ogsMeta = params.ogs;
  const ladderGameItem: Record<string, unknown> = {
    pk: 'LADDERGAME',
    sk: ladderGameSk(ladderId, gameId),
    ladderId,
    gameId,
    settled: false,
    ...(ogsMeta !== undefined
      ? {
        challengerId: ogsMeta.challengerId,
        defenderId: ogsMeta.defenderId,
        defenseSlotKind: ogsMeta.defenseSlotKind,
      }
      : {}),
  };

  const playerUpdates = ogsMode && ogsMeta !== undefined
    ? ogsPlayerTransactUpdates(
      tableName,
      ladderId,
      players,
      ogsMeta,
      ogsTuning.generalDefenseSlots,
    )
    : [
      {
        Update: {
          TableName: tableName,
          Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(ladderId, players[0].id) },
          ConditionExpression: 'membershipStatus = :active AND activeLadderGameCount < :max',
          UpdateExpression: 'ADD activeLadderGameCount :one',
          ExpressionAttributeValues: { ':active': 'active', ':max': maxGames, ':one': 1 },
        },
      },
      {
        Update: {
          TableName: tableName,
          Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(ladderId, players[1].id) },
          ConditionExpression: 'membershipStatus = :active AND activeLadderGameCount < :max',
          UpdateExpression: 'ADD activeLadderGameCount :one',
          ExpressionAttributeValues: { ':active': 'active', ':max': maxGames, ':one': 1 },
        },
      },
    ];

  const transactItems = [
    ...playerUpdates,
    {
      Put: {
        TableName: tableName,
        Item: prepareGameStateForStorage(gameItem as { state: string }),
        ConditionExpression: 'attribute_not_exists(pk)',
      },
    },
    {
      Put: {
        TableName: tableName,
        Item: ladderGameItem,
        ConditionExpression: 'attribute_not_exists(pk)',
      },
    },
    ladderPairOpenGameIncrementTransactItem(
      tableName,
      ladderId,
      players[0].id,
      players[1].id,
    ),
  ];

  await client.send(new TransactWriteCommand({ TransactItems: transactItems }));

  await enqueueGameStartNotifications(client, tableName, {
    id: gameId,
    metaGame,
    variants: engine.variants,
    players: gamePlayers.map(p => ({ id: p.id, name: p.name })),
  });

  return { gameId };
}

function ogsPlayerTransactUpdates(
  tableName: string,
  ladderId: string,
  players: [TournamentPairingPlayer, TournamentPairingPlayer],
  ogs: CreateLadderGameOgsMeta,
  generalSlots: number,
): object[] {
  const challengerSeat = players.findIndex((p) => p.id === ogs.challengerId);
  const defenderSeat = players.findIndex((p) => p.id === ogs.defenderId);
  if (challengerSeat < 0 || defenderSeat < 0) {
    throw new Error('OGS ladder game players must include challenger and defender');
  }
  const challengerUpdate = {
    Update: {
      TableName: tableName,
      Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(ladderId, ogs.challengerId) },
      ConditionExpression: 'membershipStatus = :active',
      UpdateExpression: 'ADD activeLadderGameCount :one',
      ExpressionAttributeValues: { ':active': 'active', ':one': 1 },
    },
  };
  const isImmediate = ogs.defenseSlotKind === 'immediate_below';
  const defenderCondition = isImmediate
    ? 'membershipStatus = :active'
    : 'membershipStatus = :active AND (attribute_not_exists(incomingGeneralGames) OR incomingGeneralGames < :genMax) AND (if_not_exists(incomingImmediateGames, :zero) + if_not_exists(incomingGeneralGames, :zero) < :maxSlots)';
  const defenderValues: Record<string, unknown> = isImmediate
    ? { ':active': 'active', ':one': 1 }
    : {
      ':active': 'active',
      ':one': 1,
      ':zero': 0,
      ':genMax': generalSlots,
      ':maxSlots': effectiveOgsLadderTuning().maxDefenseSlots,
    };
  let defenderExpr = 'ADD activeLadderGameCount :one';
  if (isImmediate) {
    defenderExpr += ', incomingImmediateGames :one';
  } else {
    defenderExpr += ', incomingGeneralGames :one';
  }
  const defenderUpdate = {
    Update: {
      TableName: tableName,
      Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(ladderId, ogs.defenderId) },
      ConditionExpression: defenderCondition,
      UpdateExpression: defenderExpr,
      ExpressionAttributeValues: defenderValues,
    },
  };
  return [challengerUpdate, defenderUpdate];
}

/** Dequeue both players from pool (Phase 2); safe no-op if missing. */
export async function dequeueLadderPool(
  client: DynamoDBDocumentClient,
  tableName: string,
  ladderId: string,
  userIds: string[],
): Promise<void> {
  for (const userid of userIds) {
    try {
      await client.send(new DeleteCommand({
        TableName: tableName,
        Key: { pk: 'LADDERPOOL', sk: `${ladderId}#${userid}` },
      }));
    } catch {
      // pool row may be absent
    }
  }
}
