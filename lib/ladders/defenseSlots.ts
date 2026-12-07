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
    return counters.incomingImmediateGames < 1;
  }
  const total = counters.incomingImmediateGames + counters.incomingGeneralGames;
  if (total >= tuning.maxDefenseSlots) {
    return false;
  }
  return counters.incomingGeneralGames < tuning.generalDefenseSlots;
}