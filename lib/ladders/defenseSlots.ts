import { lintHandBuiltDynamoConditionExpression } from './dynamoHandBuiltExpression.js';
import { effectiveOgsLadderTuning } from './ogsTuning.js';

export type DefenseSlotKind = 'immediate_below' | 'general_below';

export type DefenderSlotCounters = {
  incomingImmediateGames: number;
  incomingGeneralGames: number;
};

export function classifyDefenseSlot(
  challengerRank: number,
  defenderRank: number,
): DefenseSlotKind | undefined {
  if (challengerRank <= defenderRank) {
    return undefined;
  }
  if (challengerRank === defenderRank + 1) {
    return 'immediate_below';
  }
  return 'general_below';
}

export function canOpenDefenseSlot(
  challengerRank: number,
  defenderRank: number,
  counters: DefenderSlotCounters,
): boolean {
  const kind = classifyDefenseSlot(challengerRank, defenderRank);
  if (kind === undefined) {
    return false;
  }
  const tuning = effectiveOgsLadderTuning();
  if (kind === 'immediate_below') {
    // Reserved pursuer slot: eligibility is duplicate-pair + reach (checked elsewhere).
    // Do not gate on incomingImmediateGames — an open game started when another member
    // held rank+1 still increments that counter until settle.
    return true;
  }
  const total = counters.incomingImmediateGames + counters.incomingGeneralGames;
  if (total >= tuning.maxDefenseSlots) {
    return false;
  }
  return counters.incomingGeneralGames < tuning.generalDefenseSlots;
}

/**
 * DynamoDB ConditionExpression for incrementing `incomingGeneralGames` on settle-cap re-check.
 * ConditionExpression cannot use `+`; equivalent to `imm + gen < maxDefenseSlots` with `gen < generalDefenseSlots`.
 */
export function ogsGeneralBelowDefenderTransactCondition(): string {
  const incomingImmediateCap =
    '(attribute_not_exists(incomingImmediateGames) OR incomingImmediateGames < :immBelowMax '
    + 'OR (incomingImmediateGames = :immAtGenZeroCap AND (attribute_not_exists(incomingGeneralGames) OR incomingGeneralGames = :zero)))';
  const expression = [
    'membershipStatus = :active',
    '(attribute_not_exists(incomingGeneralGames) OR incomingGeneralGames < :genMax)',
    incomingImmediateCap,
  ].join(' AND ');
  lintHandBuiltDynamoConditionExpression(expression);
  return expression;
}

export function ogsGeneralBelowDefenderTransactValues(
  generalDefenseSlots: number,
  maxDefenseSlots: number,
): Record<string, number | string> {
  const immAtGenZeroCap = maxDefenseSlots - 1;
  return {
    ':active': 'active',
    ':zero': 0,
    ':genMax': generalDefenseSlots,
    ':immBelowMax': immAtGenZeroCap,
    ':immAtGenZeroCap': immAtGenZeroCap,
  };
}

/** Mirrors ogsGeneralBelowDefenderTransactCondition for tests (pre-increment counters). */
export function generalBelowDefenseTransactWouldPermit(
  counters: DefenderSlotCounters,
  generalDefenseSlots: number,
  maxDefenseSlots: number,
): boolean {
  const imm = counters.incomingImmediateGames ?? 0;
  const gen = counters.incomingGeneralGames ?? 0;
  if (gen >= generalDefenseSlots) {
    return false;
  }
  return imm + gen < maxDefenseSlots;
}