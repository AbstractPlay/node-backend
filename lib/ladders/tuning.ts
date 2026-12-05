import { DEFAULT_LADDER_TUNING, type LadderTuning } from './types.js';

/** Platform-wide ladder knobs (single source of truth; not stored per `LADDER` row). */
export function effectiveLadderTuning(): LadderTuning {
  return DEFAULT_LADDER_TUNING;
}