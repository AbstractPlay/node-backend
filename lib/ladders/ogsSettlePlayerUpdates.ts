import type { DefenseSlotKind } from './defenseSlots.js';
import { ladderPlayerSk } from './keys.js';

function decrementDefenseSlot(kind: DefenseSlotKind | undefined): { imm: number; gen: number } {
  if (kind === 'immediate_below') {
    return { imm: -1, gen: 0 };
  }
  if (kind === 'general_below') {
    return { imm: 0, gen: -1 };
  }
  return { imm: 0, gen: 0 };
}

type Patch = {
  rank?: number;
  defenseStreak?: number;
  membershipStatus?: string;
  touchActivity: boolean;
  activeGameDelta: number;
  immDelta: number;
  genDelta: number;
};

/** One LADDERPLAYER Update per userid — required for TransactWrite (no duplicate item keys). */
export class OgsSettlePlayerUpdates {
  private readonly patches = new Map<string, Patch>();

  constructor(private readonly now: number) {}

  private ensure(userId: string): Patch {
    let patch = this.patches.get(userId);
    if (patch === undefined) {
      patch = {
        touchActivity: false,
        activeGameDelta: 0,
        immDelta: 0,
        genDelta: 0,
      };
      this.patches.set(userId, patch);
    }
    return patch;
  }

  setRank(userId: string, rank: number): void {
    const patch = this.ensure(userId);
    patch.rank = rank;
    patch.touchActivity = true;
  }

  setDefenseStreak(userId: string, streak: number): void {
    this.ensure(userId).defenseStreak = streak;
  }

  setMembershipLeft(userId: string): void {
    const patch = this.ensure(userId);
    patch.membershipStatus = 'left';
    patch.touchActivity = true;
  }

  decrementOpenGame(userId: string, defenseSlotKind: DefenseSlotKind | undefined): void {
    const dec = decrementDefenseSlot(defenseSlotKind);
    const patch = this.ensure(userId);
    patch.touchActivity = true;
    patch.activeGameDelta -= 1;
    patch.immDelta += dec.imm;
    patch.genDelta += dec.gen;
  }

  toTransactItems(ladderId: string, table: string): object[] {
    const items: object[] = [];
    for (const [userId, patch] of this.patches) {
      const sets: string[] = [];
      const adds: string[] = [];
      const values: Record<string, unknown> = {};
      const names: Record<string, string> = {};

      if (patch.touchActivity) {
        sets.push('lastLadderActivityAt = :now');
        values[':now'] = this.now;
      }
      if (patch.rank !== undefined) {
        sets.push('#r = :rank');
        names['#r'] = 'rank';
        values[':rank'] = patch.rank;
      }
      if (patch.defenseStreak !== undefined) {
        sets.push('defenseStreak = :ds');
        values[':ds'] = patch.defenseStreak;
      }
      if (patch.membershipStatus !== undefined) {
        sets.push('membershipStatus = :ms');
        values[':ms'] = patch.membershipStatus;
      }
      if (patch.activeGameDelta !== 0) {
        adds.push('activeLadderGameCount :acd');
        values[':acd'] = patch.activeGameDelta;
      }
      if (patch.immDelta !== 0) {
        adds.push('incomingImmediateGames :dim');
        values[':dim'] = patch.immDelta;
      }
      if (patch.genDelta !== 0) {
        adds.push('incomingGeneralGames :dgen');
        values[':dgen'] = patch.genDelta;
      }

      const chunks: string[] = [];
      if (sets.length > 0) {
        chunks.push(`SET ${sets.join(', ')}`);
      }
      if (adds.length > 0) {
        chunks.push(`ADD ${adds.join(', ')}`);
      }
      if (chunks.length === 0) {
        continue;
      }

      const update: Record<string, unknown> = {
        TableName: table,
        Key: { pk: 'LADDERPLAYER', sk: ladderPlayerSk(ladderId, userId) },
        UpdateExpression: chunks.join(' '),
        ExpressionAttributeValues: values,
      };
      if (Object.keys(names).length > 0) {
        update.ExpressionAttributeNames = names;
      }
      if (patch.activeGameDelta !== 0) {
        update.ConditionExpression = 'activeLadderGameCount > :zero';
        values[':zero'] = 0;
      }
      items.push({ Update: update });
    }
    return items;
  }
}