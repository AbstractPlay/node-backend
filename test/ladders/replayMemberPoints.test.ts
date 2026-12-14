import { describe, expect, it } from 'vitest';
import { DEFAULT_LADDER_DELTA_TUNING } from '../../lib/ladders/delta.js';
import { replayLadderPointsFromGames } from '../../lib/ladders/replayMemberPoints.js';

const LEGACY_REPLAY_TUNING = {
  ...DEFAULT_LADDER_DELTA_TUNING,
  paceThresholdHours: 12,
  paceMultiplierMax: 1.15,
};

describe('replayLadderPointsFromGames', () => {
  it('applies winner/loser deltas in settledAt order', () => {
    const seeds = new Map([
      ['a', 500],
      ['b', 500],
    ]);
    const points = replayLadderPointsFromGames(seeds, LEGACY_REPLAY_TUNING, [
      {
        gameId: 'g1',
        settledAt: 1000,
        winner: [1],
        players: [{ id: 'a' }, { id: 'b' }],
        gameStarted: 0,
        gameEnded: 1000,
        numMoves: 10,
      },
    ]);
    expect(points.get('a')!).toBeGreaterThan(500);
    expect(points.get('b')!).toBeLessThan(500);
  });
});
