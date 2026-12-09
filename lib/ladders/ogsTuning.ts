/** Code-only knobs for ordered-rank ladder (`LADDER_RANK_MODE=ogs`). */
export type OgsLadderTuning = {
  challengeReachRungs: number;
  maxDefenseSlots: number;
  generalDefenseSlots: number;
  rematchCooldownDays: number;
  minActiveMembers: number;
};

export const DEFAULT_OGS_LADDER_TUNING: OgsLadderTuning = {
  challengeReachRungs: 5,
  maxDefenseSlots: 3,
  generalDefenseSlots: 2,
  rematchCooldownDays: 3,
  minActiveMembers: 4,
};

export function effectiveOgsLadderTuning(): OgsLadderTuning {
  return DEFAULT_OGS_LADDER_TUNING;
}