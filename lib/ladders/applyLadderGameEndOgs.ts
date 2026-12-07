import { GetCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { gameEndFieldsFromState } from '../gameEndMeta.js';
import { ddbDocClient } from '../ddb.js';
import { ladderGameSk, ladderPlayerSk } from './keys.js';
import { getLadderRecord, queryLadderPlayers } from './ladderStore.js';
import {
  activeMembers,
  memberRankStates,
} from './rankBoard.js';
import type { LadderFinishedGame } from './applyLadderGameEnd.js';
import type { LadderGameRecord, LadderRankChangeRecord, LadderRecord } from './types.js';
import {
  compactRanksAfterRemoval,
  computeDefenseStreakDelta,
  computeOgsRankSettlement,
} from './ogsRankSettlement.js';
import type { DefenseSlotKind } from './defenseSlots.js';
import { recordLadderPairPlayed } from './pairHistory.js';
import {
  ogsActiveCountAfterBoot,
  ogsAppendBootEvents,
  ogsPlanBootUsers,
} from './membershipRank.js';
import {
  enqueueLadderBootNotifications,
  enqueueLadderRankChangeNotifications,
} from '../notifications.js';

const TABLE = () => process.env.ABSTRACT_PLAY_TABLE!;

type PlayerRow = Record<string, unknown> & {
  userid: string;
  rank?: number;
  defenseStreak?: number;
};

function decrementDefenseSlot(
  kind: DefenseSlotKind | undefined,
): { imm: number; gen: number } {
  if (kind === 'immediate_below') {
    return { imm: -1, gen: 0 };
  }
  if (kind === 'general_below') {
    return { imm: 0, gen: -1 };
  }
  return { imm: 0, gen: 0 };
}

function winnerValid(game: LadderFinishedGame): boolean {
  return game.winner !== undefined
    && (game.winner.length === 1 || game.winner.length === 2);
}

export async function applyLadderGameEndOgs(game: LadderFinishedGame): Promise<void> {
  if (!winnerValid(game)) {
    console.warn(`applyLadderGameEndOgs: game ${game.id} invalid winner ${JSON.stringify(game.winner)}`);
    return;
  }

  const lgKey = { pk: 'LADDERGAME', sk: ladderGameSk(game.ladderId, game.id) };
  const lgRow = await ddbDocClient.send(new GetCommand({ TableName: TABLE(), Key: lgKey }));
  const ladderGame = lgRow.Item as LadderGameRecord | undefined;
  if (ladderGame === undefined || ladderGame.settled) {
    return;
  }

  const ladder = await getLadderRecord(game.ladderId);
  if (ladder === undefined) {
    return;
  }

  const now = game.gameEnded ?? Date.now();
  const gameEndKind = game.state !== undefined && game.state !== ''
    ? gameEndFieldsFromState(game.metaGame, game.state)?.gameEndKind
    : undefined;

  const members = activeMembers(await queryLadderPlayers(game.ladderId));
  const p0 = game.players[0]!.id;
  const p1 = game.players[1]!.id;

  const [row0, row1] = await Promise.all([
    ddbDocClient.send(new GetCommand({
      TableName: TABLE(),
      Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(game.ladderId, p0) },
    })),
    ddbDocClient.send(new GetCommand({
      TableName: TABLE(),
      Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(game.ladderId, p1) },
    })),
  ]);
  const player0 = row0.Item as PlayerRow | undefined;
  const player1 = row1.Item as PlayerRow | undefined;
  if (player0 === undefined || player1 === undefined) {
    return;
  }

  const slotKind = ladderGame.defenseSlotKind as DefenseSlotKind | undefined;
  const defenderId = ladderGame.defenderId as string | undefined;
  const transactItems: object[] = [];
  let rankChanges: LadderRankChangeRecord[] = [];
  let movement = 'none';
  let bootedUserids: string[] = [];
  const N0 = members.length;

  const adjustOpenGameCounts = (userId: string) => {
    const slot = userId === defenderId ? slotKind : undefined;
    const dec = decrementDefenseSlot(slot);
    const parts = ['SET lastLadderActivityAt = :now ADD activeLadderGameCount :neg'];
    const values: Record<string, unknown> = { ':now': now, ':neg': -1, ':zero': 0 };
    if (dec.imm !== 0) {
      parts.push('ADD incomingImmediateGames :dim');
      values[':dim'] = dec.imm;
    }
    if (dec.gen !== 0) {
      parts.push('ADD incomingGeneralGames :dgen');
      values[':dgen'] = dec.gen;
    }
    transactItems.push({
      Update: {
        TableName: TABLE(),
        Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(game.ladderId, userId) },
        UpdateExpression: parts.join(', '),
        ConditionExpression: 'activeLadderGameCount > :zero',
        ExpressionAttributeValues: values,
      },
    });
  };

  const applyBootPlan = (userids: string[]) => {
    bootedUserids = userids;
    const plan = ogsPlanBootUsers(members, userids);
    rankChanges = plan.rankChanges;
    for (const m of plan.rankUpdates) {
      transactItems.push({
        Update: {
          TableName: TABLE(),
          Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(game.ladderId, m.userid) },
          UpdateExpression: 'SET #r = :r',
          ExpressionAttributeNames: { '#r': 'rank' },
          ExpressionAttributeValues: { ':r': m.rank },
        },
      });
    }
    for (const pid of userids) {
      transactItems.push({
        Update: {
          TableName: TABLE(),
          Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(game.ladderId, pid) },
          UpdateExpression: 'SET membershipStatus = :left, lastLadderActivityAt = :now',
          ExpressionAttributeValues: { ':left': 'left', ':now': now },
        },
      });
    }
  };

  if (gameEndKind === 'abandoned') {
    movement = 'boot_abandoned';
    applyBootPlan([p0, p1]);
    adjustOpenGameCounts(p0);
    adjustOpenGameCounts(p1);
  } else if (gameEndKind === 'timeout' && game.winner!.length === 1) {
    movement = 'boot_timeout';
    const winnerIndex = game.winner![0]! - 1;
    const loserId = game.players[winnerIndex === 0 ? 1 : 0]!.id;
    applyBootPlan([loserId]);
    adjustOpenGameCounts(p0);
    adjustOpenGameCounts(p1);
  } else if (game.winner!.length === 1) {
    const winnerIndex = game.winner![0]! - 1;
    const loserIndex = winnerIndex === 0 ? 1 : 0;
    const winnerId = game.players[winnerIndex]!.id;
    const loserId = game.players[loserIndex]!.id;
    const winnerRow = winnerId === p0 ? player0 : player1;
    const loserRow = loserId === p0 ? player0 : player1;
    const wRank = winnerRow.rank as number | undefined;
    const lRank = loserRow.rank as number | undefined;
    if (wRank !== undefined && lRank !== undefined) {
      const streak = computeDefenseStreakDelta(
        winnerId,
        loserId,
        wRank,
        lRank,
        (winnerRow.defenseStreak as number | undefined) ?? 0,
        (loserRow.defenseStreak as number | undefined) ?? 0,
      );
      const settlement = computeOgsRankSettlement(memberRankStates(members), winnerId, loserId);
      rankChanges = settlement.rankChanges;
      movement = settlement.rankChanges.length > 0 ? 'leapfrog' : 'none';
      for (const m of settlement.next) {
        transactItems.push({
          Update: {
            TableName: TABLE(),
            Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(game.ladderId, m.userid) },
            UpdateExpression: 'SET #r = :r, lastLadderActivityAt = :now',
            ExpressionAttributeNames: { '#r': 'rank' },
            ExpressionAttributeValues: { ':r': m.rank, ':now': now },
          },
        });
      }
      transactItems.push({
        Update: {
          TableName: TABLE(),
          Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(game.ladderId, winnerId) },
          UpdateExpression: 'SET defenseStreak = :ds',
          ExpressionAttributeValues: { ':ds': streak.winnerStreakAfter ?? 0 },
        },
      });
      transactItems.push({
        Update: {
          TableName: TABLE(),
          Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(game.ladderId, loserId) },
          UpdateExpression: 'SET defenseStreak = :ds',
          ExpressionAttributeValues: { ':ds': streak.loserStreakAfter ?? 0 },
        },
      });
    }
    adjustOpenGameCounts(p0);
    adjustOpenGameCounts(p1);
  } else {
    for (const pid of [p0, p1]) {
      adjustOpenGameCounts(pid);
    }
  }

  const rankSnapshot = buildOgsRankSnapshotFields(
    game,
    rankChanges,
    player0,
    player1,
    game.winner,
  );

  transactItems.push({
    Update: buildLadderGameSettleUpdate(game, ladderGame, {
      now,
      movement,
      rankChanges,
      activeMemberCountAtSettle: N0,
      gameEndKind,
      winner: game.winner,
      ...rankSnapshot,
    }),
  });

  try {
    await ddbDocClient.send(new TransactWriteCommand({ TransactItems: transactItems }));
    await recordLadderPairPlayed(ddbDocClient, TABLE(), game.ladderId, p0, p1, now);

    await postOgsSettlementNotifications(game, ladder, rankChanges, bootedUserids, movement);

    if (bootedUserids.length > 0) {
      const remaining = ogsActiveCountAfterBoot(members, bootedUserids);
      const nextIds = (ladder.activeMemberIds ?? []).filter((id) => !bootedUserids.includes(id));
      await updateLadderActiveCounts(ladder, remaining, nextIds);
      const reason = movement;
      await ogsAppendBootEvents(
        game.ladderId,
        bootedUserids,
        rankChanges,
        remaining,
        game.id,
        reason,
      );
    }
  } catch (err: unknown) {
    const name = (err as { name?: string }).name;
    if (name === 'TransactionCanceledException') {
      const recheck = await ddbDocClient.send(new GetCommand({ TableName: TABLE(), Key: lgKey }));
      if ((recheck.Item as LadderGameRecord | undefined)?.settled) {
        return;
      }
    }
    throw err;
  }
}

