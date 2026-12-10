import { describe, expect, it } from 'vitest';
import {
  ladderHandBuiltConditionExpressions,
  lintHandBuiltDynamoConditionExpression,
} from '../../lib/ladders/dynamoHandBuiltExpression.js';
import { ogsGeneralBelowDefenderTransactCondition } from '../../lib/ladders/defenseSlots.js';

describe('lintHandBuiltDynamoConditionExpression', () => {
  it('accepts simple ladder conditions', () => {
    for (const expr of ladderHandBuiltConditionExpressions()) {
      expect(() => lintHandBuiltDynamoConditionExpression(expr)).not.toThrow();
    }
    expect(() => lintHandBuiltDynamoConditionExpression(ogsGeneralBelowDefenderTransactCondition())).not.toThrow();
  });

  it('rejects join-assembled OR bugs', () => {
    const brokenJoin = [
      '(attribute_not_exists(incomingImmediateGames)',
      'OR incomingImmediateGames < :immBelowMax',
    ].join(' AND ');
    expect(() => lintHandBuiltDynamoConditionExpression(brokenJoin)).toThrow(/AND OR/);
  });

  it('rejects + and if_not_exists in conditions', () => {
    expect(() =>
      lintHandBuiltDynamoConditionExpression('if_not_exists(a, :zero) + if_not_exists(b, :zero) < :max'),
    ).toThrow(/\+/);
    expect(() =>
      lintHandBuiltDynamoConditionExpression('attribute_not_exists(a) OR if_not_exists(b, :z)'),
    ).toThrow(/if_not_exists/);
  });
});