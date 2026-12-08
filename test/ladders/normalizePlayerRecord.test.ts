import { describe, expect, it } from 'vitest';
import { normalizeLadderPlayerRecord } from '../../lib/ladders/normalizePlayerRecord.js';
import type { LadderPlayerRecord } from '../../lib/ladders/types.js';

describe('normalizeLadderPlayerRecord', () => {
  it('recovers userid from sk when attribute is missing', () => {
    const row = {
      pk: 'LADDERPLAYER',
      sk: 'ladder-1#user-abc',
      ladderId: 'ladder-1',
      userid: '',
      points: 0,
      membershipStatus: 'active',
      joinedAt: 1,
      lastLadderActivityAt: 1,
      activeLadderGameCount: 0,
      startingPoints: 500,
      startingPointsSource: 'rating_low',
    } as LadderPlayerRecord;
    expect(normalizeLadderPlayerRecord(row).userid).toBe('user-abc');
  });
});