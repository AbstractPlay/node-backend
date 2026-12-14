import { describe, expect, it } from 'vitest';
import { displayRankForActiveMember } from '../../lib/ladders/rankBoard.js';
import { ladderPlayerFixture, ladderRecordFixture } from '../fixtures/ladders.js';

const LADDER_ID = 'l-dash';

describe('displayRankForActiveMember', () => {
  it('returns stored rank on active ladder', () => {
    const ladder = ladderRecordFixture(LADDER_ID, { status: 'active', everActivated: true });
    const players = [
      ladderPlayerFixture('a', LADDER_ID, { rank: 1 }),
      ladderPlayerFixture('b', LADDER_ID, { rank: 2 }),
    ];
    expect(displayRankForActiveMember(ladder, players, 'b')).toBe(2);
  });

  it('uses forming preview order when rank not assigned', () => {
    const ladder = ladderRecordFixture(LADDER_ID, { status: 'forming', everActivated: false });
    const players = [
      ladderPlayerFixture('high', LADDER_ID, { startingRatingLow: 1600, joinedAt: 2 }),
      ladderPlayerFixture('low', LADDER_ID, { startingRatingLow: 1400, joinedAt: 1 }),
    ];
    expect(displayRankForActiveMember(ladder, players, 'high')).toBe(1);
    expect(displayRankForActiveMember(ladder, players, 'low')).toBe(2);
  });

  it('returns undefined for inactive member', () => {
    const ladder = ladderRecordFixture(LADDER_ID, { status: 'active', everActivated: true });
    const players = [
      ladderPlayerFixture('left', LADDER_ID, { membershipStatus: 'left', rank: 3 }),
    ];
    expect(displayRankForActiveMember(ladder, players, 'left')).toBeUndefined();
  });
});