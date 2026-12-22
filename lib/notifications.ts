import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';
import { isBotId, isBotIdOnTable, filterHumanIds } from './participants.js';
import { wsBroadcast } from './wsBroadcast.js';

export const NOTIFICATION_PK_PREFIX = 'NOTIFICATION#';
export const NOTIFICATION_INITIAL_TTL_DAYS = 180;
export const NOTIFICATION_SEEN_TTL_DAYS = 30;

const SEC_PER_DAY = 86_400;

export const IN_APP_NOTIFICATION_CATEGORIES = [
  'challenges',
  'gameStart',
  'gameEnd',
  'ratingChange',
  'eventInvitation',
  'ladderInvitation',
  'tournamentInvitation',
  'eventEnd',
  'completedGameChat',
  'tournamentChat',
  'ladderChat',
  'ladderJoin',
  'ladderLeave',
  'ladderActive',
  'ladderPointsGain',
  'ladderPointsLoss',
  'ladderRankUp',
  'ladderRankDown',
  'ladderBoot',
  'ladderDecay',
  'tournamentStart',
  'tournamentEnd',
  'feedbackReply',
  'feedbackStatus',
  'feedbackDeleted',
  'feedbackReviewRequested',
  'feedbackNew',
  'bots',
] as const;

export type InAppNotificationCategory = typeof IN_APP_NOTIFICATION_CATEGORIES[number];

export type InAppNotificationUserSettings = {
  all?: {
    inAppNotifications?: Partial<Record<InAppNotificationCategory, boolean>>;
    [k: string]: unknown;
  };
  [k: string]: unknown;
};

export type InAppSettingsByUserId = ReadonlyMap<
  string,
  InAppNotificationUserSettings | undefined
>;

export function inAppSettingsMapFromUsers(
  users: ReadonlyArray<{ id: string; settings?: unknown }>,
): Map<string, InAppNotificationUserSettings | undefined> {
  return new Map(users.map(u => [u.id, u.settings as InAppNotificationUserSettings | undefined]));
}

export function inAppCategoryForBody(body: NotificationBody): InAppNotificationCategory {
  switch (body.type) {
    case 'challengeIssued':
    case 'challengeDeclined':
    case 'challengeRevoked':
    case 'challengeSlotOpened':
    case 'challengeParticipantLeft':
      return 'challenges';
    case 'gameStart':
      return 'gameStart';
    case 'gameEnd':
      return 'gameEnd';
    case 'ratingChange':
      return 'ratingChange';
    case 'eventInvitation':
      return 'eventInvitation';
    case 'ladderInvitation':
      return 'ladderInvitation';
    case 'tournamentInvitation':
      return 'tournamentInvitation';
    case 'eventEnd':
      return 'eventEnd';
    case 'completedGameChat':
      return 'completedGameChat';
    case 'tournamentChat':
      return 'tournamentChat';
    case 'ladderChat':
      return 'ladderChat';
    case 'ladderJoin':
      return 'ladderJoin';
    case 'ladderLeave':
      return 'ladderLeave';
    case 'ladderActive':
      return 'ladderActive';
    case 'ladderPointsChange':
      return body.delta < 0 ? 'ladderPointsLoss' : 'ladderPointsGain';
    case 'ladderRankChange':
      return body.rankAfter < body.rankBefore ? 'ladderRankUp' : 'ladderRankDown';
    case 'ladderBoot':
      return 'ladderBoot';
    case 'ladderDecay':
      return 'ladderDecay';
    case 'tournamentStart':
      return 'tournamentStart';
    case 'tournamentEnd':
      return 'tournamentEnd';
    case 'feedbackReply':
      return 'feedbackReply';
    case 'feedbackStatus':
      return 'feedbackStatus';
    case 'feedbackDeleted':
      return 'feedbackDeleted';
    case 'feedbackReviewRequested':
      return 'feedbackReviewRequested';
    case 'feedbackNew':
      return 'feedbackNew';
    case 'botMoveFailed':
    case 'botOwnerPing':
      return 'bots';
    default: {
      const _exhaustive: never = body;
      return _exhaustive;
    }
  }
}

export function wantsInAppNotification(
  settings: InAppNotificationUserSettings | undefined,
  category: InAppNotificationCategory,
): boolean {
  const prefs = settings?.all?.inAppNotifications;
  if (prefs === undefined) {
    return true;
  }
  if (!Object.prototype.hasOwnProperty.call(prefs, category)) {
    return true;
  }
  return prefs[category] === true;
}

function userSettingsFromMap(
  settingsByUserId: InAppSettingsByUserId | undefined,
  userId: string,
): InAppNotificationUserSettings | undefined {
  return settingsByUserId?.get(userId);
}

