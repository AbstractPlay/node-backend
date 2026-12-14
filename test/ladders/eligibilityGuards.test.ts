import { describe, expect, it } from 'vitest';
import { ladderPlayerFixture, ladderRecordFixture } from '../fixtures/ladders.js';
import {
  assertActiveLadderMember,
  assertLadderMatchmakingOpen,
  assertUnderLadderConcurrentCap,
} from '../../lib/ladders/eligibility.js';
import { DEFAULT_LADDER_TUNING } from '../../lib/ladders/types.js';

const LADDER_ID = 'l1';

describe('ladder eligibility guards', () => {
  it('assertLadderMatchmakingOpen rejects non-active ladder', () => {
    const forming = ladderRecordFixture(LADDER_ID, { status: 'forming' });
    expect(assertLadderMatchmakingOpen(forming)).toBe('ladder_not_active');
    const suspended = ladderRecordFixture(LADDER_ID, { status: 'suspended' });
    expect(assertLadderMatchmakingOpen(suspended)).toBe('ladder_not_active');
    expect(assertLadderMatchmakingOpen(ladderRecordFixture(LADDER_ID, { status: 'active' }))).toBeNull();
  });

  it('assertActiveLadderMember rejects left or missing', () => {
    expect(assertActiveLadderMember(undefined)).toBe('not_active_member');
    expect(assertActiveLadderMember(ladderPlayerFixture('x', LADDER_ID, { membershipStatus: 'left' })))
      .toBe('not_active_member');
  });

  it('assertUnderLadderConcurrentCap enforces per-player cap', () => {
    const player = ladderPlayerFixture('u', LADDER_ID, { activeLadderGameCount: 7 });
    expect(assertUnderLadderConcurrentCap(player, DEFAULT_LADDER_TUNING, 'caller')).toBe('caller_at_cap');
    expect(assertUnderLadderConcurrentCap(
      ladderPlayerFixture('u', LADDER_ID, { activeLadderGameCount: 2 }),
      DEFAULT_LADDER_TUNING,
      'opponent',
    )).toBeNull();
  });
});