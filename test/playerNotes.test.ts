import { beforeEach, describe, test, vi } from 'vitest';
import assert from 'node:assert/strict';
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';

const { send } = vi.hoisted(() => ({
  send: vi.fn(),
}));

vi.mock('../lib/ddb.js', () => ({
  ddbDocClient: { send },
}));

import {
  getPlayerNote,
  listPlayerNoteSubjectIds,
  playerNotePk,
  putPlayerNote,
} from '../lib/playerNotes/storage.js';
import {
  validatePrivateMarkdownNote,
  PLAYER_NOTE_MAX_BYTES,
} from '../lib/playerNotes/validate.js';
import { getPlayerNoteAuth, updatePlayerNoteAuth } from '../lib/playerNotes/handlers.js';

const TABLE = 'abstract-play-test';
const OWNER = 'owner-user';
const SUBJECT = 'subject-user';

function storeKey(pk: string, sk: string): string {
  return `${pk}\0${sk}`;
}

type Store = Map<string, Record<string, unknown>>;

function installStoreMock(store: Store) {
  send.mockImplementation(async (cmd: unknown) => {
    if (cmd instanceof GetCommand) {
      const key = cmd.input.Key!;
      return { Item: store.get(storeKey(String(key.pk), String(key.sk))) };
    }
    if (cmd instanceof PutCommand) {
      const item = cmd.input.Item!;
      store.set(storeKey(String(item.pk), String(item.sk)), { ...item });
      return {};
    }
    if (cmd instanceof DeleteCommand) {
      const key = cmd.input.Key!;
      store.delete(storeKey(String(key.pk), String(key.sk)));
      return {};
    }
    if (cmd instanceof QueryCommand) {
      const pk = cmd.input.ExpressionAttributeValues?.[':pk'];
      const items = [...store.values()].filter((i) => i.pk === pk);
      return { Items: items };
    }
    throw new Error('unexpected command');
  });
}

describe('validatePrivateMarkdownNote', () => {
  test('allows image markdown', () => {
    const result = validatePrivateMarkdownNote('![pic](https://example.com/a.png)');
    assert.equal(result.ok, true);
  });

  test('rejects HTML', () => {
    const result = validatePrivateMarkdownNote('<div>hi</div>');
    assert.equal(result.ok, false);
  });

  test('rejects over byte limit', () => {
    const big = 'a'.repeat(PLAYER_NOTE_MAX_BYTES + 1);
    const result = validatePrivateMarkdownNote(big);
    assert.equal(result.ok, false);
  });
});

describe('player note storage', () => {
  beforeEach(() => {
    send.mockReset();
    process.env.ABSTRACT_PLAY_TABLE = TABLE;
  });

  test('list and get round-trip', async () => {
    const store: Store = new Map();
    installStoreMock(store);
    const client = { send } as unknown as Parameters<typeof putPlayerNote>[0];
    await putPlayerNote(client, TABLE, OWNER, SUBJECT, 'hello');
    const note = await getPlayerNote(client, TABLE, OWNER, SUBJECT);
    assert.equal(note, 'hello');
    const subjects = await listPlayerNoteSubjectIds(client, TABLE, OWNER);
    assert.deepEqual(subjects, [SUBJECT]);
  });
});

describe('player note auth handlers', () => {
  let store: Store;

  beforeEach(() => {
    send.mockReset();
    store = new Map();
    installStoreMock(store);
    process.env.ABSTRACT_PLAY_TABLE = TABLE;
  });

  test('get returns note for owner', async () => {
    store.set(storeKey(playerNotePk(OWNER), SUBJECT), {
      pk: playerNotePk(OWNER),
      sk: SUBJECT,
      note: 'secret',
    });
    const res = await getPlayerNoteAuth(OWNER, { subjectId: SUBJECT });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.note, 'secret');
  });

  test('update creates note when subject exists', async () => {
    store.set(storeKey('USERS', SUBJECT), { pk: 'USERS', sk: SUBJECT });
    const res = await updatePlayerNoteAuth(OWNER, {
      subjectId: SUBJECT,
      note: '**bold**',
    });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.note, '**bold**');
    assert.deepEqual(body.playerNoteSubjects, [SUBJECT]);
  });
});