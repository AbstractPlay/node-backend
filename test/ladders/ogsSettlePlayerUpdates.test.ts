import { describe, expect, it } from 'vitest';
import { OgsSettlePlayerUpdates } from '../../lib/ladders/ogsSettlePlayerUpdates.js';

function updateKeys(items: object[]): string[] {
  return items.map((item) => {
    const key = (item as { Update: { Key: { sk: string } } }).Update.Key.sk;
    return key;
  });
}

describe('OgsSettlePlayerUpdates', () => {
  it('merges rank, defense streak, and open-game decrement per player', () => {
    const ladderId = 'lid';
    const p0 = 'user-a';
    const p1 = 'user-b';
    const now = 1_700_000_000_000;
    const updates = new OgsSettlePlayerUpdates(now);
    updates.setRank(p0, 2);
    updates.setDefenseStreak(p0, 0);
    updates.decrementOpenGame(p0, undefined);
    updates.setRank(p1, 1);
    updates.setDefenseStreak(p1, 3);
    updates.decrementOpenGame(p1, 'immediate_below');

    const items = updates.toTransactItems(ladderId, 'table');
    expect(items).toHaveLength(2);
    const keys = updateKeys(items);
    expect(keys).toEqual([`${ladderId}#${p0}`, `${ladderId}#${p1}`]);

    const defender = (items[1] as { Update: { UpdateExpression: string } }).Update.UpdateExpression;
    expect(defender).toContain('defenseStreak');
    expect(defender).toContain('activeLadderGameCount');
    expect(defender).toContain('incomingImmediateGames');
  });

  it('merges membership left with open-game decrement on boot', () => {
    const updates = new OgsSettlePlayerUpdates(100);
    updates.setMembershipLeft('booted');
    updates.decrementOpenGame('booted', undefined);

    const items = updates.toTransactItems('lid', 't');
    expect(items).toHaveLength(1);
    const expr = (items[0] as { Update: { UpdateExpression: string } }).Update.UpdateExpression;
    expect(expr).toContain('membershipStatus');
    expect(expr).toContain('activeLadderGameCount');
  });
});