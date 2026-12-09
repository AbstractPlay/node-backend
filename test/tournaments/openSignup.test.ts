import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { resolveOpenSignupTournament } from '../../lib/tournaments/openSignup.js';

function mockClient(items: Record<string, unknown>[]): DynamoDBDocumentClient {
  const byKey = new Map<string, Record<string, unknown>>();
  for (const item of items) {
    byKey.set(`${item.pk}\0${item.sk}`, item);
  }
  return {
    send: async (cmd: unknown) => {
      if (cmd instanceof GetCommand) {
        const key = cmd.input.Key!;
        return { Item: byKey.get(`${key.pk}\0${key.sk}`) };
      }
      if (cmd instanceof QueryCommand) {
        return { Items: items.filter(i => i.pk === 'TOURNAMENT') };
      }
      throw new Error('unexpected command');
    },
  } as unknown as DynamoDBDocumentClient;
}

describe('resolveOpenSignupTournament', () => {
  test('returns signup row when context is not started', async () => {
    const tid = 'signup-1';
    const client = mockClient([
      {
        pk: 'TOURNAMENT',
        sk: tid,
        id: tid,
        metaGame: 'go',
        variants: [],
        number: 1,
        started: false,
      },
    ]);
    const row = await resolveOpenSignupTournament(client, 'table', tid);
    assert.equal(row?.id, tid);
  });

  test('follows nextid when started', async () => {
    const running = 'run-1';
    const next = 'signup-2';
    const client = mockClient([
      {
        pk: 'TOURNAMENT',
        sk: running,
        id: running,
        metaGame: 'go',
        variants: [],
        number: 2,
        started: true,
        nextid: next,
      },
      {
        pk: 'TOURNAMENT',
        sk: next,
        id: next,
        metaGame: 'go',
        variants: [],
        number: 3,
        started: false,
      },
    ]);
    const row = await resolveOpenSignupTournament(client, 'table', running);
    assert.equal(row?.id, next);
  });
});