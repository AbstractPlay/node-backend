import { describe, expect, it } from 'vitest';
import {
  compactRanksAfterRemoval,
  computeDefenseStreakDelta,
  computeOgsRankSettlement,
} from '../../lib/ladders/ogsRankSettlement.js';

describe('computeOgsRankSettlement', () => {
  it('leapfrogs when winner is below loser', () => {
    const members = [
      { userid: 'a', rank: 5 },
      { userid: 'b', rank: 6 },
      { userid: 'c', rank: 10 },
    ];
    const { rankChanges, next } = computeOgsRankSettlement(members, 'c', 'a');
    expect(next.find((m) => m.userid === 'c')?.rank).toBe(5);
    expect(next.find((m) => m.userid === 'a')?.rank).toBe(6);
    expect(rankChanges.some((c) => c.userid === 'c' && c.rankBefore === 10 && c.rankAfter === 5)).toBe(true);
  });

  it('no change when winner already above', () => {
    const members = [
      { userid: 'a', rank: 3 },
      { userid: 'b', rank: 8 },
    ];
    const { rankChanges, next } = computeOgsRankSettlement(members, 'a', 'b');
    expect(rankChanges).toHaveLength(0);
    expect(next).toEqual(members);
  });
});

describe('compactRanksAfterRemoval', () => {
  it('shifts members below removed rank up by one', () => {
    const members = [
      { userid: 'a', rank: 2 },
      { userid: 'b', rank: 5 },
      { userid: 'c', rank: 7 },
    ];
    const { next, rankChanges } = compactRanksAfterRemoval(members, 'b');
    expect(next.map((m) => m.userid)).toEqual(['a', 'c']);
    expect(next.find((m) => m.userid === 'c')?.rank).toBe(6);
    expect(rankChanges.find((c) => c.userid === 'c')).toEqual({
      userid: 'c',
      rankBefore: 7,
      rankAfter: 6,
    });
  });
});

describe('computeDefenseStreakDelta', () => {
  it('increments winner streak on defense; resets loser when failed defense', () => {
    const d = computeDefenseStreakDelta('w', 'l', 4, 9, 2, 5);
    expect(d.winnerStreakAfter).toBe(3);
    expect(d.loserStreakAfter).toBe(5);
  });

  it('does not reset loser streak when losing to a better-ranked opponent', () => {
    const d = computeDefenseStreakDelta('w', 'l', 4, 9, 0, 3);
    expect(d.loserStreakAfter).toBe(3);
  });

  it('resets loser when defender loses to a player below on the ladder', () => {
    const d = computeDefenseStreakDelta('w', 'l', 9, 4, 0, 4);
    expect(d.loserStreakAfter).toBe(0);
  });
});