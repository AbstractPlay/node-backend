import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { adminDeleteGame, loadGameForAdminDelete } from '../lib/adminDeleteGame.js';

type Store = Map<string, Record<string, unknown>>;

function storeKey(pk: string, sk: string): string {
  return `${pk}:${sk}`;
}

function makeStoreClient(store: Store): DynamoDBDocumentClient {
  return {
    send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const input = command.input;
      if (command.constructor.name === 'GetCommand') {
        const key = input.Key as { pk: string; sk: string };
        const item = store.get(storeKey(key.pk, key.sk));
        return { Item: item ? { ...item } : undefined };
      }
      if (command.constructor.name === 'QueryCommand') {
        const pk = (input.ExpressionAttributeValues as Record<string, string>)[':pk'];
        const items = [...store.values()].filter(item => item.pk === pk);
        return { Items: items.map(item => ({ ...item })) };
      }
      if (command.constructor.name === 'DeleteCommand') {
        const key = input.Key as { pk: string; sk: string };
        store.delete(storeKey(key.pk, key.sk));
        return {};
      }
      if (command.constructor.name === 'BatchWriteCommand') {
        const table = Object.keys(input.RequestItems as object)[0]!;
        const requests = (input.RequestItems as Record<string, { DeleteRequest: { Key: { pk: string; sk: string } } }[]>)[table];
        for (const request of requests) {
          const key = request.DeleteRequest.Key;
          store.delete(storeKey(key.pk, key.sk));
        }
        return {};
      }
      if (command.constructor.name === 'UpdateCommand') {
        const key = input.Key as { pk: string; sk: string };
        const existing = store.get(storeKey(key.pk, key.sk)) ?? { pk: key.pk, sk: key.sk };
        const values = input.ExpressionAttributeValues as Record<string, number>;
        const expr = String(input.UpdateExpression ?? '');
        if (expr.includes('currentgames')) {
          existing.currentgames = (existing.currentgames as number ?? 0) + (values[':cg'] ?? 0);
        }
        if (expr.includes('activeLadderGameCount') && values[':neg'] !== undefined) {
          existing.activeLadderGameCount = Math.max(
            0,
            (existing.activeLadderGameCount as number ?? 0) + values[':neg'],
          );
        }
        store.set(storeKey(key.pk, key.sk), existing);
        return {};
      }
      if (command.constructor.name === 'TransactWriteCommand') {
        const items = input.TransactItems as { Update?: { Key: { pk: string; sk: string }; ExpressionAttributeValues?: Record<string, number> } }[];
        for (const item of items) {
          if (item.Update) {
            const key = item.Update.Key;
            const existing = store.get(storeKey(key.pk, key.sk)) ?? { pk: key.pk, sk: key.sk };
            const values = item.Update.ExpressionAttributeValues ?? {};
            if (values[':neg'] !== undefined && existing.openLadderGameCount !== undefined) {
              existing.openLadderGameCount = Math.max(
                0,
                (existing.openLadderGameCount as number) + values[':neg'],
              );
            }
            store.set(storeKey(key.pk, key.sk), existing);
          }
        }
        return {};
      }
      throw new Error(`Unhandled command ${command.constructor.name}`);
    },
  } as unknown as DynamoDBDocumentClient;
}

const TABLE = 'test-table';
const META = 'saltire';
const GAME_ID = 'game-1';
const P1 = 'player-1';
const P2 = 'player-2';
const WATCHER = 'watcher-1';

function seedActiveGame(store: Store) {
  store.set(storeKey('GAME', `${META}#0#${GAME_ID}`), {
    pk: 'GAME',
    sk: `${META}#0#${GAME_ID}`,
    id: GAME_ID,
    metaGame: META,
    numPlayers: 2,
    players: [{ id: P1, name: 'A' }, { id: P2, name: 'B' }],
    clockHard: true,
    toMove: '0',
    lastMoveTime: 100,
    state: '{}',
  });
  store.set(storeKey(`CURRENTGAMES#${P1}`, GAME_ID), {
    pk: `CURRENTGAMES#${P1}`,
    sk: GAME_ID,
    id: GAME_ID,
    metaGame: META,
  });
  store.set(storeKey(`CURRENTGAMES#${P2}`, GAME_ID), {
    pk: `CURRENTGAMES#${P2}`,
    sk: GAME_ID,
    id: GAME_ID,
    metaGame: META,
  });
  store.set(storeKey(`USERGAME#${P1}`, GAME_ID), {
    pk: `USERGAME#${P1}`,
    sk: GAME_ID,
    seen: 1,
  });
  store.set(storeKey(`WATCHED#${WATCHER}`, GAME_ID), {
    pk: `WATCHED#${WATCHER}`,
    sk: GAME_ID,
    id: GAME_ID,
  });
  store.set(storeKey(`GAMEWATCHERS#${GAME_ID}`, WATCHER), {
    pk: `GAMEWATCHERS#${GAME_ID}`,
    sk: WATCHER,
  });
  store.set(storeKey('NOTE', `${GAME_ID}#${P1}`), {
    pk: 'NOTE',
    sk: `${GAME_ID}#${P1}`,
    note: 'hi',
  });
  store.set(storeKey('GAMECOMMENTS', GAME_ID), {
    pk: 'GAMECOMMENTS',
    sk: GAME_ID,
    comments: [],
  });
  store.set(storeKey(`METAGAMES#${META}`, 'COUNTS'), {
    pk: `METAGAMES#${META}`,
    sk: 'COUNTS',
    currentgames: 1,
    completedgames: 0,
    standingchallenges: 0,
    stars: 0,
    ratingsCount: 0,
  });
}

