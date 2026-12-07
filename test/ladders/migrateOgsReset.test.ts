import { describe, expect, it } from 'vitest';
import { planOgsPlayerRanks } from '../../lib/ladders/migrateOgsReset.js';
import type { LadderPlayerRecord, LadderRecord } from '../../lib/ladders/types.js';

function player(
  userid: string,
  overrides: Partial<LadderPlayerRecord> = {},
): LadderPlayerRecord {
  return {
    pk: 'LADDERPLAYER',
    sk: `L1#${userid}`,
    ladderId: 'L1',
    userid,
    points: 500,
    membershipStatus: 'active',
    joinedAt: 1,
    lastLadderActivityAt: 1,
    activeLadderGameCount: 0,
    startingPoints: 500,
    startingPointsSource: 'initial_points_default',
    startingPointsRecordedAt: 1,
    startingLadderStatus: 'forming',
    startingRatingLow: 100,
    ...overrides,
  };
}

describe('planOgsPlayerRanks', () => {
  it('returns undefined for forming ladder without everActivated', () => {
    const ladder: Pick<LadderRecord, 'status' | 'everActivated'> = {
      status: 'forming',
      everActivated: false,
    };
    expect(planOgsPlayerRanks(ladder, [player('a')])).toBeUndefined();
  });

  it('assigns ranks 1..N by Glicko low on active ladder', () => {
    const ladder: Pick<LadderRecord, 'status' | 'everActivated'> = {
      status: 'active',
      everActivated: true,
    };
    const ranks = planOgsPlayerRanks(ladder, [
      player('low', { startingRatingLow: 50 }),
      player('high', { startingRatingLow: 200 }),
    ]);
    expect(ranks?.get('high')).toBe(1);
    expect(ranks?.get('low')).toBe(2);
  });
});