async function updateLadderActiveCounts(
  ladder: LadderRecord,
  activeMemberCount: number,
  activeMemberIds: string[],
): Promise<void> {
  await ddbDocClient.send(new UpdateCommand({
    TableName: TABLE(),
    Key: { pk: 'LADDER', sk: ladder.id },
    UpdateExpression: 'SET activeMemberCount = :c, activeMemberIds = :ids',
    ExpressionAttributeValues: {
      ':c': activeMemberCount,
      ':ids': activeMemberIds,
    },
  }));
}

async function postOgsSettlementNotifications(
  game: LadderFinishedGame,
  ladder: LadderRecord,
  rankChanges: LadderRankChangeRecord[],
  bootedUserids: string[],
  movement: string,
): Promise<void> {
  try {
    if (rankChanges.length > 0) {
      await enqueueLadderRankChangeNotifications(ddbDocClient, TABLE(), {
        ladderId: game.ladderId,
        gameId: game.id,
        metaGame: game.metaGame,
        variants: game.variants,
        rankChanges,
        playerIds: [game.players[0]!.id, game.players[1]!.id],
      });
    }
    if (bootedUserids.length > 0) {
      await enqueueLadderBootNotifications(ddbDocClient, TABLE(), {
        ladderId: game.ladderId,
        gameId: game.id,
        metaGame: ladder.metaGame,
        variants: ladder.variants,
        bootedUserids,
        reason: movement,
      });
    }
  } catch (err) {
    console.warn(`applyLadderGameEndOgs: ladder rank notifications failed for game ${game.id}`, err);
  }
}

