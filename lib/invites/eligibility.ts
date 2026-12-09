import {
  GetCommand,
  QueryCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import { getLadderPlayer } from '../ladders/ladderStore.js';
import { filterHumanIds } from '../participants.js';
import { tournamentSeriesCounterSk } from '../tournaments/matchLegs.js';
import {
  loadTournamentRow,
  resolveOpenSignupTournament,
  type OpenSignupTournament,
} from '../tournaments/openSignup.js';

export async function isActiveLadderMember(
  ladderId: string,
  userId: string,
): Promise<boolean> {
  const player = await getLadderPlayer(ladderId, userId);
  return player !== undefined && player.membershipStatus === 'active';
}

export async function isEnrolledInTournament(
  client: DynamoDBDocumentClient,
  tableName: string,
  tournamentId: string,
  userId: string,
): Promise<boolean> {
  let lastKey: Record<string, unknown> | undefined;
  do {
    const result = await client.send(new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: '#pk = :pk AND begins_with(#sk, :skPrefix)',
      ExpressionAttributeNames: { '#pk': 'pk', '#sk': 'sk' },
      ExpressionAttributeValues: {
        ':pk': 'TOURNAMENTPLAYER',
        ':skPrefix': `${tournamentId}#`,
      },
      ExclusiveStartKey: lastKey,
    }));
    for (const item of result.Items ?? []) {
      if ((item as { playerid?: string }).playerid === userId) {
        return true;
      }
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  return false;
}

export async function inviterCanInviteTournamentSeries(
  client: DynamoDBDocumentClient,
  tableName: string,
  contextTournamentId: string,
  inviterId: string,
): Promise<boolean> {
  if (await isEnrolledInTournament(client, tableName, contextTournamentId, inviterId)) {
    return true;
  }
  const open = await resolveOpenSignupTournament(client, tableName, contextTournamentId);
  if (open !== undefined && open.id !== contextTournamentId) {
    return isEnrolledInTournament(client, tableName, open.id, inviterId);
  }
  return false;
}

export async function isOnTournamentSignupList(
  client: DynamoDBDocumentClient,
  tableName: string,
  signupTournamentId: string,
  userId: string,
): Promise<boolean> {
  const sk = `${signupTournamentId}#1#${userId}`;
  const data = await client.send(new GetCommand({
    TableName: tableName,
    Key: { pk: 'TOURNAMENTPLAYER', sk },
    ProjectionExpression: '#pk',
    ExpressionAttributeNames: { '#pk': 'pk' },
  }));
  return data.Item !== undefined;
}

export function tournamentSeriesKey(row: OpenSignupTournament): string {
  return tournamentSeriesCounterSk(row.metaGame, row.variants ?? [], row.matchLegs);
}

export async function validateInviteeHuman(inviteeId: string): Promise<boolean> {
  const humans = await filterHumanIds([inviteeId]);
  return humans.length === 1;
}