describe('adminDeleteGame', () => {
  it('removes active game dashboard rows, watchers, and core records', async () => {
    const store: Store = new Map();
    seedActiveGame(store);
    const client = makeStoreClient(store);

    const result = await adminDeleteGame(client, TABLE, META, GAME_ID, 0);

    assert.equal(result.notFound, undefined);
    assert.equal(store.has(storeKey('GAME', `${META}#0#${GAME_ID}`)), false);
    assert.equal(store.has(storeKey(`CURRENTGAMES#${P1}`, GAME_ID)), false);
    assert.equal(store.has(storeKey(`USERGAME#${P1}`, GAME_ID)), false);
    assert.equal(store.has(storeKey(`WATCHED#${WATCHER}`, GAME_ID)), false);
    assert.equal(store.has(storeKey(`GAMEWATCHERS#${GAME_ID}`, WATCHER)), false);
    assert.equal(store.has(storeKey('GAMECOMMENTS', GAME_ID)), false);
    const counts = store.get(storeKey(`METAGAMES#${META}`, 'COUNTS'));
    assert.equal(counts?.currentgames, 0);
  });

  it('removes unsettled LADDERGAME and decrements ladder player counters', async () => {
    const store: Store = new Map();
    const LADDER_ID = 'ladder-1';
    seedActiveGame(store);
    const game = store.get(storeKey('GAME', `${META}#0#${GAME_ID}`))!;
    game.ladderId = LADDER_ID;
    store.set(storeKey('GAME', `${META}#0#${GAME_ID}`), game);
    store.set(storeKey('LADDERGAME', `${LADDER_ID}#${GAME_ID}`), {
      pk: 'LADDERGAME',
      sk: `${LADDER_ID}#${GAME_ID}`,
      ladderId: LADDER_ID,
      gameId: GAME_ID,
      settled: false,
    });
    store.set(storeKey('LADDERPLAYER', `${LADDER_ID}#${P1}`), {
      pk: 'LADDERPLAYER',
      sk: `${LADDER_ID}#${P1}`,
      activeLadderGameCount: 2,
    });
    store.set(storeKey('LADDERPLAYER', `${LADDER_ID}#${P2}`), {
      pk: 'LADDERPLAYER',
      sk: `${LADDER_ID}#${P2}`,
      activeLadderGameCount: 1,
    });
    store.set(storeKey('LADDERPAIR', `${LADDER_ID}#${P1}#${P2}`), {
      pk: 'LADDERPAIR',
      sk: `${LADDER_ID}#${P1}#${P2}`,
      openLadderGameCount: 1,
    });
    const client = makeStoreClient(store);

    const result = await adminDeleteGame(client, TABLE, META, GAME_ID, 0);

    assert.ok(result.deleted.includes('laddergame'));
    assert.equal(store.has(storeKey('LADDERGAME', `${LADDER_ID}#${GAME_ID}`)), false);
    assert.equal(
      (store.get(storeKey('LADDERPLAYER', `${LADDER_ID}#${P1}`)) as { activeLadderGameCount: number }).activeLadderGameCount,
      1,
    );
    assert.equal(
      (store.get(storeKey('LADDERPAIR', `${LADDER_ID}#${P1}#${P2}`)) as { openLadderGameCount: number }).openLadderGameCount,
      0,
    );
  });

  it('loadGameForAdminDelete falls back to the other cbit', async () => {
    const store: Store = new Map();
    store.set(storeKey('GAME', `${META}#1#${GAME_ID}`), {
      pk: 'GAME',
      sk: `${META}#1#${GAME_ID}`,
      id: GAME_ID,
      metaGame: META,
      numPlayers: 2,
      players: [{ id: P1, name: 'A' }],
      clockHard: false,
      toMove: '',
      lastMoveTime: 200,
      state: '{}',
      numMoves: 5,
    });
    const client = makeStoreClient(store);

    const loaded = await loadGameForAdminDelete(client, TABLE, META, GAME_ID, 0);
    assert.equal(loaded?.cbit, 1);
  });
});
