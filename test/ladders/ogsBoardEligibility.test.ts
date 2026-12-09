import { describe, expect, it } from 'vitest';
import { ogsBoardBlockOpenGamesBetweenViewer } from '../../lib/ladders/ogsBoardEligibility.js';
import type { LadderBoardEntry } from '../../lib/ladders/types.js';

describe('ogsBoardBlockOpenGamesBetweenViewer', () => {
  const base: LadderBoardEntry[] = [
    {
      userid: 'viewer',
      points: 0,
      rank: 2,
      activeLadderGameCount: 1,
      canChallenge: false,
    },
    {
      userid: 'opp-a',
      points: 0,
      rank: 1,
      activeLadderGameCount: 1,
      canChallenge: true,
    },
    {
      userid: 'opp-b',
      points: 0,
      rank: 3,
      activeLadderGameCount: 0,
      canChallenge: true,
    },
  ];

  it('clears canChallenge when pair has open game', () => {
    const open = new Map([['opp-a', 1]]);
    const out = ogsBoardBlockOpenGamesBetweenViewer(base, 'viewer', open);
    const a = out.find((r) => r.userid === 'opp-a');
    const b = out.find((r) => r.userid === 'opp-b');
    expect(a?.canChallenge).toBe(false);
    expect(a?.challengeBlockReason).toBe('open_ladder_game_between_players');
    expect(b?.canChallenge).toBe(true);
  });
});