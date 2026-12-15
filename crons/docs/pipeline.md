# Records pipeline

The batch pipeline runs **daily** (UTC) against the latest completed DynamoDB export in `abstractplay-db-dump`. **`dumpdb`** starts the export at 00:00; **`dump-export-ready`** (S3 `ObjectCreated` on `manifest-summary.json`) writes **`AWSDynamoDB/latest-export.json`** when the export finishes; **`records`** refreshes the same pointer after ingest. Readers prefer that pointer when it matches the newest manifest in the bucket (listing wins if the pointer is older).

## Schedule overview

All times UTC. Prod only.

EventBridge cron expressions use `*` in the day-of-month field (daily). For example, `cron(0 0 * * ? *)` is **every day** at 00:00, not Sunday-only. Sunday-only would be `cron(0 0 ? * SUN *)`.

| Time | Function(s) | Depends on |
|------|-------------|------------|
| Daily 00:00 | `dumpdb` | — |
| (after export) | `dump-export-ready` | S3 manifest → `latest-export.json` |
| Daily 03:00 / 03:00:30 / 03:45 | `records` @ 03:00; `dashboard-cruft-cleanup` @ 03:00; `abandoned-account-deletion` @ 03:30; `records-rec-analytics` @ 03:45 | `records` reads the dump once (game records, thumbnails candidates, ops cleanup candidates, `cooccur.json`, `ttm/*`, `mvtimes.json`, tournament summaries, `ladder-stats.json`, ops ingest artifacts). Cruft/delete crons confirm on live DDB from ops artifact (no dump rescan when artifact exists). `records-rec-analytics` aggregates rec impressions from ingest artifact (no DDB scan). |
| Daily 04:00 | `records-manifest` | Records batch outputs |
| Daily 06:00 | `summarize` | `ALL.json` in records bucket |
| Daily 06:15 | `player-summary-fanout` | Enqueues `player/*-summary.json` writes via SQS |
| Daily 07:30 | `records-manifest` | Post-summarize + player-slice refresh |

Live crons (`starttournaments`, `standingchallenges`) run on separate daily schedules and query DynamoDB directly — see [Live crons](/crons/live-crons/).

## Flow diagram

```mermaid
flowchart TD
    dumpdb["dumpdb daily 00:00 UTC"] --> s3dump[(abstractplay-db-dump)]
    s3dump --> ready["dump-export-ready on manifest-summary.json"]
    ready --> batch["records unified dump ingest daily 03:00"]
    recanalytics["records-rec-analytics daily 03:45"] --> ops[(ops S3 ingest artifact)]
    batch --> ops
    recanalytics --> s3ops[(private ops S3)]
    batch --> manifest1["records-manifest daily 04:00"]
    batch --> summarize["summarize daily 06:00"]
    summarize --> fanout["player-summary-fanout daily 06:15"]
    fanout --> sqs[(SQS)]
    sqs --> workers["player-summary-worker"]
    workers --> s3rec
    fanout --> s3rec
    fanout --> manifest2["records-manifest daily 07:30"]
    live1["starttournaments 10:00 and 22:00 UTC"] --> ddb[(DynamoDB live)]
    live2["standingchallenges 00:00 and 12:00 UTC"] --> ddb
    batch --> s3rec[(records.abstractplay.com)]
    summarize --> s3rec
    manifest1 --> s3rec
    manifest2 --> s3rec
```

## Step 1: Database export (`dumpdb`)

Triggers a DynamoDB **point-in-time export** of the prod table (`abstract-play-prod`) to S3 bucket `abstractplay-db-dump` in ION format. AWS writes export files under `AWSDynamoDB/{uid}/data/*.ion.gz` plus a `manifest-summary.json`.

The export completes asynchronously (~minutes). **`dump-export-ready`** runs on **`manifest-summary.json`** creation and writes **`latest-export.json`** with that uid and data file keys. **`dumpdb`** prunes exports older than seven days on its schedule (before the new manifest exists). Downstream 03:00 jobs read the pointer (or a newer manifest from listing if the pointer lags).

## Step 2: Record generation (daily 03:00)

### `records` (single dump pass)

One scheduled Lambda streams the ION export once ([`dumpExport.ts`](../src/utils/dumpExport.ts), [`src/ingest/`](../src/ingest/)) and runs multiple builders in that pass.

Reads GAME, TOURNAMENT, ORGEVENT, ORGEVENTGAME, BOT, ladder rows (`LADDER*` …), **USER** (stars for co-occurrence), and tournament player rows (`TOURNAMENTPLAYER`). For each completed game (`pk=GAME`, `sk` contains `#1#`), builds an [`APGameRecord`](/recranks/) via `genRecord()`.

Writes to `records.abstractplay.com`:

- `ALL.json` — all game records
- `meta/{metaGame}.json` — per-game-type lists
- `player/{playerId}.json` — per-player lists
- `event/{eventId}.json` — tournament/event groupings
- `recommendations/cooccur.json` — PMI matrix (formerly `records-cooccur`)
- `tournament-summary.json` and `player/tournaments/{playerId}.json` (formerly `tournament-data`)
- `ladder-stats.json` — ladder analytics (see [`summarizeLadder.ts`](../src/functions/summarizeLadder.ts)); consumed by `summarize` at 06:00
- `ttm/{playerId}.json` — per-player inter-move durations (milliseconds)
- `mvtimes.json` — move-activity windows, seasonality, `weeklyActiveMovers`
- `internal/thumbnail-candidates/manifest.json` and per-meta shards — reservoir-sampled `GAME` rows for the 06:00 `thumbnails` cron
- Ops bucket `internal/ops-candidates/latest.json` — `dashboardCruftUserIds` + abandoned-account deletion candidates for 03:00 / 03:30 jobs

