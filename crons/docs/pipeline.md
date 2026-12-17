# Records pipeline

The batch pipeline runs **daily** (UTC) against the latest completed DynamoDB export in `abstractplay-db-dump`. **`dumpdb`** starts the export at 00:00; **`dump-export-ready`** (S3 `ObjectCreated` on `manifest-summary.json`) writes **`AWSDynamoDB/latest-export.json`** when the export finishes; **`records`** refreshes the same pointer after ingest. Readers prefer that pointer when it matches the newest manifest in the bucket (listing wins if the pointer is older).

## Schedule overview

All times UTC. Prod only.

EventBridge cron expressions use `*` in the day-of-month field (daily). For example, `cron(0 0 * * ? *)` is **every day** at 00:00, not Sunday-only. Sunday-only would be `cron(0 0 ? * SUN *)`.

| Time | Function(s) | Depends on |
|------|-------------|------------|
| Daily 00:00 | `dumpdb` | — |
| (after export) | `dump-export-ready` | S3 manifest → `latest-export.json` |
| Daily 03:00 | `records` (core builders) | Latest dump; `dashboard-cruft-cleanup` @ 03:00 |
| Daily 03:30 | `abandoned-account-deletion` | Ops candidates artifact from core `records` |
| Daily 03:45 | `records-rec-analytics` | `recEvents` ingest artifact from core `records` |
| Daily 03:50 | `records` (timing: `ttm`, `moveTimes`) | Second dump pass; `mvtimes.json` for `summarize` |
| Daily 04:00 | `records-manifest` | Records batch outputs |
| Daily 06:00 | `summarize` | `ALL.json` + fresh `mvtimes.json` + `internal/ingest-status.json` |
| Daily 06:15 | `player-summary-fanout` | Enqueues `player/*-summary.json` writes via SQS |
| Daily 07:30 | `records-manifest` | Post-summarize + player-slice refresh |

Live crons (`starttournaments`, `standingchallenges`) run on separate daily schedules and query DynamoDB directly — see [Live crons](/crons/live-crons/).

## Flow diagram

```mermaid
flowchart TD
    dumpdb["dumpdb daily 00:00 UTC"] --> s3dump[(abstractplay-db-dump)]
    s3dump --> ready["dump-export-ready on manifest-summary.json"]
    ready --> core["records core 03:00"]
    core --> timing["records timing 03:50"]
    recanalytics["records-rec-analytics 03:45"] --> ops[(ops S3 ingest artifact)]
    core --> ops
    recanalytics --> s3ops[(private ops S3)]
    timing --> manifest1["records-manifest 04:00"]
    timing --> summarize["summarize 06:00 preflight"]
    summarize --> fanout["player-summary-fanout 06:15"]
    fanout --> sqs[(SQS)]
    sqs --> workers["player-summary-worker"]
    workers --> s3rec
    fanout --> s3rec
    fanout --> manifest2["records-manifest 07:30"]
    core --> s3rec[(records.abstractplay.com)]
    timing --> s3rec
    summarize --> s3rec
    manifest1 --> s3rec
    manifest2 --> s3rec
```

## Step 1: Database export (`dumpdb`)

Triggers a DynamoDB **point-in-time export** of the prod table (`abstract-play-prod`) to S3 bucket `abstractplay-db-dump` in ION format. AWS writes export files under `AWSDynamoDB/{uid}/data/*.ion.gz` plus a `manifest-summary.json`.

The export completes asynchronously (~minutes). **`dump-export-ready`** runs on **`manifest-summary.json`** creation and writes **`latest-export.json`** with that uid and data file keys. **`dumpdb`** prunes exports older than seven days on its schedule (before the new manifest exists). Downstream jobs read the pointer (or a newer manifest from listing if the pointer lags).

## Step 2: Record generation (`records` — two scheduled passes)

Unified handler ([`records.ts`](../src/functions/records.ts), [`ingestPlan.ts`](../src/ingest/ingestPlan.ts)) with explicit EventBridge **`builders`** payloads so each pass stays under the **900s** Lambda limit.

### Core pass (03:00 UTC)

