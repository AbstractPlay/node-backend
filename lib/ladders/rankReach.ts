import { effectiveOgsLadderTuning } from './ogsTuning.js';

/** Defender ranks in `(challengerRank - reach, challengerRank)` — up to `reach` rungs above challenger. */
export function rankReachDefenderWindow(
  challengerRank: number,
  reachRungs = effectiveOgsLadderTuning().challengeReachRungs,
): { minDefenderRank: number; maxDefenderRank: number } {
  const maxDefenderRank = challengerRank - 1;
  const minDefenderRank = Math.max(1, challengerRank - reachRungs);
  return { minDefenderRank, maxDefenderRank };
}

export function isDefenderWithinRankReach(
  challengerRank: number,
  defenderRank: number,
  reachRungs?: number,
): boolean {
  if (defenderRank >= challengerRank) {
    return false;
  }
  const { minDefenderRank, maxDefenderRank } = rankReachDefenderWindow(challengerRank, reachRungs);
  return defenderRank >= minDefenderRank && defenderRank <= maxDefenderRank;
}