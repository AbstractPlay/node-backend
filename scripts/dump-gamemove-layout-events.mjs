#!/usr/bin/env node
/* eslint-env node */
/**
 * Dump Game Move layout usage events as JSONL.
 *
 * Reads the nightly ingest artifact written by the `records` cron during the
 * DynamoDB ION export pass (no live DynamoDB Scan). Key:
 *   s3://private-ops-.../gamemove-layout/ingest/latest.json
 *
 * Usage:
 *   node scripts/dump-gamemove-layout-events.mjs [--stage dev|prod]
 *     [--from YYYY-MM-DD] [--to YYYY-MM-DD]
 *     [--event session_start|layout_switch]
 *     [--out path.jsonl] [--format jsonl|json]
 *     [--from-file path.json]   local copy of ingest artifact (offline)
 *
 * Requires AWS profile AbstractPlayDev or AbstractPlayProd for S3 read.
 */
import { createWriteStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';

const OPS_BUCKET = 'private-ops-153672715141-us-east-1-an';
/** Keep in sync with crons/src/ingest/layoutEventsIngest.ts */
const LAYOUT_EVENTS_INGEST_KEY = 'gamemove-layout/ingest/latest.json';

const STAGES = {
  dev: { profile: 'AbstractPlayDev' },
  prod: { profile: 'AbstractPlayProd' },
};

const EVENT_TYPES = new Set(['session_start', 'layout_switch']);

function usage() {
  console.error(`Usage: node scripts/dump-gamemove-layout-events.mjs [options]

Options:
  --stage dev|prod              AWS profile for S3 (default: dev)
  --from-file <path>            Read ingest JSON locally instead of S3
  --from YYYY-MM-DD             Inclusive UTC start date (server ts)
  --to YYYY-MM-DD               Inclusive UTC end date (server ts)
  --event session_start|layout_switch   Filter by event type
  --out <path>                  Write output to file (default: stdout)
  --format jsonl|json           Output format (default: jsonl)
  --help, -h                    Show this help
`);
  process.exit(1);
}

function parseDateKey(value, label) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    console.error(`Invalid ${label} date: ${value}`);
    usage();
  }
  const [year, month, day] = value.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

function parseArgs(argv) {
  let stage = 'dev';
  let fromMs;
  let toMs;
  let eventFilter;
  let outPath;
  let format = 'jsonl';
  let fromFile;

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      usage();
    } else if (arg === '--stage' && argv[i + 1]) {
      stage = argv[++i];
    } else if (arg === '--from-file' && argv[i + 1]) {
      fromFile = argv[++i];
    } else if (arg === '--from' && argv[i + 1]) {
      fromMs = parseDateKey(argv[++i], '--from');
    } else if (arg === '--to' && argv[i + 1]) {
      const dayStart = parseDateKey(argv[++i], '--to');
      toMs = dayStart + 86_400_000 - 1;
    } else if (arg === '--event' && argv[i + 1]) {
      eventFilter = argv[++i];
    } else if (arg === '--out' && argv[i + 1]) {
      outPath = argv[++i];
    } else if (arg === '--format' && argv[i + 1]) {
      format = argv[++i];
    } else {
      console.error(`Unknown argument: ${arg}`);
      usage();
    }
  }

  if (!STAGES[stage]) {
    console.error(`Invalid --stage: ${stage}`);
    usage();
  }
  if (eventFilter && !EVENT_TYPES.has(eventFilter)) {
    console.error(`Invalid --event: ${eventFilter}`);
    usage();
  }
  if (format !== 'jsonl' && format !== 'json') {
    console.error(`Invalid --format: ${format}`);
    usage();
  }
  if (fromMs !== undefined && toMs !== undefined && fromMs > toMs) {
    console.error('--from must be on or before --to');
    usage();
  }

  return { stage, fromMs, toMs, eventFilter, outPath, format, fromFile };
}