Builders: `records`, `ladder`, `cooccur`, `tournament`, `recEvents`, `layoutEvents`, `thumbnails`, `opsCandidates`. One ION stream writes:

- `ALL.json`, `meta/*`, `player/*`, `event/*`
- `recommendations/cooccur.json`, tournament shards, `ladder-stats.json`
- `internal/thumbnail-candidates/*`, ops ingest artifacts (rec events, layout events, ops candidates)
- Updates **`internal/ingest-status.json`** with `coreCompletedAt` on `ALL DONE`

### Timing pass (03:50 UTC)

Builders: `ttm`, `moveTimes`. Second ION stream writes `ttm/*` and **`mvtimes.json`**, then sets **`timingCompletedAt`** on ingest-status.

Optional invoke payload (recovery): `{ "builders": ["moveTimes"], "exportUid": "..." }`. Manual **`{}`** (all builders) may exceed 900s — use two-step or `--only` via [manual full pipeline run](/crons/pipeline/#manual-full-pipeline-run-records-pipeline).

`records-cooccur`, `tournament-data`, `records-ttm`, and `records-move-times` remain deployable for **manual** `aws lambda invoke` recovery (no EventBridge schedule).

### `records-rec-analytics`

Reads `RECOMMENDS#` rows from the **core** pass ingest artifact on ops S3. See [Recommendation analytics](/crons/recommendations-analytics/).

## Step 3: Manifest and CDN (`records-manifest`)

Lists all objects in the records bucket, writes `_manifest.json` (v2 schema with `summaryFiles`). Runs at **04:00** and **07:30 UTC**.

## Step 4: Summarize (daily 06:00)

**Preflight:** unless `SUMMARIZE_SKIP_INGEST_CHECK=true` (dev default), fails fast when ingest-status lacks **`timingCompletedAt`**, when **`mvtimes.json`** is older than timing completion, or when **`ALL.json`** predates the dump **`exportAsOf`** — **no** `_summary-*.json` writes (ops alarm via `abstractplay-crons-summarize-errors-*`).

Then reads `ALL.json`, `mvtimes.json`, computes site-wide analytics. See [Summarize](/crons/summarize/).

## Step 5: Player summary fan-out (daily 06:15)

Same as before — see prior docs in [Summarize](/crons/summarize/) fan-out section.

## Manual full pipeline (`run-records-pipeline`)

From `crons/`:

```bash
npm run run-records-pipeline -- --stage prod
npm run run-records-pipeline -- --stage prod --log
npm run run-records-pipeline -- --from summarize
npm run run-records-pipeline -- --only ttm,moveTimes
npm run run-records-pipeline -- --list-steps
```

Default order: **`records` (core) → `records` (timing) → `records-rec-analytics` → … → `summarize` → fan-out → late manifest.

| Failure / goal | Command |
|----------------|---------|
| Core `records` failed | `npm run run-records-pipeline -- --stage prod --from records --log` (runs core + timing + rest) |
| `ALL.json` OK, `mvtimes.json` stale | `npm run run-records-pipeline -- --stage prod --only ttm,moveTimes` then `--from summarize` |
| `summarize` preflight error (stale ingest) | Fix timing pass, then `--from summarize` |
| Reprocess a pinned export | `--export-uid <uid>` on pipeline or invoke |
| Skip SQS wait after fan-out | `--skip-wait` |

**Do not** use `serverless invoke` for long jobs — use the pipeline CLI (`aws lambda invoke` with 900s read timeout).

Scheduled **`records`** uses **`maximumRetryAttempts: 0`** on EventBridge so a timeout does not chain three 15-minute retries.

## Failure and timing

- `dump-export-ready` should update `latest-export.json` before 03:00 (typically ~00:03 UTC).
- If **timing** pass fails, **`summarize` skips** (preflight) — site keeps **previous** `_summary-*` until recovery.
- CloudWatch: `abstractplay-crons-records-errors-*`, `abstractplay-crons-records-duration-*` (p100 ≥ 899s), `abstractplay-crons-summarize-errors-*`.

## Related

- [Functions reference](/crons/functions/)
- [S3 outputs](/crons/s3-outputs/)
- [Summarize](/crons/summarize/)