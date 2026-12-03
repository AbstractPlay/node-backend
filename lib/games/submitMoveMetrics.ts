import { CloudWatchClient, PutMetricDataCommand } from '@aws-sdk/client-cloudwatch';

const NAMESPACE = 'AbstractPlay/Correspondence';
const client = new CloudWatchClient({});

function stageDimension(): string {
  const table = process.env.ABSTRACT_PLAY_TABLE ?? '';
  if (table.endsWith('-prod')) {
    return 'prod';
  }
  if (table.endsWith('-dev')) {
    return 'dev';
  }
  return process.env.WEBSOCKET_STAGE ?? 'unknown';
}

/** Structured JSON line for CloudWatch Logs Insights (`submitMoveTiming`). */
export function logSubmitMoveTiming(fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ submitMoveTiming: fields }));
}

/** Best-effort CloudWatch metrics for correspondence `submit_move` timing. */
export async function publishSubmitMoveMetrics(fields: {
  processingMs?: number;
  gameEnded?: boolean;
}): Promise<void> {
  if (fields.processingMs === undefined) {
    return;
  }

  const stage = stageDimension();
  const dimensions = [
    { Name: 'stage', Value: stage },
    { Name: 'ended', Value: fields.gameEnded === true ? 'yes' : 'no' },
  ];

  try {
    await client.send(new PutMetricDataCommand({
      Namespace: NAMESPACE,
      MetricData: [{
        MetricName: 'SubmitMoveProcessingMs',
        Value: fields.processingMs,
        Unit: 'Milliseconds',
        Dimensions: dimensions,
      }],
    }));
  } catch (err) {
    console.error('Failed to publish submit_move metrics:', err);
  }
}