import { describe, expect, it } from 'vitest';
import {
  canOpenDefenseSlot,
  classifyDefenseSlot,
  generalBelowDefenseTransactWouldPermit,
  ogsGeneralBelowDefenderTransactCondition,
} from '../../lib/ladders/defenseSlots.js';

describe('classifyDefenseSlot', () => {
  it('marks pursuer at rank+1 as immediate_below', () => {
    expect(classifyDefenseSlot(2, 1)).toBe('immediate_below');
    expect(classifyDefenseSlot(6, 4)).toBe('general_below');
  });
});

describe('canOpenDefenseSlot', () => {
  it('allows immediate_below even when incomingImmediateGames is already 1 (reserved pursuer)', () => {
    expect(
      canOpenDefenseSlot(2, 1, {
        incomingImmediateGames: 1,
        incomingGeneralGames: 2,
      }),
    ).toBe(true);
  });

  it('blocks general_below when total defense slots are full', () => {
    expect(
      canOpenDefenseSlot(4, 1, {
        incomingImmediateGames: 1,
        incomingGeneralGames: 2,
      }),
    ).toBe(false);
  });

  it('allows general_below when a slot remains', () => {
    expect(
      canOpenDefenseSlot(4, 1, {
        incomingImmediateGames: 1,
        incomingGeneralGames: 1,
      }),
    ).toBe(true);
  });
});

describe('ogsGeneralBelowDefenderTransactCondition', () => {
  const genMax = 2;
  const maxSlots = 3;

  it('does not use arithmetic in ConditionExpression (DynamoDB rejects +)', () => {
    const expr = ogsGeneralBelowDefenderTransactCondition();
    expect(expr).not.toMatch(/\+/);
    expect(expr).not.toMatch(/if_not_exists/);
  });

  it('matches total-cap logic for small counter grids', () => {
    for (let imm = 0; imm <= 4; imm += 1) {
      for (let gen = 0; gen <= 4; gen += 1) {
        const counters = { incomingImmediateGames: imm, incomingGeneralGames: gen };
        const permit = generalBelowDefenseTransactWouldPermit(counters, genMax, maxSlots);
        const reachAllows = canOpenDefenseSlot(5, 1, counters);
        expect(permit).toBe(reachAllows);
      }
    }
  });
});