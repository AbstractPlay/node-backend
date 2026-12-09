import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { headers, formatReturnError } from '../api/http.js';
import type { LambdaHttpResponse } from '../api/http.js';
import { ddbDocClient } from '../ddb.js';
import { inAppSettingsMapForUserIds } from '../games/playHandlers.js';
import { formatLadderDisplayName } from '../ladders/displayName.js';
import { getLadderRecord } from '../ladders/ladderStore.js';
import type { User } from '../api/types.js';
import {
  resolveOpenSignupTournament,
  loadTournamentRow,
} from '../tournaments/openSignup.js';
import {
  isActiveLadderMember,
  inviterCanInviteTournamentSeries,
  isOnTournamentSignupList,
  tournamentSeriesKey,
  validateInviteeHuman,
} from './eligibility.js';
import { deliverCompetitionInvite } from './delivery.js';

const TABLE = () => process.env.ABSTRACT_PLAY_TABLE!;

function jsonOk(body: unknown): LambdaHttpResponse {
  return {
    statusCode: 200,
    body: JSON.stringify(body),
    headers,
  };
}

function inviteConflict(body: Record<string, unknown>): LambdaHttpResponse {
  return {
    statusCode: 409,
    body: JSON.stringify(body),
    headers,
  };
}

async function loadUserName(userId: string): Promise<string> {
  const data = await ddbDocClient.send(new GetCommand({
    TableName: TABLE(),
    Key: { pk: 'USERS', sk: userId },
  }));
  const item = data.Item as User | undefined;
  return item?.name ?? userId;
}

export async function handleInviteToLadder(
  inviterId: string,
  pars: { ladderId?: string; inviteeId?: string },
): Promise<LambdaHttpResponse> {
  const ladderId = pars.ladderId?.trim();
  const inviteeId = pars.inviteeId?.trim();
  if (!ladderId || !inviteeId) {
    return formatReturnError('ladderId and inviteeId are required');
  }
  if (inviteeId === inviterId) {
    return formatReturnError('You cannot invite yourself');
  }
  if (!(await validateInviteeHuman(inviteeId))) {
    return formatReturnError('Invalid invitee');
  }
  if (!(await isActiveLadderMember(ladderId, inviterId))) {
    return {
      statusCode: 403,
      body: JSON.stringify({ message: 'You must be an active ladder member to send invitations.' }),
      headers,
    };
  }
  const ladder = await getLadderRecord(ladderId);
  if (ladder === undefined) {
    return {
      statusCode: 404,
      body: JSON.stringify({ message: 'Ladder not found' }),
      headers,
    };
  }
  if (await isActiveLadderMember(ladderId, inviteeId)) {
    return inviteConflict({
      message: 'This player is already a member of this ladder.',
    });
  }

  const tableName = TABLE();
  const [inviterName, settingsMap] = await Promise.all([
    loadUserName(inviterId),
    inAppSettingsMapForUserIds([inviteeId]),
  ]);
  const displayName = formatLadderDisplayName(ladder.metaGame, ladder.variants ?? []);

  const result = await deliverCompetitionInvite(
    ddbDocClient,
    tableName,
    inviteeId,
    {
      type: 'ladderInvitation',
      ladderId,
      metaGame: ladder.metaGame,
      variants: ladder.variants ?? [],
      inviterId,
      inviterName,
      displayName,
    },
    {
      kind: 'ladder',
      inviterId,
      inviteeId,
      targetId: ladderId,
    },
    settingsMap.get(inviteeId),
  );

  if (result.outcome === 'declined') {
    return inviteConflict(result.decline);
  }
  return jsonOk({ ok: true });
}

export async function handleInviteToTournament(
  inviterId: string,
  pars: { id?: string; inviteeId?: string },
): Promise<LambdaHttpResponse> {
  const tournamentId = pars.id?.trim();
  const inviteeId = pars.inviteeId?.trim();
  if (!tournamentId || !inviteeId) {
    return formatReturnError('id and inviteeId are required');
  }
  if (inviteeId === inviterId) {
    return formatReturnError('You cannot invite yourself');
  }
  if (!(await validateInviteeHuman(inviteeId))) {
    return formatReturnError('Invalid invitee');
  }
  const tableName = TABLE();
  const client = ddbDocClient;

  const contextRow = await loadTournamentRow(client, tableName, tournamentId);
  if (contextRow === undefined) {
    return {
      statusCode: 404,
      body: JSON.stringify({ message: 'Tournament not found' }),
      headers,
    };
  }

  if (!(await inviterCanInviteTournamentSeries(client, tableName, tournamentId, inviterId))) {
    return {
      statusCode: 403,
      body: JSON.stringify({ message: 'You must be enrolled in this tournament series to send invitations.' }),
      headers,
    };
  }

  const signup = await resolveOpenSignupTournament(client, tableName, tournamentId);
  if (signup === undefined) {
    return inviteConflict({
      message: 'No open registration for this tournament series.',
    });
  }

  const seriesKey = tournamentSeriesKey(signup);
  if (await isOnTournamentSignupList(client, tableName, signup.id, inviteeId)) {
    return inviteConflict({
      message: 'This player is already registered for the next tournament in this series.',
    });
  }

  const [inviterName, settingsMap] = await Promise.all([
    loadUserName(inviterId),
    inAppSettingsMapForUserIds([inviteeId]),
  ]);

  const matchLegs = signup.matchLegs === 2 ? 2 as const : undefined;
  const result = await deliverCompetitionInvite(
    client,
    tableName,
    inviteeId,
    {
      type: 'tournamentInvitation',
      tournamentId: signup.id,
      seriesKey,
      metaGame: signup.metaGame,
      variants: signup.variants ?? [],
      number: signup.number,
      ...(matchLegs !== undefined ? { matchLegs } : {}),
      inviterId,
      inviterName,
    },
    {
      kind: 'tournament',
      inviterId,
      inviteeId,
      targetId: signup.id,
      seriesKey,
    },
    settingsMap.get(inviteeId),
  );

  if (result.outcome === 'declined') {
    return inviteConflict(result.decline);
  }
  return jsonOk({ ok: true });
}