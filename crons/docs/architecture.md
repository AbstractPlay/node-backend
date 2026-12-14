# Architecture

## Overview

The **crons** workspace in [node-backend](https://github.com/AbstractPlay/node-backend) is a Serverless Framework service (`abstract-play-backend-crons`) deployed to AWS `us-east-1`. Functions are Node.js 24 Lambdas; EventBridge cron rules run on **prod** only (`scheduleEnabled.dev: false`).

There is no API Gateway — these are batch and maintenance jobs only.

## Lambda functions

Defined in [`serverless.yml`](../serverless.yml). Schedules are **daily** unless noted (EventBridge `cron(0 H * * ? *)` = every day at hour H UTC).

| Function | Schedule (UTC, prod) | Role |
|----------|----------------------|------|
| `dumpdb` | Daily 00:00 | Export prod DynamoDB to S3 |
| `records` | Daily 03:00 | Build game records from dump |
| `records-ttm` | Manual only | Per-player time-to-move arrays (merged into `records` @ 03:00) |
| `records-move-times` | Manual only | Move activity histograms (merged into `records` @ 03:00) |
| `records-cooccur` | Manual only | PMI co-occurrence (merged into `records` @ 03:00) |
| `records-rec-analytics` | Daily 03:45 | Recommendation impression funnel analytics (ops S3; reads ingest artifact from `records`) |
| `tournament-data` | Manual only | Tournament summaries (merged into `records` @ 03:00) |
| `records-manifest` | Daily 04:00 and 07:30 | S3 listing + `_manifest.json` v2 |
| `summarize` | Daily 06:00 | Site analytics from `ALL.json` |
| `player-summary-fanout` | Daily 06:15 | SQS fan-out for `player/*-summary.json` |
| `player-summary-worker` | SQS-triggered | Writes one player summary slice per message |
| `starttournaments` | Daily 10:00 and 22:00 | Start/cancel tournaments, create games |
| `standingchallenges` | Daily 00:00 and 12:00 | Process preset standing challenges |
| `yourturn` | Daily 14:00 and 22:00 | Batch "your turn" emails |
| `feedback-archive` | Daily 04:00 | Archive terminal feedback to S3 + HISTORY rows |
| `feedback-attachment-cleanup` | Daily 04:30 | Purge feedback attachment objects from S3 |

See [Records pipeline](/crons/pipeline/) and [Functions reference](/crons/functions/) for details.

## Gameslib Lambda layer

Functions that call `@abstractplay/gameslib` attach the `abstractplayGameslib` layer, built by [`scripts/build-layers.mjs`](../../scripts/build-layers.mjs) before packaging:

- Bundles `@abstractplay/gameslib` and `@abstractplay/recranks` into `.serverless/layers/abstractplay-gameslib`
- Strips `@abstractplay/renderer` (transitive dep, not needed at runtime)
- Prunes docs and tests from the layer to stay under Lambda size limits; retains gameslib `locales/en/` for variant name resolution during record generation

esbuild marks `@abstractplay/gameslib` and `@abstractplay/recranks` as **external** so they resolve from the layer at runtime, not from the function bundle.

## Data flow

```mermaid
flowchart LR
    ddb[(DynamoDB abstract-play-prod)] --> dumpdb
    dumpdb --> s3dump[(S3 abstractplay-db-dump)]
    s3dump --> records
    s3dump --> cooccur[records-cooccur]
    records --> s3rec[(S3 records.abstractplay.com)]
    cooccur --> s3rec
    s3rec --> summarize
    summarize --> s3rec
    ddb --> live[Live crons]
    records --> recIngest[rec ingest artifact]
    recIngest --> recanalytics[records-rec-analytics]
    recanalytics --> s3ops[(private ops S3)]
    live --> ddb
    s3rec --> cf[CloudFront CDN]
```

## IAM permissions

The service role grants:

- **DynamoDB** — query/scan/get/put/update/delete, batch write, point-in-time export
- **S3** — list/get on `abstractplay-db-dump`; put on `records.abstractplay.com` and dump bucket; get/put on private ops bucket (`recommendations/analytics/*`)
- **SES** — send email (tournament notifications)
- **CloudFront** — gzip + cache headers on records CDN (see [S3 outputs](/crons/s3-outputs/#cloudfront-and-caching)); no blanket invalidation

## Environment

| Variable | Source | Purpose |
|----------|--------|---------|
| `ABSTRACT_PLAY_TABLE` | `serverless.yml` | `abstract-play-{stage}` — used by `summarize` (geo stats) and live crons (not `records-rec-analytics`) |

## Dependencies

| Package | Used by | Purpose |
|---------|---------|---------|
| `@abstractplay/gameslib` | records, records-ttm, records-move-times, records-cooccur, summarize, player-summary-fanout, rating-change-notifications, starttournaments | `GameFactory`, `gameinfo`, `genRecord`, `addResource`, `shouldPublishStats` |
| `@abstractplay/recranks` | records, summarize | `APGameRecord`, ELO/Glicko2/Trueskill raters |
| `ion-js`, `fflate` | dump consumers | Parse gzipped ION export files |
| `i18next` | starttournaments, inactive-challenge-cleanup, records/thumbnails (gameslib labels) | Root `locales/*/apback.json` via `@backend/lib/apbackI18n`; gameslib bundles for meta-game names |

`records-cooccur` reads the ION dump with `ion-js` / `fflate` and calls `shouldPublishStats` from the gameslib layer when building co-play sets.

## Project layout

```
src/functions/     Lambda handlers
src/types/         Record and StatSummary TypeScript types
src/utils/         Shared utilities (e.g. isoToCountryCode, cooccurPmi)
scripts/           build-layers.mjs, operator helpers
serverless.yml     Infrastructure and schedules
```

## Related

- [Getting started](/crons/getting-started/)
- [Deployment](/crons/deployment/)
- [Backend architecture](/backend/architecture/)