export type NotificationBody =
  | {
    type: 'gameStart';
    gameId: string;
    metaGame: string;
    variants: string[];
    opponentId: string;
    opponentName: string;
    playMode?: 'arena';
  }
  | {
    type: 'gameEnd';
    gameId: string;
    metaGame: string;
    variants: string[];
    result: 'win' | 'lose' | 'draw';
    opponentId?: string;
    opponentName?: string;
    scores?: NotificationScore[];
    playMode?: 'arena';
  }
  | {
    type: 'ratingChange';
    metaGame: string;
    variants: string[];
    gameId?: string;
    oldRating: number;
    newRating: number;
    oldRd: number;
    newRd: number;
    oldProvisional: boolean;
    newProvisional: boolean;
    delta: number;
  }
  | {
    type: 'challengeIssued';
    challengeId: string;
    metaGame: string;
    challengerId: string;
    challengerName: string;
    note?: string;
  }
  | {
    type: 'challengeDeclined';
    challengeId: string;
    metaGame: string;
    declinerId: string;
    declinerName: string;
    note?: string;
  }
  | {
    type: 'challengeRevoked';
    challengeId: string;
    metaGame: string;
    revokerId: string;
    revokerName: string;
    note?: string;
  }
  | {
    type: 'challengeSlotOpened';
    challengeId: string;
    metaGame: string;
    participantId: string;
    participantName: string;
    openSlots: number;
    note?: string;
  }
  | {
    type: 'challengeParticipantLeft';
    challengeId: string;
    metaGame: string;
    participantId: string;
    participantName: string;
  }
  | {
    type: 'eventInvitation';
    eventId: string;
    eventName: string;
    organizerId: string;
    organizerName: string;
  }
  | {
    type: 'ladderInvitation';
    ladderId: string;
    metaGame: string;
    variants: string[];
    inviterId: string;
    inviterName: string;
    displayName?: string;
  }
  | {
    type: 'tournamentInvitation';
    tournamentId: string;
    seriesKey: string;
    metaGame: string;
    variants: string[];
    number: number;
    matchLegs?: 1 | 2;
    inviterId: string;
    inviterName: string;
  }
  | {
    type: 'eventEnd';
    eventId: string;
    eventName: string;
    winnerNames?: string[];
  }
  | {
    type: 'completedGameChat';
    gameId: string;
    metaGame: string;
    variants: string[];
    commenterId: string;
    commenterName: string;
    backfill?: boolean;
  }
  | {
    type: 'tournamentChat';
    tournamentId: string;
    metaGame: string;
    variants: string[];
    commenterId: string;
    commenterName: string;
  }
  | {
    type: 'ladderChat';
    ladderId: string;
    metaGame: string;
    variants: string[];
    commenterId: string;
    commenterName: string;
  }
  | {
    type: 'ladderJoin';
    ladderId: string;
    metaGame: string;
    variants: string[];
    displayName: string;
  }
  | {
    type: 'ladderLeave';
    ladderId: string;
    metaGame: string;
    variants: string[];
    displayName: string;
  }
  | {
    type: 'ladderActive';
    ladderId: string;
    metaGame: string;
    variants: string[];
    displayName: string;
  }
  | {
    type: 'ladderDecay';
    ladderId: string;
    metaGame: string;
    variants: string[];
    delta: number;
    pointsBefore: number;
    pointsAfter: number;
  }
  | {
    type: 'ladderPointsChange';
    ladderId: string;
    gameId: string;
    metaGame: string;
    variants: string[];
    delta: number;
    pointsBefore: number;
    pointsAfter: number;
    opponentId: string;
  }
  | {
    type: 'ladderRankChange';
    ladderId: string;
    gameId: string;
    metaGame: string;
    variants: string[];
    rankBefore: number;
    rankAfter: number;
    opponentId?: string;
  }
  | {
    type: 'ladderBoot';
    ladderId: string;
    gameId?: string;
    metaGame: string;
    variants: string[];
    reason: string;
  }
  | {
    type: 'tournamentStart';
    tournamentId: string;
    metaGame: string;
    number: number;
    variants: string[];
  }
  | {
    type: 'tournamentEnd';
    tournamentId: string;
    metaGame: string;
    number: number;
    variants: string[];
    winnerName?: string;
  }
  | {
    type: 'feedbackReply';
    postId: string;
    kind: string;
    title: string;
    commentPreview?: string;
  }
  | {
    type: 'feedbackStatus';
    postId: string;
    kind: string;
    title: string;
    status: string;
  }
  | {
    type: 'feedbackDeleted';
    kind: string;
    title: string;
    reason: string;
  }
  | {
    type: 'feedbackReviewRequested';
    postId: string;
    kind: string;
    title: string;
  }
  | {
    type: 'feedbackNew';
    postId: string;
    kind: string;
    title: string;
  }
  | {
    type: 'botMoveFailed';
    botId: string;
    botName: string;
    gameId: string;
    metaGame: string;
    variants: string[];
    verb: 'move' | 'pie';
    detail?: string;
  }
  | {
    type: 'botOwnerPing';
    botId: string;
    botName: string;
    message: string;
    gameId?: string;
    metaGame?: string;
    variants?: string[];
  };