function buildOgsRankSnapshotFields(
  game: LadderFinishedGame,
  rankChanges: LadderRankChangeRecord[],
  player0: PlayerRow,
  player1: PlayerRow,
  winner?: number[],
): {
  winnerRankBefore?: number;
  winnerRankAfter?: number;
  loserRankBefore?: number;
  loserRankAfter?: number;
} {
  if (winner === undefined || winner.length !== 1) {
    return {};
  }
  const wi = winner[0]! - 1;
  const li = wi === 0 ? 1 : 0;
  const winnerId = game.players[wi]!.id;
  const loserId = game.players[li]!.id;
  const winnerRow = winnerId === player0.userid ? player0 : player1;
  const loserRow = loserId === player0.userid ? player0 : player1;
  const wResolved = resolvedRankPair(rankChanges, winnerId, winnerRow.rank as number | undefined);
  const lResolved = resolvedRankPair(rankChanges, loserId, loserRow.rank as number | undefined);
  return {
    winnerRankBefore: wResolved.before,
    winnerRankAfter: wResolved.after,
    loserRankBefore: lResolved.before,
    loserRankAfter: lResolved.after,
  };
}

function resolvedRankPair(
  rankChanges: LadderRankChangeRecord[],
  userid: string,
  rankBeforeGame: number | undefined,
): { before?: number; after?: number } {
  const change = rankChanges.find((c) => c.userid === userid);
  if (change !== undefined) {
    return { before: change.rankBefore, after: change.rankAfter };
  }
  if (rankBeforeGame !== undefined) {
    return { before: rankBeforeGame, after: rankBeforeGame };
  }
  return {};
}

