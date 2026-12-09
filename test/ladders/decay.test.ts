import { describe, expect, it } from 'vitest';
import {
  computeDecayPoints,
  ladderAcceptsInactivityDecay,
  memberReceivesLadderDecayNotification,
  runLadderDecayPass,
  utcDayStartMs,
} from '../../lib/ladders/decay.js';
import { ladderPlayerFixture, ladderRecordFixture } from '../fixtures/ladders.js';

describe('ladder decay helpers', () => {
  it('utcDayStartMs returns UTC midnight for the given instant', () => {
    const ms = utcDayStartMs(Date.UTC(2026, 9, 26, 15, 30, 0));
    expect(ms).toBe(Date.UTC(2026, 9, 26, 0, 0, 0, 0));
  });

  it('ladderAcceptsInactivityDecay is true only for active ladders', () => {
    expect(ladderAcceptsInactivityDecay(ladderRecordFixture('l1', { status: 'active' }))).toBe(true);
    expect(ladderAcceptsInactivityDecay(ladderRecordFixture('l1', { status: 'forming' }))).toBe(false);
    expect(ladderAcceptsInactivityDecay(ladderRecordFixture('l1', { status: 'suspended' }))).toBe(false);
  });

  it('memberReceivesLadderDecayNotification is true only for active membership', () => {
    expect(memberReceivesLadderDecayNotification(ladderPlayerFixture('u1', 'l1'))).toBe(true);
    expect(memberReceivesLadderDecayNotification(ladderPlayerFixture('u1', 'l1', { membershipStatus: 'left' }))).toBe(false);
  });

  it('computeDecayPoints applies daily rate and floors at zero', () => {
    expect(computeDecayPoints(0, 0.005)).toBe(0);
    expect(computeDecayPoints(1000, 0.005)).toBe(995);
    expect(computeDecayPoints(1, 0.005)).toBe(0);
  });

  it('runLadderDecayPass no-ops when LADDER_RANK_MODE=ogs', async () => {
    process.env.LADDER_RANK_MODE = 'ogs';
    try {
      const result = await runLadderDecayPass(
        { send: async () => ({}) } as never,
        'abstract-play-test',
      );
      expect(result.decayApplied).toBe(0);
      expect(result.playersRead).toBe(0);
    } finally {
      delete process.env.LADDER_RANK_MODE;
    }
  });
});
