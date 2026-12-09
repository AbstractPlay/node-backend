import { GetCommand, UpdateCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { consumeFixedWindowLimit, windowExpiresAtSec } from '../rateLimit/fixedWindow.js';
import { hashRateKey } from '../rateLimit/hashKey.js';
import {
  activeLadderInvitationExpiry,
  activeTournamentInvitationExpiryForSeries,
} from '../notifications.js';

export const INVITE_ABUSE_PK_PREFIX = 'RATELIMIT#invite_abuse#';

export type InviteLimitCode =
  | 'h1_daily_target'
  | 'h2_weekly_pair'
  | 'h3_inbound_invitee'
  | 'h4_active_notification';

export type InviteHarassmentDecline = {
  inviteLimitCode: InviteLimitCode;
  message: string;
  nextInviteAt: number;
  retryAfterSec?: number;
};

const MS_PER_DAY = 86_400_000;
const PAIR_WEEK_LIMIT = 3;
const INBOUND_DAY_LIMIT = 5;

export function utcDaySortKey(nowMs: number): string {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${day}`;
}

export function nextUtcMidnightMs(nowMs: number): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
}

function decline(
  code: InviteLimitCode,
  message: string,
  nextInviteAt: number,
  nowMs: number,
): InviteHarassmentDecline {
  const retryAfterSec = Math.max(0, Math.ceil((nextInviteAt - nowMs) / 1000));
  return { inviteLimitCode: code, message, nextInviteAt, retryAfterSec };
}

async function readCounter(
  client: DynamoDBDocumentClient,
  tableName: string,
  pk: string,
  sk: string,
): Promise<number> {
  const data = await client.send(new GetCommand({
    TableName: tableName,
    Key: { pk, sk },
    ProjectionExpression: '#c',
    ExpressionAttributeNames: { '#c': 'c' },
  }));
  const c = data.Item?.c;
  return typeof c === 'number' ? c : 0;
}

async function pairWeekCount(
  client: DynamoDBDocumentClient,
  tableName: string,
  inviterId: string,
  inviteeId: string,
  nowMs: number,
): Promise<{ total: number; oldestDayWithCount?: string }> {
  const pk = `${INVITE_ABUSE_PK_PREFIX}pair#${hashRateKey(`${inviterId}:${inviteeId}`)}`;
  let total = 0;
  let oldestDay: string | undefined;
  for (let i = 0; i < 7; i += 1) {
    const dayMs = nowMs - i * MS_PER_DAY;
    const sk = utcDaySortKey(dayMs);
    const c = await readCounter(client, tableName, pk, sk);
    if (c > 0) {
      total += c;
      oldestDay = sk;
    }
  }
  return { total, oldestDayWithCount: oldestDay };
}

function nextInviteAtFromDayKey(dayKey: string): number {
  const [y, mo, d] = dayKey.split('-').map(Number);
  return Date.UTC(y!, mo! - 1, d! + 7, 0, 0, 0, 0);
}

export type InviteHarassmentCheckInput = {
  kind: 'ladder' | 'tournament';
  inviterId: string;
  inviteeId: string;
  targetId: string;
  seriesKey?: string;
};

export async function checkInviteHarassmentLimits(
  client: DynamoDBDocumentClient,
  tableName: string,
  input: InviteHarassmentCheckInput,
): Promise<InviteHarassmentDecline | undefined> {
  const nowMs = Date.now();
  const { inviterId, inviteeId, targetId, kind } = input;

  if (kind === 'ladder') {
    const exp = await activeLadderInvitationExpiry(client, tableName, inviteeId, targetId);
    if (exp !== undefined) {
      return decline(
        'h4_active_notification',
        'They already have a pending invitation to this ladder.',
        exp * 1000,
        nowMs,
      );
    }
  } else {
    const seriesKey = input.seriesKey ?? targetId;
    const exp = await activeTournamentInvitationExpiryForSeries(
      client,
      tableName,
      inviteeId,
      seriesKey,
    );
    if (exp !== undefined) {
      return decline(
        'h4_active_notification',
        'They already have a pending invitation to this tournament.',
        exp * 1000,
        nowMs,
      );
    }
  }

  const h1Pk = `${INVITE_ABUSE_PK_PREFIX}h1#${hashRateKey(`${inviterId}:${inviteeId}:${kind}:${targetId}`)}`;
  const daySk = utcDaySortKey(nowMs);
  const h1Count = await readCounter(client, tableName, h1Pk, daySk);
  if (h1Count >= 1) {
    const kindLabel = kind === 'ladder' ? 'ladder' : 'tournament';
    return decline(
      'h1_daily_target',
      `You already invited this player to this ${kindLabel} today.`,
      nextUtcMidnightMs(nowMs),
      nowMs,
    );
  }

  const pair = await pairWeekCount(client, tableName, inviterId, inviteeId, nowMs);
  if (pair.total >= PAIR_WEEK_LIMIT) {
    const nextAt = pair.oldestDayWithCount !== undefined
      ? nextInviteAtFromDayKey(pair.oldestDayWithCount)
      : nextUtcMidnightMs(nowMs);
    return decline(
      'h2_weekly_pair',
      'You have reached the limit of invitations to this player for now.',
      nextAt,
      nowMs,
    );
  }

  const inboundPk = `${INVITE_ABUSE_PK_PREFIX}inbound#${hashRateKey(inviteeId)}`;
  const inboundCount = await readCounter(client, tableName, inboundPk, daySk);
  if (inboundCount >= INBOUND_DAY_LIMIT) {
    return decline(
      'h3_inbound_invitee',
      'This player has received too many invitations today; try again later.',
      nextUtcMidnightMs(nowMs),
      nowMs,
    );
  }

  return undefined;
}

export async function recordInviteEnqueued(
  client: DynamoDBDocumentClient,
  tableName: string,
  input: InviteHarassmentCheckInput,
): Promise<void> {
  const nowMs = Date.now();
  const { inviterId, inviteeId, targetId, kind } = input;
  const daySk = utcDaySortKey(nowMs);
  const exp = windowExpiresAtSec(nowMs, 'day');

  const h1Pk = `${INVITE_ABUSE_PK_PREFIX}h1#${hashRateKey(`${inviterId}:${inviteeId}:${kind}:${targetId}`)}`;
  await consumeFixedWindowLimit({
    tableName,
    client,
    pk: h1Pk,
    sk: daySk,
    limit: 1,
    expiresAtSec: exp,
    layer: 'invite_h1',
  });

  const pairPk = `${INVITE_ABUSE_PK_PREFIX}pair#${hashRateKey(`${inviterId}:${inviteeId}`)}`;
  await client.send(new UpdateCommand({
    TableName: tableName,
    Key: { pk: pairPk, sk: daySk },
    UpdateExpression: 'SET #c = if_not_exists(#c, :zero) + :inc, expiresAt = :exp',
    ExpressionAttributeNames: { '#c': 'c' },
    ExpressionAttributeValues: {
      ':zero': 0,
      ':inc': 1,
      ':exp': exp,
    },
  }));

  const inboundPk = `${INVITE_ABUSE_PK_PREFIX}inbound#${hashRateKey(inviteeId)}`;
  await consumeFixedWindowLimit({
    tableName,
    client,
    pk: inboundPk,
    sk: daySk,
    limit: INBOUND_DAY_LIMIT,
    expiresAtSec: exp,
    layer: 'invite_inbound',
  });
}