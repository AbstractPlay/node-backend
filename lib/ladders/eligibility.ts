import { GetCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { isVacationStintLive } from '../vacation/resolve.js';
import type { VacationUserFields } from '../vacation/types.js';
import {
  getLadderPairLastPlayedAt,
  isWithinRematchCooldown,
} from './pairHistory.js';
import type { LadderPlayerRecord, LadderRecord, LadderTuning } from './types.js';
import { effectiveLadderTuning } from './tuning.js';

export type LadderEligibilityReject =
  | 'ladder_not_found'
  | 'ladder_not_active'
  | 'not_active_member'
  | 'opponent_not_active_member'
  | 'caller_at_cap'
  | 'opponent_at_cap'
  | 'out_of_reach'
  | 'on_vacation'
  | 'opponent_on_vacation'
  | 'rematch_cooldown'
  | 'open_ladder_game_between_players'
  | 'alone_on_ladder';

export function assertLadderMatchmakingOpen(ladder: LadderRecord): LadderEligibilityReject | null {
  if (ladder.status !== 'active') {
    return 'ladder_not_active';
  }
  return null;
}

export function assertActiveLadderMember(
  player: LadderPlayerRecord | undefined,
): LadderEligibilityReject | null {
  if (player === undefined || player.membershipStatus !== 'active') {
    return 'not_active_member';
  }
  return null;
}

export function assertUnderLadderConcurrentCap(
  player: LadderPlayerRecord,
  tuning: LadderTuning,
  which: 'caller' | 'opponent',
): LadderEligibilityReject | null {
  const count = player.activeLadderGameCount ?? 0;
  if (count >= tuning.maxConcurrentLadderGames) {
    return which === 'caller' ? 'caller_at_cap' : 'opponent_at_cap';
  }
  return null;
}

export async function loadUserVacationFields(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
): Promise<VacationUserFields | undefined> {
  const data = await client.send(new GetCommand({
    TableName: tableName,
    Key: { pk: 'USER', sk: userId },
    ProjectionExpression: 'vacationStartsAt, vacationStintStartedAt, vacationEndsAt, vacationOpenEnded, vacationPauseMsUsed, vacationQuotaYear',
  }));
  return data.Item as VacationUserFields | undefined;
}

export async function assertNotOnVacation(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  now: number,
  which: 'caller' | 'opponent',
): Promise<LadderEligibilityReject | null> {
  const fields = await loadUserVacationFields(client, tableName, userId);
  if (fields !== undefined && isVacationStintLive(fields, now)) {
    return which === 'caller' ? 'on_vacation' : 'opponent_on_vacation';
  }
  return null;
}

export async function assertRematchAllowed(
  client: DynamoDBDocumentClient,
  tableName: string,
  ladderId: string,
  userA: string,
  userB: string,
  tuning: LadderTuning,
  now: number,
): Promise<LadderEligibilityReject | null> {
  const last = await getLadderPairLastPlayedAt(client, tableName, ladderId, userA, userB);
  if (isWithinRematchCooldown(last, tuning.rematchCooldownDays, now)) {
    return 'rematch_cooldown';
  }
  return null;
}

export function eligibilityMessage(reason: LadderEligibilityReject): string {
  switch (reason) {
    case 'ladder_not_found':
      return 'Ladder not found';
    case 'ladder_not_active':
      return 'This ladder is not accepting matchmaking right now';
    case 'not_active_member':
      return 'You are not an active member of this ladder';
    case 'opponent_not_active_member':
      return 'Opponent is not an active ladder member';
    case 'caller_at_cap':
      return 'You have the maximum number of active ladder games';
    case 'opponent_at_cap':
      return 'Opponent has the maximum number of active ladder games';
    case 'out_of_reach':
      return 'Opponent is outside your challenge reach band';
    case 'on_vacation':
      return 'Matchmaking is unavailable while you are on vacation';
    case 'opponent_on_vacation':
      return 'Opponent is on vacation';
    case 'rematch_cooldown':
      return 'Rematch cooldown has not elapsed for this opponent';
    case 'open_ladder_game_between_players':
      return 'You already have an in-progress ladder game with this opponent';
    case 'alone_on_ladder':
      return 'No eligible opponents on this ladder';
    default:
      return 'Not eligible for ladder matchmaking';
  }
}