export type NotificationRecord = {
  pk: string;
  sk: string;
  body: NotificationBody;
  expiresAt: number;
};

export type NotificationStatus = 'new' | 'read';

export type ClientNotification = {
  sk: string;
  createdAt: number;
  body: NotificationBody;
  status: NotificationStatus;
};

/** `new` while TTL is still the initial long window; `read` after seen (shorter TTL). */
export function notificationStatusFromExpiresAt(
  expiresAt: number,
  nowSec = Math.floor(Date.now() / 1000),
): NotificationStatus {
  const longTtlThresholdSec = nowSec + NOTIFICATION_SEEN_TTL_DAYS * SEC_PER_DAY;
  return expiresAt > longTtlThresholdSec ? 'new' : 'read';
}

export type NotificationGamePlayer = {
  id: string;
  name: string;
};

export type NotificationScore = string | number;

export type GameEndScoreEngine = {
  numplayers: number;
  getPlayerScore(player: number): NotificationScore | null | undefined;
};

export function formatNotificationScores(
  scores: ReadonlyArray<NotificationScore | null | undefined>,
): string {
  return scores
    .filter((score): score is NotificationScore => score !== null && score !== undefined)
    .map(score => String(score))
    .join(', ');
}

export function collectGameEndScoresFromEngine(
  engine: GameEndScoreEngine,
  includeScores: boolean,
): NotificationScore[] | undefined {
  if (!includeScores) {
    return undefined;
  }
  const scores: NotificationScore[] = [];
  for (let p = 1; p <= engine.numplayers; p += 1) {
    const score = engine.getPlayerScore(p);
    if (score !== null && score !== undefined) {
      scores.push(score);
    }
  }
  return scores.length > 0 ? scores : undefined;
}

export type NotificationGame = {
  id: string;
  metaGame: string;
  variants?: string[];
  players: NotificationGamePlayer[];
  winner?: number[];
  scores?: NotificationScore[];
  playMode?: 'arena';
};

export function notificationPk(userId: string): string {
  return `${NOTIFICATION_PK_PREFIX}${userId}`;
}

export function notificationInitialExpiresAt(now = Date.now()): number {
  return Math.floor(now / 1000) + NOTIFICATION_INITIAL_TTL_DAYS * SEC_PER_DAY;
}

export function notificationSeenExpiresAt(now = Date.now()): number {
  return Math.floor(now / 1000) + NOTIFICATION_SEEN_TTL_DAYS * SEC_PER_DAY;
}

function uniqueSortKey(now = Date.now()): string {
  return `${now}#${Math.random().toString(36).slice(2, 10)}`;
}

export function parseNotificationCreatedAt(sk: string): number {
  const prefix = sk.split('#')[0];
  const createdAt = Number(prefix);
  if (!Number.isFinite(createdAt)) {
    return 0;
  }
  return createdAt;
}

function gameVariants(game: NotificationGame): string[] {
  return game.variants ?? [];
}

function opponentForPlayer(
  game: NotificationGame,
  playerId: string,
  humanPlayers: NotificationGamePlayer[],
): NotificationGamePlayer | undefined {
  const others = humanPlayers.filter(p => p.id !== playerId);
  return others[0];
}

function gameEndResult(
  game: NotificationGame,
  playerId: string,
): 'win' | 'lose' | 'draw' {
  const winners = game.winner ?? [];
  if (winners.length !== 1) {
    return 'draw';
  }
  const winnerIndex = winners[0] - 1;
  const winnerId = game.players[winnerIndex]?.id;
  if (winnerId === playerId) {
    return 'win';
  }
  return 'lose';
}

export type EventInvitationNotification = {
  eventId: string;
  eventName: string;
  organizerId: string;
  organizerName: string;
};

export function optionalNotificationNote(comment: string | undefined): string | undefined {
  const trimmed = comment?.trim();
  return trimmed || undefined;
}

export function buildNotificationItem(
  userId: string,
  body: NotificationBody,
  now = Date.now(),
): NotificationRecord {
  return {
    pk: notificationPk(userId),
    sk: uniqueSortKey(now),
    body,
    expiresAt: notificationInitialExpiresAt(now),
  };
}

