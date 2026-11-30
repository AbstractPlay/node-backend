import {
  CreateScheduleCommand,
  DeleteScheduleCommand,
  ResourceNotFoundException,
  SchedulerClient,
  UpdateScheduleCommand,
} from '@aws-sdk/client-scheduler';
import type { ArenaLobbyAbandonPayload } from './lobbyAbandonPayload.js';
import {
  ARENA_FLAG_SCHEDULE_MIN_LEAD_MS,
  arenaSchedulerGroupName,
  ensureArenaSchedulerGroup,
  formatSchedulerAtExpression,
} from './flagSchedule.js';
import { ARENA_LOBBY_VACANT_MS } from './constants.js';

export function arenaLobbyAbandonScheduleName(tableId: string): string {
  return `arena-lobby-${tableId}`;
}

function resolveLobbyAbandonScheduleAtMs(
  vacantSinceMs: number,
  nowMs: number = Date.now(),
): number {
  const intended = vacantSinceMs + ARENA_LOBBY_VACANT_MS;
  if (intended > nowMs) {
    return intended;
  }
  return nowMs + ARENA_FLAG_SCHEDULE_MIN_LEAD_MS;
}

export type UpsertArenaLobbyAbandonScheduleInput = {
  stage: string;
  workerArn: string;
  schedulerRoleArn: string;
  payload: ArenaLobbyAbandonPayload;
  vacantSinceMs: number;
  scheduleNowMs?: number;
};

export async function upsertArenaLobbyAbandonSchedule(
  input: UpsertArenaLobbyAbandonScheduleInput,
  client: SchedulerClient = new SchedulerClient({}),
): Promise<void> {
  const groupName = arenaSchedulerGroupName(input.stage);
  await ensureArenaSchedulerGroup(input.stage, client);
  const scheduleName = arenaLobbyAbandonScheduleName(input.payload.tableId);
  const scheduleAtMs = resolveLobbyAbandonScheduleAtMs(
    input.vacantSinceMs,
    input.scheduleNowMs,
  );
  const params = {
    Name: scheduleName,
    GroupName: groupName,
    ScheduleExpression: formatSchedulerAtExpression(scheduleAtMs),
    ScheduleExpressionTimezone: 'UTC',
    FlexibleTimeWindow: { Mode: 'OFF' as const },
    ActionAfterCompletion: 'DELETE' as const,
    Target: {
      Arn: input.workerArn,
      RoleArn: input.schedulerRoleArn,
      Input: JSON.stringify(input.payload),
      RetryPolicy: {
        MaximumEventAgeInSeconds: 3600,
        MaximumRetryAttempts: 3,
      },
    },
  };
  try {
    await client.send(new UpdateScheduleCommand(params));
  } catch (err) {
    if (err instanceof ResourceNotFoundException) {
      await client.send(new CreateScheduleCommand(params));
      return;
    }
    throw err;
  }
}

export async function deleteArenaLobbyAbandonSchedule(
  stage: string,
  tableId: string,
  client: SchedulerClient = new SchedulerClient({}),
): Promise<void> {
  const groupName = arenaSchedulerGroupName(stage);
  const scheduleName = arenaLobbyAbandonScheduleName(tableId);
  try {
    await client.send(new DeleteScheduleCommand({
      Name: scheduleName,
      GroupName: groupName,
    }));
  } catch (err) {
    if (err instanceof ResourceNotFoundException) {
      return;
    }
    throw err;
  }
}