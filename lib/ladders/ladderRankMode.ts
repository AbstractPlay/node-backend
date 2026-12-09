/** Rank ladder (OGS-style) when `LADDER_RANK_MODE=ogs`; legacy point delta otherwise. */
export function isOgsLadderRankMode(): boolean {
  return process.env.LADDER_RANK_MODE === 'ogs';
}

export function isLadderChallengesFrozen(): boolean {
  return process.env.LADDER_CHALLENGES_FROZEN === 'true';
}