export type CreateNotificationOptions = {
  userSettings?: InAppNotificationUserSettings;
  /** When true, skip in-app category preference checks (e.g. feedback-new admin allowlist). */
  bypassInAppPreference?: boolean;
};

export async function createNotification(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  body: NotificationBody,
  options?: CreateNotificationOptions,
): Promise<void> {
  if (await isBotIdOnTable(client, tableName, userId)) {
    return;
  }
  if (!options?.bypassInAppPreference) {
    const category = inAppCategoryForBody(body);
    if (!wantsInAppNotification(options?.userSettings, category)) {
      return;
    }
  }
  await putNotificationItem(client, tableName, userId, body);
  try {
    await wsBroadcast('notification', { userId });
  } catch (err) {
    console.error('WS notification broadcast failed', { userId, err });
  }
}

/** Write in-app notification item (no bot filter; for admin backfill scripts). */
export async function putNotificationItem(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  body: NotificationBody,
): Promise<void> {
  await client.send(new PutCommand({
    TableName: tableName,
    Item: buildNotificationItem(userId, body),
  }));
}

export async function loadNotificationsForDashboard(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  options: { refreshExpiry: boolean },
): Promise<ClientNotification[]> {
  const pk = notificationPk(userId);
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const seenThresholdSec = notificationSeenExpiresAt(nowMs);
  const longTtlThresholdSec = nowSec + NOTIFICATION_SEEN_TTL_DAYS * SEC_PER_DAY;

  const items: NotificationRecord[] = [];
  let lastKey: Record<string, unknown> | undefined;
  do {
    const result = await client.send(new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: 'pk = :pk',
      ExpressionAttributeValues: { ':pk': pk },
      ExclusiveStartKey: lastKey,
      ScanIndexForward: false,
    }));
    if (result.Items !== undefined) {
      items.push(...(result.Items as NotificationRecord[]));
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);

  const survivors: ClientNotification[] = [];
  const work: Promise<unknown>[] = [];

  for (const item of items) {
    if (item.expiresAt <= nowSec) {
      work.push(client.send(new DeleteCommand({
        TableName: tableName,
        Key: { pk: item.pk, sk: item.sk },
      })));
      continue;
    }

    let status = notificationStatusFromExpiresAt(item.expiresAt, nowSec);

    if (options.refreshExpiry && item.expiresAt > longTtlThresholdSec) {
      work.push(client.send(new UpdateCommand({
        TableName: tableName,
        Key: { pk: item.pk, sk: item.sk },
        UpdateExpression: 'SET expiresAt = :exp',
        ExpressionAttributeValues: { ':exp': seenThresholdSec },
      })));
      status = 'read';
    }

    survivors.push({
      sk: item.sk,
      createdAt: parseNotificationCreatedAt(item.sk),
      body: item.body,
      status,
    });
  }

  if (work.length > 0) {
    await Promise.all(work);
  }

  return survivors;
}

export type MarkNotificationsSeenOptions = {
  /** When omitted, every currently-new notification is marked read. */
  sks?: string[];
};

export async function markNotificationsSeen(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  options: MarkNotificationsSeenOptions = {},
): Promise<ClientNotification[]> {
  const pk = notificationPk(userId);
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const seenThresholdSec = notificationSeenExpiresAt(nowMs);
  const longTtlThresholdSec = nowSec + NOTIFICATION_SEEN_TTL_DAYS * SEC_PER_DAY;
  const skFilter = options.sks !== undefined ? new Set(options.sks) : undefined;

  const items: NotificationRecord[] = [];
  let lastKey: Record<string, unknown> | undefined;
  do {
    const result = await client.send(new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: 'pk = :pk',
      ExpressionAttributeValues: { ':pk': pk },
      ExclusiveStartKey: lastKey,
      ScanIndexForward: false,
    }));
    if (result.Items !== undefined) {
      items.push(...(result.Items as NotificationRecord[]));
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);

  const survivors: ClientNotification[] = [];
  const work: Promise<unknown>[] = [];

  for (const item of items) {
    if (item.expiresAt <= nowSec) {
      work.push(client.send(new DeleteCommand({
        TableName: tableName,
        Key: { pk: item.pk, sk: item.sk },
      })));
      continue;
    }

    const isNew = item.expiresAt > longTtlThresholdSec;
    const shouldMark = skFilter === undefined
      ? isNew
      : skFilter.has(item.sk) && isNew;

    if (shouldMark) {
      work.push(client.send(new UpdateCommand({
        TableName: tableName,
        Key: { pk: item.pk, sk: item.sk },
        UpdateExpression: 'SET expiresAt = :exp',
        ExpressionAttributeValues: { ':exp': seenThresholdSec },
      })));
    }

    survivors.push({
      sk: item.sk,
      createdAt: parseNotificationCreatedAt(item.sk),
      body: item.body,
      status: shouldMark || !isNew ? 'read' : 'new',
    });
  }

  if (work.length > 0) {
    await Promise.all(work);
  }

  return survivors;
}

