import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import {
  gameMarkNeedsEngineState,
  type GameMarkSource,
} from '../lib/playerGameMarks.js';
import {
  GAME_ACTIVE_SUMMARY_PROJECTION,
  toPublicCurrentGameListItem,
  type GameRecordListSlice,
} from '../lib/gameRecordSummary.js';

describe('toPublicCurrentGameListItem', () => {
  it('uses row numMoves without state', () => {
    const row: GameRecordListSlice = {
      pk: 'GAME',
      sk: 'churn#0#g1',
      id: 'g1',
      metaGame: 'churn',
      players: [{ id: 'p1', name: 'A' }, { id: 'p2', name: 'B' }],
      toMove: '0',
      gameStarted: 1000,
      numMoves: 5262,
      variants: ['hex5'],
      commented: 1,
    };
    const item = toPublicCurrentGameListItem(row);
    assert.equal(item.numMoves, 5262);
    assert.deepEqual(item.variants, ['hex5']);
    assert.equal(item.commented, 1);
    assert.equal(item.playMode, undefined);
  });

  it('defaults variants and commented', () => {
    const item = toPublicCurrentGameListItem({
      pk: 'GAME',
      sk: 'hex#0#g2',
      id: 'g2',
      metaGame: 'hex',
      players: [],
      toMove: '1',
      numMoves: 3,
    });
    assert.deepEqual(item.variants, []);
    assert.equal(item.commented, 0);
  });

  it('includes arena playMode', () => {
    const item = toPublicCurrentGameListItem({
      pk: 'GAME',
      sk: 'abande#0#t1',
      id: 't1',
      metaGame: 'abande',
      players: [],
      toMove: '0',
      numMoves: 0,
      playMode: 'arena',
    });
    assert.equal(item.playMode, 'arena');
  });
});

describe('GAME_ACTIVE_SUMMARY_PROJECTION', () => {
  it('includes pk and sk for BatchGet backfill keys', () => {
    assert.match(GAME_ACTIVE_SUMMARY_PROJECTION, /\bpk\b/);
    assert.match(GAME_ACTIVE_SUMMARY_PROJECTION, /\bsk\b/);
  });
});

describe('gameMarkNeedsEngineState', () => {
  const base: GameMarkSource = {
    id: 'g1',
    metaGame: 'hex',
    players: [],
    clockHard: false,
    toMove: '0',
    lastMoveTime: 1,
    numPlayers: 2,
    numMoves: 5,
    gameStarted: 1,
    variants: [],
  };

  it('returns false when summary fields are complete for active game', () => {
    assert.equal(gameMarkNeedsEngineState(base), false);
  });

  it('returns true when numMoves is missing', () => {
    const { numMoves: _n, ...rest } = base;
    assert.equal(gameMarkNeedsEngineState(rest as GameMarkSource), true);
  });

  it('returns true for completed game missing winner', () => {
    assert.equal(
      gameMarkNeedsEngineState({ ...base, toMove: '', gameEnded: 99 }),
      true,
    );
  });
});