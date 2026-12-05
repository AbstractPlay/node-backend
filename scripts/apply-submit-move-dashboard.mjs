#!/usr/bin/env node
/**
 * Create or update the CloudWatch dashboard for correspondence submit_move metrics.
 * Not managed by Serverless deploy (CI user lacks cloudwatch:PutDashboard).
 *
 * Usage (prod ops dashboard only; do not deploy to dev):
 *   npm run apply-submit-move-dashboard -- --stage prod
 *   npm run apply-submit-move-dashboard -- --stage prod --dry-run
 */
import { fileURLToPath } from 'node:url';
import { CloudWatchClient, PutDashboardCommand } from '@aws-sdk/client-cloudwatch';

const STAGE_PROFILE = {
  dev: 'AbstractPlayDev',
  prod: 'AbstractPlayProd',
};

const REGION = process.env.AWS_REGION ?? 'us-east-1';

/**
 * @param {string} stage
 * @param {string} region
 */
export function buildSubmitMoveDashboardBody(stage, region) {
  return JSON.stringify({
    widgets: [
      {
        type: 'text',
        x: 0,
        y: 0,
        width: 24,
        height: 2,
        properties: {
          markdown: [
            `# submit_move (${stage})`,
            'Lambda handler time for correspondence moves.',
            `Logs Insights: \`submitMoveTiming\` on \`/aws/lambda/abstract-play-${stage}-authQuery\`.`,
          ].join('\n'),
        },
      },
      {
        type: 'metric',
        x: 0,
        y: 2,
        width: 12,
        height: 6,
        properties: {
          title: 'Processing time (ms)',
          region,
          period: 300,
          view: 'timeSeries',
          stat: 'p50',
          metrics: [
            ['AbstractPlay/Correspondence', 'SubmitMoveProcessingMs', 'stage', stage, 'ended', 'no', { stat: 'p50', label: 'p50 in-progress' }],
            ['...', { stat: 'p90', label: 'p90 in-progress' }],
            ['...', { stat: 'p99', label: 'p99 in-progress' }],
          ],
        },
      },
      {
        type: 'metric',
        x: 12,
        y: 2,
        width: 12,
        height: 6,
        properties: {
          title: 'Game-over moves (ms)',
          region,
          period: 300,
          view: 'timeSeries',
          stat: 'p50',
          metrics: [
            ['AbstractPlay/Correspondence', 'SubmitMoveProcessingMs', 'stage', stage, 'ended', 'yes', { stat: 'p50', label: 'p50 ended' }],
            ['...', { stat: 'p90', label: 'p90 ended' }],
            ['...', { stat: 'p99', label: 'p99 ended' }],
          ],
        },
      },
      {
        type: 'metric',
        x: 0,
        y: 8,
        width: 12,
        height: 6,
        properties: {
          title: 'Sample volume',
          region,
          period: 300,
          view: 'timeSeries',
          stat: 'SampleCount',
          metrics: [
            ['AbstractPlay/Correspondence', 'SubmitMoveProcessingMs', 'stage', stage, 'ended', 'no'],
            ['.', '.', '.', '.', '.', 'yes'],
          ],
        },
      },
    ],
  });
}

function usage() {
  console.error('Usage: npm run apply-submit-move-dashboard -- --stage dev|prod [--dry-run] [--profile <name>]');
  process.exit(1);
}

function parseArgs(argv) {
  const args = { stage: 'prod', dryRun: false, profile: undefined };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--stage' && argv[i + 1]) {
      args.stage = argv[++i];
    } else if (arg === '--dry-run') {
      args.dryRun = true;
    } else if (arg === '--profile' && argv[i + 1]) {
      args.profile = argv[++i];
    } else if (arg === '--help' || arg === '-h') {
      usage();
    } else {
      console.error(`Unknown argument: ${arg}`);
      usage();
    }
  }
  if (args.stage !== 'dev' && args.stage !== 'prod') {
    console.error(`Invalid --stage ${args.stage}`);
    usage();
  }
  if (!args.profile) {
    args.profile = STAGE_PROFILE[args.stage];
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  const dashboardName = `abstractplay-submit-move-${args.stage}`;
  const body = buildSubmitMoveDashboardBody(args.stage, REGION);

  if (args.dryRun) {
    console.log('apply-submit-move-dashboard dry-run', {
      dashboardName,
      profile: args.profile,
      region: REGION,
      bodyBytes: body.length,
    });
    return;
  }

  const client = new CloudWatchClient({
    region: REGION,
    ...(args.profile ? { profile: args.profile } : {}),
  });

  await client.send(new PutDashboardCommand({
    DashboardName: dashboardName,
    DashboardBody: body,
  }));

  console.log('apply-submit-move-dashboard ok', { dashboardName, profile: args.profile, region: REGION });
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}