export async function dismissNotification(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  sk: string,
): Promise<boolean> {
  const pk = notificationPk(userId);
  const existing = await client.send(new GetCommand({
    TableName: tableName,
    Key: { pk, sk },
  }));
  if (existing.Item === undefined) {
    return false;
  }

  await client.send(new DeleteCommand({
    TableName: tableName,
    Key: { pk, sk },
  }));
  return true;
}

export async function dismissAllNotifications(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
): Promise<void> {
  const pk = notificationPk(userId);
  const items: NotificationRecord[] = [];
  let lastKey: Record<string, unknown> | undefined;
  do {
    const result = await client.send(new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: 'pk = :pk',
      ExpressionAttributeValues: { ':pk': pk },
      ExclusiveStartKey: lastKey,
      ScanIndexForward: false,
    }));
    if (result.Items !== undefined) {
      items.push(...(result.Items as NotificationRecord[]));
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);

  if (items.length === 0) {
    return;
  }

  await Promise.all(items.map(item => client.send(new DeleteCommand({
    TableName: tableName,
    Key: { pk: item.pk, sk: item.sk },
  }))));
}

export async function enqueueGameStartNotifications(
  client: DynamoDBDocumentClient,
  tableName: string,
  game: NotificationGame,
  settingsByUserId?: InAppSettingsByUserId,
): Promise<void> {
  const humanIds = await filterHumanIds(game.players.map(p => p.id));
  const humanPlayers = game.players.filter(p => humanIds.includes(p.id));
  const variants = gameVariants(game);

  await Promise.all(humanPlayers.map(async (player) => {
    const opponent = opponentForPlayer(game, player.id, humanPlayers);
    if (opponent === undefined) {
      return;
    }
    await createNotification(client, tableName, player.id, {
      type: 'gameStart',
      gameId: game.id,
      metaGame: game.metaGame,
      variants,
      opponentId: opponent.id,
      opponentName: opponent.name,
      ...(game.playMode === 'arena' ? { playMode: 'arena' as const } : {}),
    }, {
      userSettings: userSettingsFromMap(settingsByUserId, player.id),
    });
  }));
}

export async function enqueueGameEndNotifications(
  client: DynamoDBDocumentClient,
  tableName: string,
  game: NotificationGame,
  settingsByUserId?: InAppSettingsByUserId,
): Promise<void> {
  const humanIds = await filterHumanIds(game.players.map(p => p.id));
  const humanPlayers = game.players.filter(p => humanIds.includes(p.id));
  const variants = gameVariants(game);

  await Promise.all(humanPlayers.map(async (player) => {
    const opponent = opponentForPlayer(game, player.id, humanPlayers);
    await createNotification(client, tableName, player.id, {
      type: 'gameEnd',
      gameId: game.id,
      metaGame: game.metaGame,
      variants,
      result: gameEndResult(game, player.id),
      ...(game.playMode === 'arena' ? { playMode: 'arena' as const } : {}),
      ...(opponent !== undefined
        ? { opponentId: opponent.id, opponentName: opponent.name }
        : {}),
      ...(game.scores !== undefined && game.scores.length > 0
        ? { scores: game.scores }
        : {}),
    }, {
      userSettings: userSettingsFromMap(settingsByUserId, player.id),
    });
  }));
}

/** In-app invite for moderated ORGEVENT records (not automated tournaments). */
export async function hasActiveEventInvitationNotification(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  eventId: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const pk = notificationPk(userId);
  let lastKey: Record<string, unknown> | undefined;
  do {
    const result = await client.send(new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: 'pk = :pk',
      ExpressionAttributeValues: { ':pk': pk },
      ExclusiveStartKey: lastKey,
    }));
    for (const item of result.Items ?? []) {
      const rec = item as NotificationRecord;
      if (rec.expiresAt <= nowSec) {
        continue;
      }
      if (rec.body.type === 'eventInvitation' && rec.body.eventId === eventId) {
        return true;
      }
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  return false;
}

