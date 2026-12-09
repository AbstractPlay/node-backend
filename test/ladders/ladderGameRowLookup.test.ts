import { describe, expect, it } from 'vitest';
import {
  correspondenceGameSk,
  emptyLadderLinkMigrateTally,
  tallyLadderLinkResolution,
} from '../../lib/ladders/ladderGameRowLookup.js';

describe('correspondenceGameSk', () => {
  it('formats active and completed keys', () => {
    expect(correspondenceGameSk('amazons', 0, 'g1')).toBe('amazons#0#g1');
    expect(correspondenceGameSk('amazons', 1, 'g1')).toBe('amazons#1#g1');
  });
});

describe('tallyLadderLinkResolution', () => {
  it('counts completed games with ladder tags separately from orphans', () => {
    const tally = emptyLadderLinkMigrateTally();
    tallyLadderLinkResolution(tally, { leg: 1, hasLadderTag: true }, 'done-1');
    tallyLadderLinkResolution(tally, { leg: 0, hasLadderTag: true }, 'open-1');
    tallyLadderLinkResolution(tally, { absent: true }, 'gone-1');
    tallyLadderLinkResolution(tally, { leg: 1, hasLadderTag: false }, 'clean-1');

    expect(tally.gamesDetachedCompleted).toBe(1);
    expect(tally.gamesDetachedActive).toBe(1);
    expect(tally.orphanGameIds).toEqual(['gone-1']);
    expect(tally.gamesAlreadyUntagged).toBe(1);
  });
});