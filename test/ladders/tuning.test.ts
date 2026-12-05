import { describe, expect, it } from 'vitest';
import { DEFAULT_LADDER_TUNING } from '../../lib/ladders/types.js';
import { effectiveLadderTuning } from '../../lib/ladders/tuning.js';

describe('effectiveLadderTuning', () => {
  it('returns platform DEFAULT_LADDER_TUNING', () => {
    expect(effectiveLadderTuning()).toBe(DEFAULT_LADDER_TUNING);
  });
});