/** Notify newly added invitees and existing invitees missing an active notification. */
export async function resolveEventInvitationNotifyIds(
  client: DynamoDBDocumentClient,
  tableName: string,
  inviteeIds: string[],
  newlyInvitedIds: string[],
  eventId: string,
): Promise<string[]> {
  const humanInvitees = await filterHumanIds(inviteeIds);
  const newlyInvited = new Set(await filterHumanIds(newlyInvitedIds));
  const toNotify = new Set<string>();

  for (const id of humanInvitees) {
    if (newlyInvited.has(id)) {
      toNotify.add(id);
      continue;
    }
    if (!(await hasActiveEventInvitationNotification(client, tableName, id, eventId))) {
      toNotify.add(id);
    }
  }

  return [...toNotify];
}

export async function enqueueEventInvitationNotifications(
  client: DynamoDBDocumentClient,
  tableName: string,
  inviteeIds: string[],
  invitation: EventInvitationNotification,
  settingsByUserId?: InAppSettingsByUserId,
): Promise<void> {
  const humanIds = await filterHumanIds(inviteeIds);
  await Promise.all(humanIds.map(inviteeId => createNotification(client, tableName, inviteeId, {
    type: 'eventInvitation',
    eventId: invitation.eventId,
    eventName: invitation.eventName,
    organizerId: invitation.organizerId,
    organizerName: invitation.organizerName,
  }, {
    userSettings: userSettingsFromMap(settingsByUserId, inviteeId),
  })));
}

async function hasActiveNotificationMatching(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  predicate: (body: NotificationBody) => boolean,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<{ active: boolean; expiresAtSec?: number }> {
  const pk = notificationPk(userId);
  let lastKey: Record<string, unknown> | undefined;
  do {
    const result = await client.send(new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: 'pk = :pk',
      ExpressionAttributeValues: { ':pk': pk },
      ExclusiveStartKey: lastKey,
    }));
    for (const item of result.Items ?? []) {
      const rec = item as NotificationRecord;
      if (rec.expiresAt <= nowSec) {
        continue;
      }
      if (predicate(rec.body)) {
        return { active: true, expiresAtSec: rec.expiresAt };
      }
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  return { active: false };
}

export async function hasActiveLadderInvitationNotification(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  ladderId: string,
  nowSec?: number,
): Promise<boolean> {
  const { active } = await hasActiveNotificationMatching(
    client,
    tableName,
    userId,
    body => body.type === 'ladderInvitation' && body.ladderId === ladderId,
    nowSec,
  );
  return active;
}

export async function activeLadderInvitationExpiry(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  ladderId: string,
  nowSec?: number,
): Promise<number | undefined> {
  const { active, expiresAtSec } = await hasActiveNotificationMatching(
    client,
    tableName,
    userId,
    body => body.type === 'ladderInvitation' && body.ladderId === ladderId,
    nowSec,
  );
  return active ? expiresAtSec : undefined;
}

export async function hasActiveTournamentInvitationForSeries(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  seriesKey: string,
  nowSec?: number,
): Promise<boolean> {
  const { active } = await hasActiveNotificationMatching(
    client,
    tableName,
    userId,
    body => body.type === 'tournamentInvitation' && body.seriesKey === seriesKey,
    nowSec,
  );
  return active;
}

export async function activeTournamentInvitationExpiryForSeries(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  seriesKey: string,
  nowSec?: number,
): Promise<number | undefined> {
  const { active, expiresAtSec } = await hasActiveNotificationMatching(
    client,
    tableName,
    userId,
    body => body.type === 'tournamentInvitation' && body.seriesKey === seriesKey,
    nowSec,
  );
  return active ? expiresAtSec : undefined;
}

export type CompletedGameChatPlayer = {
  id: string;
  name: string;
};

export async function hasActiveCompletedGameChatNotification(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  gameId: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const pk = notificationPk(userId);
  let lastKey: Record<string, unknown> | undefined;
  do {
    const result = await client.send(new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: 'pk = :pk',
      ExpressionAttributeValues: { ':pk': pk },
      ExclusiveStartKey: lastKey,
    }));
    for (const item of result.Items ?? []) {
      const rec = item as NotificationRecord;
      if (rec.expiresAt <= nowSec) {
        continue;
      }
      if (rec.body.type === 'completedGameChat' && rec.body.gameId === gameId) {
        return true;
      }
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  return false;
}

/** Notify opponents when someone comments on a completed game (post-game exploration). */
export async function enqueueCompletedGameChatNotifications(
  client: DynamoDBDocumentClient,
  tableName: string,
  gameId: string,
  metaGame: string,
  variants: string[] | undefined,
  players: CompletedGameChatPlayer[],
  commenterId: string,
  options?: { backfill?: boolean; settingsByUserId?: InAppSettingsByUserId },
): Promise<void> {
  const variantList = variants ?? [];
  const commenter = players.find(p => p.id === commenterId);
  const commenterName = commenter?.name ?? 'Someone';
  const work: Promise<void>[] = [];

  for (const player of players) {
    if (player.id === commenterId) {
      continue;
    }
    work.push((async () => {
      if (await isBotId(player.id)) {
        return;
      }
      if (await hasActiveCompletedGameChatNotification(client, tableName, player.id, gameId)) {
        return;
      }
      await createNotification(client, tableName, player.id, {
        type: 'completedGameChat',
        gameId,
        metaGame,
        variants: variantList,
        commenterId,
        commenterName,
        ...(options?.backfill ? { backfill: true } : {}),
      }, {
        userSettings: userSettingsFromMap(options?.settingsByUserId, player.id),
      });
    })());
  }

  await Promise.all(work);
}

export async function hasActiveTournamentChatNotification(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  tournamentId: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const pk = notificationPk(userId);
  let lastKey: Record<string, unknown> | undefined;
  do {
    const result = await client.send(new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: 'pk = :pk',
      ExpressionAttributeValues: { ':pk': pk },
      ExclusiveStartKey: lastKey,
    }));
    for (const item of result.Items ?? []) {
      const rec = item as NotificationRecord;
      if (rec.expiresAt <= nowSec) {
        continue;
      }
      if (rec.body.type === 'tournamentChat' && rec.body.tournamentId === tournamentId) {
        return true;
      }
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  return false;
}

/** Notify tournament participants when someone posts tournament chat. */
export async function enqueueTournamentChatNotifications(
  client: DynamoDBDocumentClient,
  tableName: string,
  tournamentId: string,
  metaGame: string,
  variants: string[] | undefined,
  players: CompletedGameChatPlayer[],
  commenterId: string,
  options?: { settingsByUserId?: InAppSettingsByUserId },
): Promise<void> {
  const variantList = variants ?? [];
  const commenter = players.find(p => p.id === commenterId);
  const commenterName = commenter?.name ?? 'Someone';
  const work: Promise<void>[] = [];

  for (const player of players) {
    if (player.id === commenterId) {
      continue;
    }
    work.push((async () => {
      if (await isBotId(player.id)) {
        return;
      }
      if (await hasActiveTournamentChatNotification(client, tableName, player.id, tournamentId)) {
        return;
      }
      await createNotification(client, tableName, player.id, {
        type: 'tournamentChat',
        tournamentId,
        metaGame,
        variants: variantList,
        commenterId,
        commenterName,
      }, {
        userSettings: userSettingsFromMap(options?.settingsByUserId, player.id),
      });
    })());
  }

  await Promise.all(work);
}

export async function hasActiveLadderChatNotification(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  ladderId: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const pk = notificationPk(userId);
  let lastKey: Record<string, unknown> | undefined;
  do {
    const result = await client.send(new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: 'pk = :pk',
      ExpressionAttributeValues: { ':pk': pk },
      ExclusiveStartKey: lastKey,
    }));
    for (const item of result.Items ?? []) {
      const rec = item as NotificationRecord;
      if (rec.expiresAt <= nowSec) {
        continue;
      }
      if (rec.body.type === 'ladderChat' && rec.body.ladderId === ladderId) {
        return true;
      }
    }
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  return false;
}

