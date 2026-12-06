import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import {
  computeOpenChallengeCounts,
  isJoinableOpenChallenge,
  listableOpenSlots,
} from '../lib/challenges/openChallengeCounts.js';
import type { OpenChallengeCountRow } from '../lib/challenges/openChallengeCounts.js';

const challengerA = { id: 'user-a', name: 'A' };
const challengerB = { id: 'user-b', name: 'B' };

describe('openChallengeCounts', () => {
  it('listableOpenSlots uses openSlots when set', () => {
    assert.equal(listableOpenSlots({ openSlots: 2 }), 2);
  });

  it('listableOpenSlots derives from players for standing rows', () => {
    assert.equal(
      listableOpenSlots({
        numPlayers: 2,
        players: [challengerA],
      }),
      1,
    );
    assert.equal(
      listableOpenSlots({
        numPlayers: 2,
        players: [challengerA, { id: 'user-c', name: 'C' }],
      }),
      0,
    );
  });

  it('excludes non-joinable challenges from counts', () => {
    const items: OpenChallengeCountRow[] = [
      {
        id: '1',
        challenger: challengerA,
        numPlayers: 2,
        players: [challengerA, { id: 'c', name: 'C' }],
        variants: [],
      },
      {
        id: '2',
        challenger: challengerB,
        numPlayers: 2,
        players: [challengerB],
        variants: ['board-default'],
      },
    ];
    assert.equal(isJoinableOpenChallenge(items[0]!), false);
    assert.equal(isJoinableOpenChallenge(items[1]!), true);
    const counts = computeOpenChallengeCounts(items, {
      numPlayers: 2,
      variants: ['board-default'],
    });
    assert.equal(counts.metaGameCount, 1);
    assert.equal(counts.variantCount, 1);
  });

  it('matches variants order-independently', () => {
    const items: OpenChallengeCountRow[] = [
      {
        id: '1',
        challenger: challengerA,
        numPlayers: 2,
        openSlots: 1,
        variants: ['v-b', 'v-a'],
      },
    ];
    const counts = computeOpenChallengeCounts(items, {
      numPlayers: 2,
      variants: ['v-a', 'v-b'],
    });
    assert.equal(counts.variantCount, 1);
  });

  it('filters variant count by numPlayers', () => {
    const items: OpenChallengeCountRow[] = [
      {
        id: '1',
        challenger: challengerA,
        numPlayers: 2,
        openSlots: 1,
        variants: ['same'],
      },
      {
        id: '2',
        challenger: challengerB,
        numPlayers: 3,
        openSlots: 2,
        variants: ['same'],
      },
    ];
    const counts = computeOpenChallengeCounts(items, {
      numPlayers: 2,
      variants: ['same'],
    });
    assert.equal(counts.metaGameCount, 2);
    assert.equal(counts.variantCount, 1);
  });

  it('excludes the requester own challenges', () => {
    const items: OpenChallengeCountRow[] = [
      {
        id: '1',
        challenger: challengerA,
        numPlayers: 2,
        openSlots: 1,
        variants: ['v'],
      },
      {
        id: '2',
        challenger: challengerB,
        numPlayers: 2,
        openSlots: 1,
        variants: ['v'],
      },
    ];
    const counts = computeOpenChallengeCounts(items, {
      excludeChallengerId: 'user-a',
      numPlayers: 2,
      variants: ['v'],
    });
    assert.equal(counts.metaGameCount, 1);
    assert.equal(counts.variantCount, 1);
    assert.deepEqual(
      computeOpenChallengeCounts(
        [items[0]!],
        { excludeChallengerId: 'user-a', numPlayers: 2, variants: ['v'] },
      ),
      { metaGameCount: 0, variantCount: 0 },
    );
  });

  it('excludes blocked challengers', () => {
    const items: OpenChallengeCountRow[] = [
      {
        id: '1',
        challenger: challengerA,
        numPlayers: 2,
        openSlots: 1,
        variants: [],
      },
      {
        id: '2',
        challenger: challengerB,
        numPlayers: 2,
        openSlots: 1,
        variants: [],
      },
    ];
    const counts = computeOpenChallengeCounts(items, {
      blockedChallengerIds: ['user-a'],
      numPlayers: 2,
      variants: [],
    });
    assert.equal(counts.metaGameCount, 1);
    assert.equal(counts.variantCount, 1);
  });
});