Optional invoke payload (partial recovery): `{ "builders": ["moveTimes"], "exportUid": "..." }` — see [`ingestPlan.ts`](../src/ingest/ingestPlan.ts). Daily cron uses `{}` (all builders).

`records-cooccur`, `tournament-data`, `records-ttm`, and `records-move-times` remain deployable for **manual** `aws lambda invoke` recovery (no EventBridge schedule).

### `records-rec-analytics`

Reads `RECOMMENDS#` rows from the **`records`** dump ingest artifact on ops S3 (not a live DynamoDB scan). Computes anonymized funnel/CTR rollups and writes to the private ops bucket. See [Recommendation analytics](/crons/recommendations-analytics/).

## Step 3: Manifest and CDN (`records-manifest`)

Lists all objects in the records bucket, writes `_manifest.json` (v2 schema with `summaryFiles`). Does **not** invalidate CloudFront; see [S3 outputs — caching](/crons/s3-outputs/#cloudfront-and-caching). Runs at **04:00** and **07:30 UTC** so the late pass includes `_summary.json`, tier files, and `player/*-summary.json` from the summarize / fan-out pipeline.

## Step 4: Summarize (daily 06:00)

Reads `ALL.json`, computes site-wide analytics, writes `_summary.json` and tier files. See [Summarize](/crons/summarize/).

## Step 5: Player summary fan-out (daily 06:15)

`player-summary-fanout` loads `_summary-site.json`, `_summary-players.json`, and `_summary-ratings.json` in parallel (not the full monolith). It compares per-player content hashes against the previous `_summary-player-manifest.json` (v2) and enqueues SQS messages only for slices whose substantive content changed. When tier input is unchanged from the prior run, it skips all enqueues.

`player-summary-worker` Lambdas (SQS-triggered, concurrency 25) write `player/{userId}-summary.json`. The handler returns structured metrics (`candidateCount`, `enqueuedCount`, `skippedCount`, `inputUnchanged`, `tierBytesLoaded`, `manifestBytes`) and logs a one-line summary.

## Manual full pipeline (`run-records-pipeline`)

From `crons/` (implementation: `bin/run-records-pipeline.mjs`):

```bash
npm run run-records-pipeline -- --stage prod
npm run run-records-pipeline -- --stage prod --log   # live CloudWatch tail per step
npm run run-records-pipeline -- --from summarize     # resume mid-pipeline
npm run run-records-pipeline -- --only moveTimes     # records with partial builders
npm run run-records-pipeline -- --from records-ttm   # legacy alias → records { builders: ["ttm"] }
npm run run-records-pipeline -- --list-steps
npm run run-records-pipeline -- --dry-run --stage prod
```

Default run order matches prod schedules (minus `dumpdb`): 03:00 batch (`records` then `records-rec-analytics`), early `records-manifest`, `summarize`, `player-summary-fanout`, `rating-change-notifications`, wait for player-summary SQS workers, late `records-manifest`.

| Failure / goal | Command |
|----------------|---------|
| `records` failed mid-run | `npm run run-records-pipeline -- --stage prod --from records --log` |
| `ALL.json` OK, `mvtimes.json` stale | `npm run run-records-pipeline -- --stage prod --only moveTimes` |
| TTM shards only | `--from records-ttm` or `--only ttm` |
| Co-occurrence only | `--only cooccur` or invoke `records-cooccur` |
| Reprocess a pinned export | add `--export-uid <uid>` on `records` invoke |
| Summarize only | `--from summarize` |
| Skip SQS wait after fan-out | `--skip-wait` |

**Do not** use `serverless invoke` for long jobs such as `records` or `summarize`: the default ~2 minute SDK read timeout **retries** and stacks duplicate Lambda executions while the first run is still going. The pipeline uses **`aws lambda invoke` with a 900s CLI read timeout** and stage profiles (`AbstractPlayProd` / `AbstractPlayDev`).

Batch Lambdas use **`reservedConcurrency: 1`** in `serverless.yml` so only one execution of each function runs at a time (manual vs EventBridge vs retries). **`s3-to-sqs`** and **`sqs-to-render`** use separate caps (`s3ToSqsReservedConcurrency` **50**, `sqsToRenderReservedConcurrency` **40**) so thumbnail S3 uploads cannot fan out hundreds of parallel Lambdas. Deploy crons after changing those settings.

## Failure and timing

- `dumpdb` starts at 00:00; `dump-export-ready` should update `latest-export.json` before the 03:00 batch (typically within a few minutes). If the pointer lags, `records` still resolves the newer manifest from bucket listing
- If `records` fails, `ALL.json` is stale and `summarize` reflects old data
- `records-manifest` writes `_manifest.json` with current S3 listing — clients see whatever is at the origin after cache revalidation (no blanket invalidation)

## Related

- [Functions reference](/crons/functions/)
- [S3 outputs](/crons/s3-outputs/)
- [Recommendation co-occurrence](/crons/recommendations-cooccur/)
- [Recommendation analytics](/crons/recommendations-analytics/)
- [Summarize](/crons/summarize/)