export async function enqueueLadderJoinNotification(
  client: DynamoDBDocumentClient,
  tableName: string,
  userid: string,
  params: {
    ladderId: string;
    metaGame: string;
    variants: string[];
    displayName: string;
  },
): Promise<void> {
  await createNotification(client, tableName, userid, {
    type: 'ladderJoin',
    ladderId: params.ladderId,
    metaGame: params.metaGame,
    variants: params.variants,
    displayName: params.displayName,
  });
}

export async function enqueueLadderLeaveNotification(
  client: DynamoDBDocumentClient,
  tableName: string,
  userid: string,
  params: {
    ladderId: string;
    metaGame: string;
    variants: string[];
    displayName: string;
  },
): Promise<void> {
  await createNotification(client, tableName, userid, {
    type: 'ladderLeave',
    ladderId: params.ladderId,
    metaGame: params.metaGame,
    variants: params.variants,
    displayName: params.displayName,
  });
}

export async function enqueueLadderActiveNotifications(
  client: DynamoDBDocumentClient,
  tableName: string,
  memberIds: string[],
  params: {
    ladderId: string;
    metaGame: string;
    variants: string[];
    displayName: string;
  },
): Promise<void> {
  const humanIds = await filterHumanIds(memberIds);
  const body = {
    type: 'ladderActive' as const,
    ladderId: params.ladderId,
    metaGame: params.metaGame,
    variants: params.variants,
    displayName: params.displayName,
  };
  await Promise.all(humanIds.map((userid) => createNotification(client, tableName, userid, body)));
}