function buildLadderGameSettleUpdate(
  game: LadderFinishedGame,
  ladderGame: LadderGameRecord,
  meta: {
    now: number;
    movement: string;
    rankChanges: LadderRankChangeRecord[];
    activeMemberCountAtSettle: number;
    gameEndKind?: string;
    winner?: number[];
    winnerRankBefore?: number;
    winnerRankAfter?: number;
    loserRankBefore?: number;
    loserRankAfter?: number;
  },
): Record<string, unknown> {
  const outcome = meta.winner?.length === 1 ? 'win' : 'draw';
  const values: Record<string, unknown> = {
    ':t': true,
    ':now': meta.now,
    ':f': false,
    ':outcome': outcome,
    ':movement': meta.movement,
    ':n': meta.activeMemberCountAtSettle,
    ':rc': meta.rankChanges,
    ':pids': [game.players[0]!.id, game.players[1]!.id],
    ':pnames': [
      game.players[0]?.name ?? game.players[0]!.id,
      game.players[1]?.name ?? game.players[1]!.id,
    ],
  };
  let expr = 'SET settled = :t, settledAt = :now, #o = :outcome, movement = :movement, activeMemberCountAtSettle = :n, rankChanges = :rc, playerIds = :pids, playerNames = :pnames';
  const names: Record<string, string> = { '#o': 'outcome' };
  if (meta.gameEndKind !== undefined) {
    expr += ', gameEndKind = :gek';
    values[':gek'] = meta.gameEndKind;
  }
  if (outcome === 'win' && meta.winner?.length === 1) {
    const wi = meta.winner[0]! - 1;
    const li = wi === 0 ? 1 : 0;
    values[':wid'] = game.players[wi]!.id;
    values[':lid'] = game.players[li]!.id;
    expr += ', winnerId = :wid, loserId = :lid, winnerSeat = :ws';
    values[':ws'] = meta.winner[0];
    if (meta.winnerRankBefore !== undefined) {
      expr += ', winnerRankBefore = :wrb, winnerRankAfter = :wra';
      values[':wrb'] = meta.winnerRankBefore;
      values[':wra'] = meta.winnerRankAfter ?? meta.winnerRankBefore;
    }
    if (meta.loserRankBefore !== undefined) {
      expr += ', loserRankBefore = :lrb, loserRankAfter = :lra';
      values[':lrb'] = meta.loserRankBefore;
      values[':lra'] = meta.loserRankAfter ?? meta.loserRankBefore;
    }
  }
  return {
    TableName: TABLE(),
    Key: { pk: 'LADDERGAME', sk: ladderGameSk(game.ladderId, game.id) },
    UpdateExpression: expr,
    ConditionExpression: 'attribute_not_exists(settled) OR settled = :f',
    ExpressionAttributeValues: values,
    ExpressionAttributeNames: names,
  };
}