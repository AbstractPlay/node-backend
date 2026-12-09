import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { isPlayerBlocked } from '../ladders/blocks.js';
import {
  createNotification,
  inAppCategoryForBody,
  wantsInAppNotification,
  type InAppNotificationUserSettings,
  type NotificationBody,
} from '../notifications.js';
import {
  checkInviteHarassmentLimits,
  recordInviteEnqueued,
  type InviteHarassmentDecline,
  type InviteHarassmentCheckInput,
} from './harassmentLimits.js';

export type DeliverInviteResult =
  | { outcome: 'delivered' }
  | { outcome: 'blocked' }
  | { outcome: 'skipped_pref' }
  | { outcome: 'declined'; decline: InviteHarassmentDecline };

export async function deliverCompetitionInvite(
  client: DynamoDBDocumentClient,
  tableName: string,
  inviteeId: string,
  body: NotificationBody,
  harassmentInput: InviteHarassmentCheckInput,
  userSettings?: InAppNotificationUserSettings,
): Promise<DeliverInviteResult> {
  const decline = await checkInviteHarassmentLimits(client, tableName, harassmentInput);
  if (decline !== undefined) {
    return { outcome: 'declined', decline };
  }

  if (await isPlayerBlocked(client, tableName, inviteeId, harassmentInput.inviterId)) {
    return { outcome: 'blocked' };
  }

  const category = inAppCategoryForBody(body);
  if (!wantsInAppNotification(userSettings, category)) {
    return { outcome: 'skipped_pref' };
  }

  await createNotification(client, tableName, inviteeId, body, { userSettings });
  await recordInviteEnqueued(client, tableName, harassmentInput);
  return { outcome: 'delivered' };
}

export type { InviteHarassmentDecline };