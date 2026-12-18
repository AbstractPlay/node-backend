import { ddbDocClient } from '../ddb.js';
import { headers, formatReturnError, logGetItemError } from '../api/http.js';
import {
  deletePlayerNote,
  getPlayerNote,
  isKnownPlayerSubject,
  listPlayerNoteSubjectIds,
  putPlayerNote,
} from './storage.js';
import { validatePrivateMarkdownNote } from './validate.js';

function tableName(): string | undefined {
  return process.env.ABSTRACT_PLAY_TABLE;
}

function badRequest(message: string) {
  return {
    statusCode: 400,
    body: JSON.stringify({ message }),
    headers,
  };
}

function parseSubjectId(pars: { subjectId?: string }): string | undefined {
  const id = pars?.subjectId;
  if (typeof id !== 'string' || id.trim().length === 0) {
    return undefined;
  }
  return id.trim();
}

export async function getPlayerNoteAuth(userId: string, pars: { subjectId?: string }) {
  const subjectId = parseSubjectId(pars);
  if (subjectId === undefined) {
    return badRequest('subjectId is required.');
  }
  if (subjectId === userId) {
    return badRequest('Notes about yourself are not supported.');
  }
  const table = tableName();
  if (!table) {
    return formatReturnError('ABSTRACT_PLAY_TABLE is not configured.');
  }
  try {
    const note = await getPlayerNote(ddbDocClient, table, userId, subjectId);
    return {
      statusCode: 200,
      body: JSON.stringify({ note }),
      headers,
    };
  } catch (err) {
    logGetItemError(err);
    return formatReturnError(`Unable to get player note for ${subjectId}`);
  }
}

export async function updatePlayerNoteAuth(
  userId: string,
  pars: { subjectId?: string; note?: string },
) {
  const subjectId = parseSubjectId(pars);
  if (subjectId === undefined) {
    return badRequest('subjectId is required.');
  }
  if (subjectId === userId) {
    return badRequest('Notes about yourself are not supported.');
  }
  const table = tableName();
  if (!table) {
    return formatReturnError('ABSTRACT_PLAY_TABLE is not configured.');
  }

  const rawNote = pars.note;
  const clearing = rawNote === undefined || rawNote === null || rawNote.length === 0;

  let savedNote: string | null = null;

  if (!clearing) {
    const validated = validatePrivateMarkdownNote(rawNote);
    if (!validated.ok) {
      return badRequest(validated.message);
    }
    try {
      const known = await isKnownPlayerSubject(ddbDocClient, table, subjectId);
      if (!known) {
        return badRequest('Player not found.');
      }
      await putPlayerNote(ddbDocClient, table, userId, subjectId, validated.text);
      savedNote = validated.text;
    } catch (err) {
      logGetItemError(err);
      return formatReturnError(`Unable to update player note for ${subjectId}`);
    }
  } else {
    try {
      await deletePlayerNote(ddbDocClient, table, userId, subjectId);
    } catch (err) {
      logGetItemError(err);
      return formatReturnError(`Unable to clear player note for ${subjectId}`);
    }
  }

  try {
    const playerNoteSubjects = await listPlayerNoteSubjectIds(ddbDocClient, table, userId);
    return {
      statusCode: 200,
      body: JSON.stringify({
        note: savedNote,
        playerNoteSubjects,
      }),
      headers,
    };
  } catch (err) {
    logGetItemError(err);
    return formatReturnError('Unable to list player notes after update');
  }
}