function exportRecord(item) {
  return {
    ts: item.ts,
    event: item.event,
    layout: item.layout,
    resolvedFrom: item.resolvedFrom,
    storedLayout: item.storedLayout,
    viewportWidth: item.viewportWidth,
    metaGame: item.metaGame,
    sessionId: item.sessionId,
    isLoggedIn: item.isLoggedIn,
    userHash: item.userHash,
    from: item.from,
    to: item.to,
  };
}

function eventTimestamp(item) {
  if (typeof item.ts === 'number' && Number.isFinite(item.ts)) {
    return item.ts;
  }
  if (typeof item.sk === 'string') {
    const parsed = Number(item.sk.split('#')[0]);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return NaN;
}

function matchesFilters(item, { fromMs, toMs, eventFilter }) {
  const ts = eventTimestamp(item);
  if (!Number.isFinite(ts)) {
    return false;
  }
  if (fromMs !== undefined && ts < fromMs) {
    return false;
  }
  if (toMs !== undefined && ts > toMs) {
    return false;
  }
  if (eventFilter && item.event !== eventFilter) {
    return false;
  }
  return true;
}

async function loadIngestArtifact({ stage, fromFile }) {
  let parsed;
  if (fromFile !== undefined) {
    parsed = JSON.parse(await readFile(fromFile, 'utf8'));
  } else {
    const { profile } = STAGES[stage];
    const s3 = new S3Client({ region: 'us-east-1', profile });
    const response = await s3.send(new GetObjectCommand({
      Bucket: OPS_BUCKET,
      Key: LAYOUT_EVENTS_INGEST_KEY,
    }));
    const body = await response.Body?.transformToString();
    if (body === undefined || body.length === 0) {
      throw new Error(`Empty ingest object s3://${OPS_BUCKET}/${LAYOUT_EVENTS_INGEST_KEY}`);
    }
    parsed = JSON.parse(body);
  }
  if (!Array.isArray(parsed.events)) {
    throw new Error('Ingest artifact missing events array — run `records` cron after deploy');
  }
  return parsed;
}

async function writeOutput(records, { outPath, format }) {
  const lines = records.map(record => JSON.stringify(record));
  const payload = format === 'json'
    ? `${JSON.stringify(records, null, 2)}\n`
    : `${lines.join('\n')}${lines.length ? '\n' : ''}`;

  if (outPath) {
    await new Promise((resolve, reject) => {
      const stream = createWriteStream(outPath, { encoding: 'utf8' });
      stream.on('error', reject);
      stream.on('finish', resolve);
      stream.end(payload);
    });
    return;
  }

  process.stdout.write(payload);
}

async function main() {
  const { stage, fromMs, toMs, eventFilter, outPath, format, fromFile } = parseArgs(process.argv);
  const { profile } = STAGES[stage];

  console.error(`Stage: ${stage}`);
  console.error(`Profile: ${profile}`);
  console.error(`Source: ${fromFile ?? `s3://${OPS_BUCKET}/${LAYOUT_EVENTS_INGEST_KEY}`}`);
  if (fromMs !== undefined) {
    console.error(`From (UTC): ${new Date(fromMs).toISOString()}`);
  }
  if (toMs !== undefined) {
    console.error(`To (UTC): ${new Date(toMs).toISOString()}`);
  }
  if (eventFilter) {
    console.error(`Event filter: ${eventFilter}`);
  }

  const artifact = await loadIngestArtifact({ stage, fromFile });
  console.error(
    `Ingest export ${artifact.exportUid ?? '?'} as of ${artifact.exportAsOf ?? '?'} `
      + `(${artifact.eventCount ?? artifact.events.length} events in artifact)`,
  );

  const records = artifact.events
    .filter(item => matchesFilters(item, { fromMs, toMs, eventFilter }))
    .map(exportRecord)
    .sort((a, b) => a.ts - b.ts);

  await writeOutput(records, { outPath, format });
  console.error(`Wrote ${records.length} layout event(s).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});