export async function enqueueLadderRankChangeNotifications(
  client: DynamoDBDocumentClient,
  tableName: string,
  params: {
    ladderId: string;
    gameId: string;
    metaGame: string;
    variants?: string[];
    rankChanges: { userid: string; rankBefore: number; rankAfter: number }[];
    playerIds: [string, string];
  },
): Promise<void> {
  const variantList = params.variants ?? [];
  const opponentOf = (userid: string): string | undefined => {
    const [a, b] = params.playerIds;
    if (userid === a) {
      return b;
    }
    if (userid === b) {
      return a;
    }
    return undefined;
  };
  for (const change of params.rankChanges) {
    if (change.rankBefore === change.rankAfter) {
      continue;
    }
    await createNotification(client, tableName, change.userid, {
      type: 'ladderRankChange',
      ladderId: params.ladderId,
      gameId: params.gameId,
      metaGame: params.metaGame,
      variants: variantList,
      rankBefore: change.rankBefore,
      rankAfter: change.rankAfter,
      opponentId: opponentOf(change.userid),
    });
  }
}

export async function enqueueLadderBootNotifications(
  client: DynamoDBDocumentClient,
  tableName: string,
  params: {
    ladderId: string;
    gameId?: string;
    metaGame: string;
    variants?: string[];
    bootedUserids: string[];
    reason: string;
  },
): Promise<void> {
  const variantList = params.variants ?? [];
  for (const userid of params.bootedUserids) {
    await createNotification(client, tableName, userid, {
      type: 'ladderBoot',
      ladderId: params.ladderId,
      gameId: params.gameId,
      metaGame: params.metaGame,
      variants: variantList,
      reason: params.reason,
    });
  }
}

export async function enqueueLadderPointsChangeNotifications(
  client: DynamoDBDocumentClient,
  tableName: string,
  params: {
    ladderId: string;
    gameId: string;
    metaGame: string;
    variants?: string[];
    winnerId: string;
    loserId: string;
    winnerPointsBefore: number;
    winnerPointsAfter: number;
    loserPointsBefore: number;
    loserPointsAfter: number;
  },
): Promise<void> {
  const variantList = params.variants ?? [];
  const notifyPlayer = async (
    userId: string,
    opponentId: string,
    pointsBefore: number,
    pointsAfter: number,
  ) => {
    const delta = pointsAfter - pointsBefore;
    if (delta === 0) {
      return;
    }
    await createNotification(client, tableName, userId, {
      type: 'ladderPointsChange',
      ladderId: params.ladderId,
      gameId: params.gameId,
      metaGame: params.metaGame,
      variants: variantList,
      delta,
      pointsBefore,
      pointsAfter,
      opponentId,
    });
  };
  await notifyPlayer(
    params.winnerId,
    params.loserId,
    params.winnerPointsBefore,
    params.winnerPointsAfter,
  );
  await notifyPlayer(
    params.loserId,
    params.winnerId,
    params.loserPointsBefore,
    params.loserPointsAfter,
  );
}

export async function enqueueLadderChatNotifications(
  client: DynamoDBDocumentClient,
  tableName: string,
  ladderId: string,
  metaGame: string,
  variants: string[] | undefined,
  memberIds: string[],
  commenterId: string,
): Promise<void> {
  const { getParticipants } = await import('./participants.js');
  const parts = await getParticipants([commenterId]);
  const commenterName = parts[0]?.name ?? 'Someone';
  const variantList = variants ?? [];
  const work: Promise<void>[] = [];
  for (const playerId of memberIds) {
    if (playerId === commenterId) {
      continue;
    }
    work.push((async () => {
      if (await isBotId(playerId)) {
        return;
      }
      if (await hasActiveLadderChatNotification(client, tableName, playerId, ladderId)) {
        return;
      }
      await createNotification(client, tableName, playerId, {
        type: 'ladderChat',
        ladderId,
        metaGame,
        variants: variantList,
        commenterId,
        commenterName,
      });
    })());
  }
  await Promise.all(work);
}

/** One-time backfill: unread completed-game chat → in-app notification (generic message). */
export async function backfillCompletedGameChatNotification(
  client: DynamoDBDocumentClient,
  tableName: string,
  userId: string,
  gameId: string,
  metaGame: string,
  variants?: string[],
): Promise<'created' | 'skipped_dup'> {
  if (await hasActiveCompletedGameChatNotification(client, tableName, userId, gameId)) {
    return 'skipped_dup';
  }
  await putNotificationItem(client, tableName, userId, {
    type: 'completedGameChat',
    gameId,
    metaGame,
    variants: variants ?? [],
    commenterId: '',
    commenterName: '',
    backfill: true,
  });
  return 'created';
}
