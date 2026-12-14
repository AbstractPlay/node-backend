export type PaceMultiplierTuning = {
  paceThresholdHours: number;
  paceMultiplierMax: number;
};

/** Legacy point-ladder replay / backfill only. */
export function computePaceMultiplier(
  gameStarted: number,
  gameEnded: number,
  numMoves: number,
  tuning: PaceMultiplierTuning,
): number {
  if (numMoves <= 0 || gameEnded <= gameStarted) {
    return 1;
  }
  const hoursPerMove = (gameEnded - gameStarted) / numMoves / (1000 * 60 * 60);
  if (hoursPerMove >= tuning.paceThresholdHours) {
    return 1;
  }
  return tuning.paceMultiplierMax;
}
