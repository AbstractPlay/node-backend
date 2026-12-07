import type { DefenseSlotKind } from './defenseSlots.js';
import { canOpenDefenseSlot, classifyDefenseSlot } from './defenseSlots.js';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import {
  assertActiveLadderMember,
  assertNotOnVacation,
  assertRematchAllowed,
  eligibilityMessage,
  type LadderEligibilityReject,
} from './eligibility.js';
import { getOpenLadderGameCountBetween } from './pairHistory.js';
import { effectiveOgsLadderTuning } from './ogsTuning.js';
import { effectiveLadderTuning } from './tuning.js';
import { isDefenderWithinRankReach } from './rankReach.js';
import type { LadderPlayerRecord, LadderRecord } from './types.js';
import { usesIntegerRankLadder } from './rankBoard.js';

export type ChallengeBlockReason =
  | LadderEligibilityReject
  | 'no_defense_slot'
  | 'not_ranked_yet';

export function assertOgsRankChallengeReach(
  challenger: LadderPlayerRecord,
  defender: LadderPlayerRecord,
): ChallengeBlockReason | null {
  const cr = challenger.rank;
  const dr = defender.rank;
  if (cr === undefined || dr === undefined) {
    return 'not_ranked_yet';
  }
  if (!isDefenderWithinRankReach(cr, dr)) {
    return 'out_of_reach';
  }
  return null;
}

export function assertOgsDefenseSlot(
  challenger: LadderPlayerRecord,
  defender: LadderPlayerRecord,
): ChallengeBlockReason | null {
  const cr = challenger.rank;
  const dr = defender.rank;
  if (cr === undefined || dr === undefined) {
    return 'not_ranked_yet';
  }
  const counters = {
    incomingImmediateGames: defender.incomingImmediateGames ?? 0,
    incomingGeneralGames: defender.incomingGeneralGames ?? 0,
  };
  if (!canOpenDefenseSlot(cr, dr, counters)) {
    return 'no_defense_slot';
  }
  return null;
}

export function canChallengeOpponentOgs(
  ladder: LadderRecord,
  challenger: LadderPlayerRecord,
  defender: LadderPlayerRecord,
): ChallengeBlockReason | null {
  if (ladder.status !== 'active') {
    return 'ladder_not_active';
  }
  if (!usesIntegerRankLadder(ladder)) {
    return 'not_ranked_yet';
  }
  const reach = assertOgsRankChallengeReach(challenger, defender);
  if (reach !== null) {
    return reach;
  }
  return assertOgsDefenseSlot(challenger, defender);
}

export function defenseSlotKindForPair(
  challenger: LadderPlayerRecord,
  defender: LadderPlayerRecord,
): DefenseSlotKind | undefined {
  if (challenger.rank === undefined || defender.rank === undefined) {
    return undefined;
  }
  return classifyDefenseSlot(challenger.rank, defender.rank);
}

export function ogsEligibilityMessage(reason: ChallengeBlockReason): string {
  switch (reason) {
    case 'no_defense_slot':
      return 'Opponent has no open defense slot';
    case 'not_ranked_yet':
      return 'Challenge rank is assigned when the ladder activates';
    default:
      return eligibilityMessageFallback(reason);
  }
}

function eligibilityMessageFallback(
  reason: ChallengeBlockReason,
): string {
  const known: LadderEligibilityReject[] = [
    'ladder_not_found',
    'ladder_not_active',
    'not_active_member',
    'opponent_not_active_member',
    'out_of_reach',
    'on_vacation',
    'opponent_on_vacation',
    'rematch_cooldown',
    'open_ladder_game_between_players',
    'alone_on_ladder',
  ];
  if ((known as string[]).includes(reason)) {
    return eligibilityMessage(reason as LadderEligibilityReject);
  }
  return 'Not eligible for ladder matchmaking';
}

export async function opponentPassesOgsLadderGuards(ctx: {
  client: DynamoDBDocumentClient;
  tableName: string;
  ladder: LadderRecord;
  caller: LadderPlayerRecord;
  opponent: LadderPlayerRecord;
  now: number;
}): Promise<ChallengeBlockReason | null> {
  const { client, tableName, ladder, caller, opponent, now } = ctx;
  if (opponent.userid === caller.userid) {
    return 'alone_on_ladder';
  }
  if (assertActiveLadderMember(opponent) !== null) {
    return 'opponent_not_active_member';
  }
  const ogs = canChallengeOpponentOgs(ladder, caller, opponent);
  if (ogs !== null) {
    return ogs;
  }
  const vacCaller = await assertNotOnVacation(client, tableName, caller.userid, now, 'caller');
  if (vacCaller !== null) {
    return vacCaller;
  }
  const vacOpp = await assertNotOnVacation(client, tableName, opponent.userid, now, 'opponent');
  if (vacOpp !== null) {
    return vacOpp;
  }
  const openBetween = await getOpenLadderGameCountBetween(
    client,
    tableName,
    ladder.id,
    caller.userid,
    opponent.userid,
  );
  if (openBetween > 0) {
    return 'open_ladder_game_between_players';
  }
  const rematch = await assertRematchAllowed(
    client,
    tableName,
    ladder.id,
    caller.userid,
    opponent.userid,
    { ...effectiveLadderTuning(), rematchCooldownDays: effectiveOgsLadderTuning().rematchCooldownDays },
    now,
  );
  if (rematch !== null) {
    return rematch;
  }
  return null;
}