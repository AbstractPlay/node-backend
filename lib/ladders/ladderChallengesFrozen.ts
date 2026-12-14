export function isLadderChallengesFrozen(): boolean {
  return process.env.LADDER_CHALLENGES_FROZEN === 'true';
}