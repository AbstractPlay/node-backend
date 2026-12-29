# Change log

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Since the `1.0.0-beta` release, the version in `package.json` has stayed at `1.0.0-beta`. CI publishes tarballs as `1.0.0-ci-<GitHub Actions run id>.0` (see `.github/workflows/deploy-dev.js.yml` and `deploy-prod.js.yml`). Prod runs **two** Serverless stacks from this repo — API/WebSocket (`abstract-play`) then scheduled jobs (`abstract-play-backend-crons` under `crons/`). Dated `[1.0.0-ci]` sections are batched **one block per calendar month** (header date is the last update that month); append new bullets under the current month’s section rather than adding a second November/October header. Entries below are grouped by theme; the exact CI build is whichever workflow run last deployed the stage you use.

## [1.0.0-ci] - 2026-12-29

### Added

- **i18n:** Swedish (`sv`) email and push notification copy from `locales/sv/apback.json` when the player’s language is `sv`.
- **Players:** Private per-user Markdown notes about other players (`PLAYERNOTE#` / `get_player_note` / `update_player_note`); `me_profile` exposes `playerNoteSubjects` (ids only).
- **Crons / stats:** `records` builds **`ladder-stats.json`** from daily ION `LADDER*` rows (active ladders only): dominance (raw + normalized), defense streaks, membership and rank tenure, upset/leapfrog/volatility leaders, activity, multi-board participation. **`summarize`** merges into **`_summary-site.json`** as `ladderStats`.
- **Ladders / tournaments:** Auth **`invite_to_ladder`** and **`invite_to_tournament`** — member/participant in-app invitations (`ladderInvitation` / `tournamentInvitation` notifications); tournament links resolve to open series signup; harassment caps return **409** with `inviteLimitCode` and `nextInviteAt`; blocked invitee gets silent success.
- **Ladders:** In-app **`ladderActive`** notification when a ladder transitions from **`forming`** or **`suspended`** to **`active`** (one per member at activation).
- **Challenges:** Auth **`open_challenge_counts`** — joinable open-challenge counts for one metaGame (optional `numPlayers` + `variants`; excludes requester’s own listings; filters blocked issuers) for new-challenge matchmaking UI.
- **Games:** Correspondence **`submit_move`** observability — structured **`submitMoveTiming`** logs, CloudWatch metric **`SubmitMoveProcessingMs`** (`AbstractPlay/Correspondence`), and prod ops dashboard via **`npm run apply-submit-move-dashboard`** (`abstractplay-submit-move-prod`).

### Changed

- **Crons / pipeline:** Nightly **`records`** split into **03:00 core** and **03:50 timing** EventBridge invokes (`builders` payloads) so each pass stays under the **900s** Lambda cap; **`run-records-pipeline`** invokes both passes before **`records-rec-analytics`**.
- **Crons / pipeline:** **`records`** writes **`internal/ingest-status.json`**; **`summarize`** preflight fails fast when timing ingest or **`mvtimes.json`** is stale (no mixed `_summary-*` publish). Dev may set **`SUMMARIZE_SKIP_INGEST_CHECK=true`**.
- **Crons / pipeline:** **`records`** streams the DynamoDB export once and also writes **`recommendations/cooccur.json`** and tournament summaries (outputs previously built by separate 03:00 Lambdas). Dump consumers prefer **`AWSDynamoDB/latest-export.json`** with manifest fallback. **`records-cooccur`** and **`tournament-data`** schedules disabled — manual invoke for recovery only.
- **Crons / pipeline:** **`records`** also builds **`ttm/{playerId}.json`** and **`mvtimes.json`** (formerly separate 03:00 dump scans). **`records-ttm`** and **`records-move-times`** schedules disabled; **`run-records-pipeline`** supports **`--only`**, **`--export-uid`**, legacy **`--from`** aliases, and optional **`builders`** payload on **`records`** invoke.
- **Crons / pipeline:** **`records`** writes **`internal/thumbnail-candidates/*`** (reservoir samples for **`thumbnails`** @ 06:00) and ops **`internal/ops-candidates/latest.json`** (dashboard cruft + abandoned-account deletion candidates). **`thumbnails`**, **`dashboard-cruft-cleanup`**, and **`abandoned-account-deletion`** read those artifacts with dump-scan fallback for recovery.
- **Crons / recommendations:** **`records`** extracts **`RECOMMENDS#`** impression rows into ops S3 **`recommendations/analytics/ingest/latest.json`**; **`records-rec-analytics`** aggregates from that artifact (no live DynamoDB table scan). Schedule **03:45 UTC** so ingest runs after **`records`**.
- **IAM:** API and crons Lambda roles no longer grant **`dynamodb:Scan`** (partition Query + dump ingest only; ops scripts use developer credentials).
- **Ops:** **`reconcile-tournament-by-user`** uses **`USER`** partition Query and per-user **`TOURNAMENTBYUSER#`** Query (no table Scan); optional **`--user-id`**.
- **Ops:** Removed **`purge-realtime-ratings.mjs`** after prod dry-run showed no legacy **`RATINGS#`** or **`USER.ratings`** rows (Glicko migration cleanup complete).
- **Ops:** **`dump-arena-feedback.mjs`** and **`purge-arena-feedback.mjs`** — **`USER`** + per-user **`ARENAFB#`** Query (no table Scan); optional **`--user-id`**.
- **Crons / ops:** **`records`** writes ops **`gamemove-layout/ingest/latest.json`** from ION export; **`dump-gamemove-layout-events.mjs`** reads that artifact (no DynamoDB Scan).
- **Ops:** **`purge-layout-feedback-events.mjs`** — **`USER`** + per-user **`LAYOUTFB#`** Query for retired preview feedback rows (no table Scan); optional **`--user-id`**.
- **Ladders:** Correspondence ladders use **OGS-style ordered ranks** instead of continuous points on dev and prod (`LADDER_RANK_MODE=ogs`): integer standings, leapfrog settlement, defense slots and streak, rank-based challenge reach, and ladder challenges that **auto-start** (no match pool or separate accept step); `get_ladder`, `get_ladder_activity`, and dashboard memberships expose `rankMode: ogs`; in-app `ladderRankChange` and `ladderBoot` notifications; **`ladder-decay`** removed from the crons stack; one-time **`migrate-ladder-ogs-reset`** re-seeded prod boards after rollover. Ops: [ladder rank rollover](/backend/ops/ladder-rank-rollover/).
- **Ladders:** Post–OGS rollover cleanup — rank-only kernel (removed `LADDER_RANK_MODE`, pool/respond RPCs, point settlement); **`me_dashboard.ladderMemberships.rank`** matches **`get_ladder`** via `displayRankForActiveMember`; slimmed membership payload (no pool/points fields).
- **Games:** `submit_move` flushes DynamoDB side effects (`Promise.all`) before **`realPingBot`** so bot turn enqueue does not block persistence.
- **Ops:** Prod CloudWatch rate-limit alarm targets **`auth_query_rate_limited`** on `authQuery` (≥ **5** / 5 minutes → ops SNS) for authenticated gameplay throttles; removed **`public_query_rate_limited`** alarm (`user_names` scrapes stay rate-limited but no longer page ops).
- **Auth API:** `log_gamemove_layout_event` exempt from auth write rate limits (layout telemetry no longer counts toward `auth_write_global`).

### Fixed

- **Thumbnails:** **`thumbnails`** / **`thumbnails-verify`** treat absent **`gameinfo.flags`** as non-experimental (fixes nightly cron crash when new catalog games omit optional flags).
- **Crons / pipeline:** **`summarize`** ingest preflight no longer treats **`ALL.json`** S3 time as stale when it was written mid–core pass before **`coreCompletedAt`**; freshness is vs **`exportAsOf`** (still blocks pre-export **`ALL.json`**).
- **Crons / ops:** CloudWatch alarm **`abstractplay-crons-records-duration-*`** when **`records`** duration p100 reaches the timeout ceiling.
- **Crons / pipeline:** **`dump-export-ready`** (S3 on export **`manifest-summary.json`**) writes **`AWSDynamoDB/latest-export.json`** when the nightly dump finishes; dump readers use the newer of pointer vs newest manifest so **`records`** no longer ingests yesterday’s export after today’s export is in S3.
- **Crons / deploy:** **`dump-export-ready`** S3 trigger on **`abstractplay-db-dump`** is registered from **prod** crons only so dev and prod stacks do not define overlapping bucket notification filters; dev crons IAM allows the Serverless S3 custom resource to detach the old notification when the trigger is removed.
- **Ladders:** OGS **`general_below`** `createLadderGame` defender `ConditionExpression` — valid DynamoDB syntax (no `+`; OR groups not split by `.join(' AND ')`); `lintHandBuiltDynamoConditionExpression` guards assembly regressions; **`ladder-dev-smoke`** requires successful **`general_below`** and **`immediate_below`** challenges when the dev board allows.
- **Challenges:** **`open_challenge_counts`** omits the requester’s own open listings (banner hidden when only self-issued challenges exist).

### Removed

- **Ladders:** Auth `join_ladder_pool`, `leave_ladder_pool`, `respond_ladder_challenge`; legacy point-ladder modules (`pool`, `decay`, `reach`, env `LADDER_RANK_MODE`).

## [1.0.0-ci] - 2026-11-30

### Added

- **Ladders:** `get_ladder_activity` (public + auth, rate-limited) — one `LADDERGAME` query per ladder; active games via `GAME` BatchGet; 30-day outcome log from settlement snapshots on link rows; `npm run backfill-ladder-game-snapshots` for legacy settled links.
- **Managed auth (API):** `cognitoCustomMessage` Lambda + `apply-cognito-custom-message-trigger` (play `/account/*` emails including settings **`/account/confirm-email`**, pool ops including `AutoVerifiedAttributes` and `{####}` on code pools), and public **`remind_username`** (rate-limited login-name reminder email); see [Cognito pool auth settings](/backend/ops/cognito-pool-auth-settings/).
- **Ops:** `npm run audit-cognito-without-ddb` and `npm run purge-cognito-without-ddb` — find Cognito subs with no `USER` row (ION dump + live confirm), then on-demand Cognito delete with default `--dry-run` and per-user live re-check.
- **Chameleon EOG backfill:** `npm run backfill-chameleon-eog` (`--scope completed`, `--dry-run` / `--apply`) patches terminal `eog.reason` on stored stacks when it disagrees with gameslib `expectedEogOutcome`; logs changed game ids and on `--apply` refreshes `COMPLETEDGAMES*` via `refreshCompletedGameIndexes` (no hydrate-time repair).
- **Organized events:** `event_close` notifies registered players with in-app `eventEnd` notifications and optional email/push (winners and link to `https://play.abstractplay.com/event/{eventId}`); user prefs `eventEnd` / `settings.all.notifications.eventEnd`.
- **Email notifications:** signed footer link on game/ops SES mail plus public `unsubscribe_email` and `GET`/`POST` `/unsubscribe-email` (RFC 8058 `List-Unsubscribe` / one-click POST) — no login turns off all email notification prefs; `EMAIL_UNSUBSCRIBE_SECRET` on API and crons; crons import `RestApiBaseUrl` for header URLs.
- **Public API:** per-IP rate limits on open reads `user_names`, `get_public_exploration`, `recent_completed_games`, `standing_challenges`, `all_standing_challenges` (429 before handler; DynamoDB `RATELIMIT#public#*` counters in main table).
- **WebSockets:** `$connect` REQUEST authorizer (`wsAuthorizer`) requires Cognito ID JWT in `?token=`; per-IP connect caps **12 / 80 / 300** per minute/hour/day (`RATELIMIT#ws#ws_connect#*`); front must append token on WebSocket URL (coordinated deploy).
- **Auth API:** per-user write rate limits on `authQuery` (tiered scopes + global backstop; `RATELIMIT#auth#*`; 429 before handler); disable with `AUTH_WRITE_RATE_LIMITS=0`.
- **Ops:** CloudWatch metric filter + alarm on sustained **`public_query_rate_limited`** denies (prod; ≥ **30** / 5 minutes → ops SNS).
- **Arena:** vacant lobby auto-abandon — `open` / `seated` tables with no `watchGames` presence for **5 min** use EventBridge `arenaLobbyAbandonWorker` (reconcile on `watchGames` / subscribe / disconnect); lazy sweep on `list_arena_tables`, `get_arena_table`, `get_my_arena_table`, and stale `ARENAUSER` before `create_arena_table`; `npx tsx scripts/prune-stale-arena-lobby-tables.mjs`.

### Changed

- **Auth API:** Prod `auth_write_move` caps **18 / 90 / 350** per minute/hour/day (was 12 / 50 / 200) and global **55 / 700 / 2500** minute/hour/day (was 40 / 650) after legitimate heavy `submit_move` use on prod (`submit_arena_move` shares move scope).
- **Notifications:** Per-category web push prefs (`settings.all.pushNotifications`, same keys as email); `sendUserPushIfEnabled` gates all push call sites. Realtime your-turn push only when `toMove` seat changes; richer your-turn / game-over push copy; `collapseKey` on push payload for focused-tab toast dedupe (coordinated front deploy).
- **Ops:** CloudWatch log retention — `query` **7** days, `authQuery` **14** days (`serverless.yml`; applies per stage on API deploy).
- **Ops:** Slim RPC access logs — `query` / `authQuery` each emit one structured line per request with `statusCode`, optional `rateLimit` (`scope` + `window`), and `parsKeys` / `sourceIp`; `auth_query_rate_limited` / `public_query_rate_limited` warns include `requestId` for correlation (dev-only `public_query_verbose` unchanged).
- **Ops:** Prod REST API stage throttle **25 RPS / burst 75** (`/*/*`) via `npm run apply-api-gateway-stage-throttle` after API deploy (GitHub Actions prod); limits documented in `serverless.yml` `custom.apiGatewayStageThrottle`.
- **Ops:** Dev REST API stage throttle **25 RPS / burst 75** (aligned with prod; fixes bursty live `get_exploration` hitting API Gateway 429); dev `query` / `authQuery` reserved concurrency **10** / **15** (CI apply after dev API deploy).
- **Ops:** Prod regional **WAFv2** on REST API stage — per-IP rate block **2000 req / 5 min** (`RestApiWebAcl` in API stack; prod only).
- **Public API:** `report_problem` is a no-op (200 + `Reported`)—no DynamoDB `USERS` scan or admin SES mail; closes abuse/cost exposure while front-end hooks remain until analytics is redesigned.
- **Crons:** `s3-to-sqs` `reservedConcurrency` **50** and `sqs-to-render` **40** cap thumbnail / render pipeline fan-out (S3 ObjectCreated + queue consumers).
- **API:** `query` `reservedConcurrency` **50**, `authQuery` **75**, `botQuery` **10** (dev **5**) — abuse/cost caps on public, authed, and bot RPC Lambdas.
- **Ops:** CloudWatch SES **`Reputation.BounceRate`** / **`Reputation.ComplaintRate`** alarms (prod API stack); removed duplicate thumbnail **`RenderFailure`** alarm (covered by `sqs-to-render` errors).
- **Cognito (signup):** **`cognitoPreSignUp`** Pre sign-up Lambda — throwaway-domain denylist, honeypot / confirm-email / timing via `clientMetadata`, duplicate email, reserved login names; wire with `npm run apply-cognito-pre-signup-trigger` after deploy (with matching front register).
- **Cognito (ops):** `npm run apply-cognito-pool-auth-settings` — HTML message templates on prod/dev pools (verify link, password-reset code, admin invite); see [Cognito pool auth settings](/backend/ops/cognito-pool-auth-settings/). Email sign-in alias remains unavailable until a **new pool** (AWS locks `AliasAttributes` after creation). **`apply-cognito-pool-ses-email`** sets auth-mail From via SES; **`lib/sesFromAddress.ts`** + **`lib/createSendEmailCommand.ts`** are the single From for Cognito + API/crons mail (`noreply@abstractplay.com`).
- **Simultaneous play:** `submit_move`, arena submit, resign/timeout, and `get_game` partial-move masking use gameslib **`sessionIsSimultaneous`** (`getFlags()` / `resolveGameFlags`) instead of static `gameinfo.flags`.
- **Simultaneous play:** challenge start, arena/ladder/tournament/event game creation, bots, solo, teaching mode, and start-position validation use **`sessionIsSimultaneous`** and shared **`initialToMove`** for opening `toMove`.
- **Abandoned account deletion (prod crons):** `ABANDONED_ACCOUNT_DELETE_DRY_RUN=false` — nightly batch performs real DynamoDB purge and Cognito removal (25 users/run).

### Fixed

- **Deploy:** arena lobby abandon worker env vars scoped to `authQuery`, `query`, and WebSocket `subscribe` / `watchGames` / `disconnect` only (not global `provider.environment`) so CloudFormation deploy avoids a circular dependency.
- **Public API:** `games` (`type=current`) lists active games from `GAME` row summaries (`numMoves`, `variants`, etc.) without loading or parsing full `state`; fixes empty hub current lists when a metaGame has large in-progress stacks (e.g. long Churn correspondence). Ladder activity BatchGets and ladder reconcile use the same summary projection; player watch/highlight/representative loads `state` only when summary fields are incomplete. Summary projection includes `pk`/`sk` so legacy rows missing `numMoves` can backfill `state` via BatchGet without key errors.
- **Feedback:** `feedback_mine` with `kind` queries `USER#` rows by `POST#{kind}#` / `VOTED#{kind}#` / `WATCH#{kind}#` prefix instead of paging mixed kinds and filtering in memory (empty bug list when many feature/wishlist submissions sort above bugs).
- **Ops:** Prod WAF deploy IAM — `AbstractPlay-WAFHandling` managed policy on `serverless-GitHub-actions` (not CloudFormation; CI cannot `iam:PutUserPolicy`). Removed `GitHubActionsWafDeployPolicy` from API stack after prod deploy failure run 44604408924.
- **Ops scripts (DynamoDB):** shared `scripts/lib/ddb-query-partition.mjs`; GAME/USER backfills and reports use partition `Query` instead of full-table `Scan` (tumbleweed fog, tablero/chameleon/orb/guerrilla stacks, completed-game index tooling, vacation USER discover, arena index backfill, meta-game count admin discover, dashboard user maintenance, USER ratings strip in realtime purge).
- **Tumbleweed (fog) backfill:** `npm run backfill-tumbleweed-fog` queries the `GAME` partition (`metaGame=tumbleweed`) instead of scanning the whole table; `--game-id` loads via `GetItem`. Uses `lib/tumbleweedFogRepair.ts` (EOG replay) until the pinned `@abstractplay/gameslib` CI build matches gameslib `tumbleweed-fog-repair`.
- **Abandoned account deletion:** Cognito delete locates the subscriber with `ListUsers` on `sub` (player uuid), then `AdminDeleteUser` with the pool sign-in username; DDB display names are not used.
- **Abandoned account deletion:** live apply removes Cognito before DynamoDB purge; crons role grants `cognito-idp:ListUsers` (fixes nightly batch failures after prod dry-run off).
- **Feedback (wishlist):** `feedback_update` lets any signed-in user attach the first cover image on a live wishlist entry; admins may replace an existing cover via attachment-only updates (matches front wishlist detail upload).
- **Records / stats:** `buildGameRecordForDumpRow` stamps `header["date-end"]` (and `date-start` when present) from the Dynamo `GAME` row’s `gameEnded` / `lastMoveTime` / `gameStarted` after `genRecord`, so published JSON matches canonical completion times even when engine stack timestamps disagree (notably Tablero after stack hydrate/repair).
- **Vacation:** Correspondence `submit_move` and `invoke_pie` charge completed-turn think time with vacation overlap (`completedTurnThinkTimeMs`), fixing full wall-time debits after `toMove` flips to the opponent (increment unchanged; arena still opts out).
- **Vacation:** Persist `vacationClockStints` on stop/finalize so clock overlap survives ending a stint—fixes retroactive think-time / mass hard-clock timeouts after `stop_vacation`; ops `npm run report-vacation-stop-clock-incident` and `npm run backfill-vacation-clock-stints` (restore overlap for in-flight games after pre-deploy stops); `npm run reopen-vacation-false-timeouts` rewinds false timeout completions back to active `#0#` (rated casual batch first).
- **Ratings:** Per-player `players[].skipRating` on completed `GAME` rows; `admin_set_game_rating_exclusions` and `npm run set-game-rating-exclusions` for ops; records archive copies flags into gamerecord JSON (`@abstractplay/recranks` asymmetric rating).
- **Tablero stack repair:** `hydrateGameState` and `prepareGameStateForStorage` heal legacy shared-array and duplicate-`pass` stacks via gameslib `repairTableroStackJson`, sync `numMoves` on write-through, and expose ops `npm run backfill-tablero-stack` (`--scope in-flight|completed|all`, `--dry-run` / `--apply`, audit CSVs).
- **Thumbnails:** `thumbnails-verify` uses ranged `GetObject` for CDN Last-Modified checks (avoids Lambda `HeadObject` 403) and grants `s3:ListBucket` on `thumbnails.abstractplay.com` so missing keys return 404 instead of access denied; thumbnail crons share an S3 client with `WHEN_REQUIRED` checksum settings for Lambda runtime SDK compat.
- **Completed-game end meta:** `deriveGameEndMeta` stores `gameEndPlayer` on normal endings when the engine implements `eogSubjectSeat()` (e.g. Yonkoma crosscut loser).
- **Completed games index (ops):** `backfill-completed-game-end-meta.mjs` accepts `--refresh-gameEndPlayer` to rewrite `COMPLETEDGAMES*` rows that already have `gameEndKind` but lack `gameEndPlayer` (Yonkoma crosscut backfill for `{{player}}` EOG copy).

## [1.0.0-ci] - 2026-10-31

### Added

- **Realtime Arena:** Live unrated two-player Fischer games (`playMode: 'arena'`, ms `arenaClock`, catalog `arenaTcId`) via `submit_arena_move` and EventBridge Scheduler timeloss; open or invite-only closed tables (no matchmaking queue). Public `list_arena_time_controls` and `list_arena_tables`; auth lobby (`ARENATABLE`, table chat, variants on create); synchronized start and `arena_sync` WebSocket; **`arena_table`** WebSocket to seated opponents on join, leave, and ready-up; **`arena_play_stand_down`** / **`abort_arena_launch_sync`** when launch sync stalls before Fischer time; post-game soak `submit_arena_feedback` (`ARENAFB#`); ops scripts and CloudWatch `AbstractPlay/Arena` metrics; `records` stamps arena fields on completed JSON. Docs [Realtime Arena](/backend/subsystems/arena/).
- **Continuous Delta Ladder:** Player-created correspondence ladders (kernel, pool, challenges, hub chat, `watchLadders`); `ladderJoin` / `ladderLeave` / `ladderPointsChange` / `ladderChat` / `ladderDecay` in-app notifications; daily crons `ladder-decay` and `ladder-reconcile-counts` (ops S3 `ladders/reconcile/*`); `records` `event/{ladderId}.json`; ops `scripts/reconcile-ladder-active-counts.ts`, `backfill-ladder-by-user`, `replay-ladder-member`; docs [subsystems/ladders](/backend/subsystems/ladders/). Enable prod UI by removing `VITE_LADDER_UI_DISABLED` on the front deploy.
- **Ladders:** `npm run backfill-ladder-join-seeds` — recompute join `startingPoints` from `_summary-ratings` after lookup key fix.
- **Completed games index:** `COMPLETEDGAMES*` summary rows include optional `gameEndKind`, `gameEndPlayer`, and `eogReason` (derived when the stream projector writes completed indexes); ops script `scripts/backfill-completed-game-end-meta.mjs` refreshes legacy rows.
- **Ops:** `npm run analyze-completed-game-index-coverage` — classify completed `GAME` rows vs global `COMPLETEDGAMES` (DynamoDB or local ION dump; not records S3 JSON).
- **Ops:** `npm run backfill-correspondence-completed-index` — plan/apply historical correspondence `COMPLETEDGAMES*` from ION dump; `npm run update-meta-game-counts` — admin recount of `METAGAMES#` sharded counts.

### Changed

- **`user_names`:** Default response lists humans active within the past 30 days (green/yellow activity) plus all bots; pass `pars.all: true` for the full registered directory.
- **Ops:** Durable CLI tooling moved from `bin/` to `scripts/`; `bin/` is gitignored local scratch (calibration JSON, experiments).
- **Ops:** `.gitattributes` no longer uses `merge=ours` on root `package.json` (avoids stale npm `scripts` after develop→main); pin manifests unchanged.
- **Ops:** Game projector SQS DLQ and DLQ CloudWatch alarm deploy on **prod** only (dev stack no longer creates `abstractplay-game-projector-dlq-dev`).
- **Ladders:** `displayName` uses gameslib `expandVariantLabels` (same variant copy as the front ladder hub), e.g. `Exxit ladder (…)` instead of `(no variants)` or raw UIDs.
- **Ladders:** Default rematch cooldown between the same two members reduced from seven days to three (applies to existing ladders via platform default cap).
- **Game links:** `playMode: 'arena'` on completed/current open-API game summaries, player mark summaries, and arena game-end (and start) in-app notifications so the front can link to `/arena/play` without relying on `/move` redirects.
- **Arena:** Auth query `get_my_arena_table` (`ARENAUSER`) for the landing UI one-table-per-player guard.
- **Ops:** `npm run list-abandoned-account-candidates` — read-only S3 ION dump scan for inactive accounts eligible for deletion (game-participation gate); optional `--out` JSON/CSV. **`abandoned-account-deletion` cron** (prod 03:30 UTC, disabled by default) and `npm run abandoned-account-deletion` for manual single-user purge. See [crons/abandoned-account-deletion](/crons/abandoned-account-deletion/).

### Fixed

- **Ladders:** Join seed lookup uses meta-game UID and `variantUidsForBatchRating` (same keys as summarize / Glicko), not display titles or raw empty variant lists on games with variant groups.
- **WebSockets:** `messageHandler` delivers `arena_launch`, `arena_sync`, `arena_table`, and `ladder` verbs (were dropped as unsupported after arena/ladder fan-out shipped).
- **Recent completed games:** finished arena games are written to the global `COMPLETEDGAMES` index (`recent_completed_games` / `/recent-games`); the stream projector still skips arena for `CURRENTGAMES` dashboard rows. Ops: `npm run backfill-arena-completed-index -- --stage dev|prod [--metaGame uid] [--dry-run|--apply]`.
- **Arena:** `invoke_pie` on live arena games no longer applies correspondence `clockInc`/`clockMax` hour fields (which zeroed Fischer banks); arena pie debits think time and adds Fischer increment on the **invoker** only, keeps opponent banks unchanged, keeps each player’s ms bank on their record through seat swap, reschedules timeloss, and broadcasts like `submit_arena_move`.
- **Vacation:** `player_about` / `me_*` vacation snapshots now subtract in-progress stint pause from `vacationQuotaMsRemaining` and block counts (profile chips and settings quota line match live open-ended use).
- **Ladders:** Daily inactivity decay skips **`suspended`** ladders as well as **`forming`** (matchmaking closed; cron metric `skippedLadderNotActive`).
- **Dashboard:** `CURRENTGAMES#` summaries now project `tournament` and `event` from `GAME` rows (alongside `ladderId`) so `me_dashboard` games expose tournament and organized-event context.

### Fixed

- **Tournaments:** `get_tournament` with `isArchived=true` falls back to the active `TOURNAMENT` row when the series is not archived yet (fixes `/tournament/{metaGame}/{id}` for ongoing events).
- **Tournaments:** `get_tournament` loads archived rows with one `COMPLETEDTOURNAMENT` Get when `metaGame` is set (`/tournament/{metaGame}/{id}`); no catalog-wide BatchGet fallback.
- **Tournaments:** `get_old_tournaments` includes the most recently completed round for a series while it remains on `TOURNAMENT` (before `archive_tournaments` moves it to `COMPLETEDTOURNAMENT`), so game history pages list the latest finished event.
- **Crons:** `records-cooccur` attaches the gameslib Lambda layer so `shouldPublishStats` resolves at runtime (was missing after retracted-meta filtering).
- **Games:** `hydrateGameState` repairs legacy Guerrilla Checkers match stack rows (combined G1→G2 transition) via gameslib `repairGuerrillaMatchStackJson`.
- **Tournaments:** clock timeouts (`timeloss`) now run the same post-game tournament updates as `submit_move`, including `endTournament` when a division finishes (fixes events stuck at 100% games with no `dateEnded`).
- **Tournaments:** `starttournaments` reuses existing leg-1 pairing games on every start attempt (not only admin resume), preventing duplicate games after a partial failed start.
- **Tournaments:** division finalization runs when `numCompleted >= numGames` (covers extra pairing rows from legacy duplicate games).

### Added

- **Ops:** `npm run backfill-guerrilla-match-stack` repairs affected `GAME` rows in DynamoDB (`--dry-run` / `--apply`).
- **Ops:** `npm run unblock-stuck-tournaments` calls `endTournament` for known stuck prod tournaments (`--live`, optional `--id`).
- **Ops:** `npm run repair-tournament-duplicate-pairing` removes a duplicate `TOURNAMENTGAME`, recalculates `TOURNAMENTPLAYER` scores, and sets `numCompleted` (`--live`).

## [1.0.0-ci] - 2026-10-20

### Fixed

- **Challenges:** teaching-mode issue validation skips empty `challengees` entries (open standing payloads with `[""]` no longer fail `isBotId` lookup).
- **Challenges:** invalidate in-memory `all_standing_challenges` cache when a new open challenge is issued so site-wide lists include it immediately.
- **Completed games index:** stream projector deletes the previous `lastMoveTime#id` completed-dashboard rows when `lastMoveTime` changes on a completed `GAME` modify; `bin/dedupe-completed-game-indexes.mjs` removes existing duplicate index rows and fixes sharded `completedgames` counts.
- **Completed games list:** `sanitizeInGameCommentedFlags` dedupes `GAMECOMMENTS` BatchGet keys when `COMPLETEDGAMES#<metaGame>` contains duplicate rows for the same game id (fixes 500 on Storisende completed tab).
- **Games:** `hydrateGameState` infers variant uids from the engine when both the GAME `variants` attribute and state JSON are empty (Amazons already patched state from GAME `variants` only; Generatorb needed engine inference).

### Added

- **Ops:** `npm run backfill-orb-game-variants` repairs Generatorb `GAME` rows whose `variants` and serialized state lost `noglobes` (requires gameslib with opening-board inference).
- **Thumbnails:** CDN `{uid}.json` is a v1 envelope with `source` (sampled game id, cbit, move URL) and `render` (board JSON); `sqs-to-render` unwraps `render` for SVG generation. Legacy bare render JSON remains readable until the next daily thumbnail run.
- **Thumbnails:** composite `render()` output (`kind: "composite"`) is labeled per panel and rasterized via `renderComposite` in `sqs-to-render` (not coerced to a single frame).
- **Bots:** `botQuery` verb `pie` for registered bots (seat swap on the bot's turn; same checks as `move`, delegates to `invokePie`). Documented in [Bot protocol](/backend/bots/protocol/) and [Bot queries](/backend/api/bot-queries/).
- **Bots:** owner diagnostics — failed `move`/`pie` after turn validation notifies the bot owner (`botMoveFailed`) and posts a system in-game chat message (deduped); new `pingOwner` verb for bot-reported internal errors (`botOwnerPing`, rate-limited). In-app category `bots`.
- **Records (crons):** optional merge of legacy AiAi player id `SkQfHAjeDxs8eeEnScuYA` into prod registered bot client id via `AIAI_BOT_RECORDS_CANONICAL_ID` (prod deploy sets from `AIAI_BOT_ID_PROD`); drops stale `player/{legacy}.json` shard when canonical is set.
- **Teaching mode:** optional `teachingMode` on `new_challenge` / standing challenges (2-player, non-simultaneous only); server forces `rated: false` and copies the flag onto started games. Auth queries `teaching_grant_undo`, `teaching_keep_move`, and `teaching_undo_move`; `submit_move` blocked during review; `invoke_pie` disabled. Documented under [Challenges](/backend/subsystems/challenges/) and [Games and moves](/backend/subsystems/games-and-moves/). Front: challenge modals and move-page grant/keep/undo UI; pie rule hidden on teaching games.
- **Challenges:** direct 2-player `startPosition: { state }` on `new_challenge` (forces teaching mode, `CHALLENGEPOSITION` storage, game starts from preset); auth `get_challenge_position_preview` for participants before accept. Front: issue from Playground or live move tree (“Teach this position”), challenge modal with locked teaching mode, board preview on accept.
- **Challenges:** open (standing) 2-player `startPosition` on `new_challenge`; `get_challenge_position_preview` requires `metaGame`, open to signed-in acceptors; `CHALLENGEPOSITION` retained for indefinite standing (`duration: 0`) across repeated games; deleted with challenge row on revoke, cron cleanup, and final `duration: 1` acceptance. Front: open-challenge accept modal with board preview; issue from position allows Open vs Closed (default Closed).
- **Feedback:** `feedback_presign_upload` accepts SVG (`image/svg+xml`) and Markdown (`text/markdown`) attachments.
- **Vacation mode:** correspondence clock pause (14×24h UTC quota per year) with `schedule_vacation`, `update_vacation`, and `stop_vacation` auth queries; server-side elapsed time via `lib/clockElapsed.ts` / `lib/vacation/` on timeout, moves, timeloss, and dashboard urgency; `vacation` snapshot on `me_profile` / `me_dashboard` and display seeds (`clockDisplayServerTime`, `effectiveRemainingMs`, `clockPaused`, per-player `onVacation` / `vacationScheduled`) on dashboard games and `get_game`; public `user_names` **`onVacation`** mirror and **`player_about.vacation`** detail; front **User Settings → Vacation** tab and **On vacation** badges on players list, challenge pickers, and profiles. See [Vacation mode](/backend/subsystems/vacation/).
- **Ops:** `ap:service` and `ap:stage` cost-allocation tags on the `abstract-play` and `abstract-play-backend-crons` Serverless stacks (Lambdas, DynamoDB, S3, SQS, SNS).
- **Notifications:** WebSocket `notification` verb after in-app items are created (`createNotification`); user-targeted delivery via `lib/wsMessageDelivery.ts`.
- **Tournaments:** richer tournament-end email (division winner, standings, tournament link, next-series signup nudge); shorter tournament-end push (winner + nudge). Division standings logic extracted to `lib/tournaments/divisionStandings.ts` with prod-sampled regression fixtures and `npm run verify-division-standings`.
- **Tournaments:** `TOURNAMENTBYUSER#` sparse index for dashboard current tournaments; `me_dashboard.currentTournaments`; ops scripts `npm run backfill-tournament-by-user` and `npm run reconcile-tournament-by-user`.
- **Tournaments:** tournament-level chat (`TOURNAMENTCOMMENTS`, public `get_tournament` `comments`, auth `submit_tournament_comment`); in-app `tournamentChat` notifications (pref `tournamentChat`); WebSocket `watchTournaments` and `tournament` verb for live refresh on the tournament page.

### Removed

- **AiAi (embedded bot):** legacy public `bot_move` query, `AIAI_USERID` / `abstractplay-aiai-*` SQS env, embedded challenge auto-accept (`botManageChallenges`), and `realPingBot` SQS path. Turn notifications use registered bots only (`BOT_OUTBOUND_QUEUE_URL`). Legacy user `SkQfHAjeDxs8eeEnScuYA` is omitted from `user_names`; records alias via `AIAI_BOT_RECORDS_CANONICAL_ID` unchanged.

### Changed

- **Tournaments:** automated tournament games now start each player at the full `clockMax` bank (leg 2 uses the same cap); shared constants in `lib/tournaments/clock.ts`.
- **CI deps:** cross-branch merges keep target-branch `package.json` / lockfile via `.gitattributes` (`merge=ours`); dep relay auto-commit stages root manifests and `crons/package.json`; `postinstall` syncs crons AP pins from root.
- **CI deps:** `npm run setup-git` registers the `merge.ours` driver (`.gitattributes` alone did not prevent develop↔`main` conflicts); documented GitHub PR merge limitation.
- **Dashboard:** `me_dashboard` no longer queries or returns in-app notifications (use `list_notifications` only).

### Fixed

- **`user_names`:** omit humans without a registered display name (incomplete `new_profile` / phantom `USERS` rows); direct `new_challenge` rejects unregistered human opponents; presence `lastSeen` touches no longer create nameless `USERS` rows.
- **Thumbnails:** daily cron skips per-meta render/upload failures and logs a structured `THUMBNAIL_GENERATION_REPORT` (meta, game id/sk, phase) so one bad sample does not fail the whole batch.
- **Tournaments:** `endTournament` now awaits pending DynamoDB, email, and notification work.
- **Challenges:** repair legacy standing-challenge `challengees` corruption on accept/leave; correct 3+ player fixed seating on game start; `bin/backfill-standing-challenge-challengees.mjs` for one-time DynamoDB cleanup.
- **CI deps sync:** develop/prod deploy auto-commit stages `ci-deps.*.json`, `package-lock.json`, and root `package.json` together (space-separated `file_pattern`; no separate `crons/package.json` commit).
- **CI deps / crons workspace:** deploy and PR Test workflows align `crons/package.json` AP pins before `npm ci`; relay auto-commit includes `crons/package.json`; `check-crons-ap-pins` in lint; `npm run ci:install` for local clean installs after merges.

## [1.0.0-ci] - 2026-09-30

### Added

- **Game retraction:** catalog handling when meta-games are retracted (see crons retraction registry); omit from records output without deleting live `GAME` rows.
- **Tournaments:** two-leg automated tournament pairings.
- **Feedback:** feature tagging on items; `.txt` and `.json` attachments; technical context on bug reports.

### Changed

- **Exploration and thumbnails:** hardened public exploration processing and thumbnail generation paths.
- **Chat:** more reliable `lastChat` / new-chat signalling on completed games.
- **Challenges:** defense in depth against accepting your own challenge; improved 3+ player standing-challenge handling; no duplicate players invariant on join paths.
- **Tournaments:** duplicate-detection fix when starting events.

### Fixed

- Node 24 Lambda init failures; esbuild alias issues in bundled handlers.
- Concurrency edge cases around announcements and related writes.

## [1.0.0-ci] - 2026-09-28

### Added

- **Monolith split:** RPC handlers reorganized under `api/routes/` and `lib/` (replacing the single large module layout); **`set_game_state`** admin query to replace engine state on an existing game of the correct type (envelope unchanged).
- **Announcements:** paginated in-app announcements, admin CRUD, email fanout, and read/unread markers.
- **Feedback (in-app):** multi-phase bug/feature workflow — validation, priorities, autovote, archive, reviewer assignment, cover images on wishlist entries, Discord and BGG wishlist import tooling, comments on closed items, reclassification bug ↔ feature.
- **Crons:** [backend-crons](https://github.com/AbstractPlay/backend-crons) merged back into `crons/`; deploy remains a two-stack flow (API then crons).
- Opt out of **direct challenges**; duplicate display-name checks.
- Consolidated **completed games** and **open challenges** list queries for the dashboard.

### Changed

- **Serverless Framework 4** on prod; centralized AP dependency install via `ci-deps.*.json` and `bin/install-ap-deps.mjs`.
- **i18n:** automated Weblate merge scripts, locale pruning, CI auto-translate for English source; translatable game names in backend copy.
- More efficient announcement emails; notification read auto-expiry extended to 30 days; **dismiss all** / retain seen notifications.

## [1.0.0-ci] - 2026-08-30

### Added

- **DynamoDB normalization (complete):** phased cutover — stream projector, retired redundant `COMPLETEDGAMES` overlays, top-level **`gameStarted`** / **`gameEnded`**, **`watchCount`** on games, maintenance/backfill scripts documented under deployment.
- **In-app notifications:** preferences, rating-change notices, new-chat alerts, tournament start/end (respecting user prefs; no push for solo games), opponent id on game-end payloads; string scores supported.
- **Social / discovery:** player **blocking**; **watch**, **highlight**, and **recommend** on games; recommendation **impression** logging; **rivalries** setting; **layout analytics** pipeline (move-layout feedback); experimental variant filtering.
- **Feedback** groundwork and **game-move layout** subsystem docs; ops alert email on failures.
- **Profile:** DiceBear avatars; **About** expanded to 1k characters; **`preferredColour`**; account-bound **solo playground** saves.
- **Push:** multidevice registrations with per-device deletion; web-push subject fixes by stage.
- **WebSocket:** live **game watching** and efficiency improvements (connection metadata off `me()` payload).
- **Solo games** end-to-end support with tournament guards.
- **i18n:** Esperanto and `es-US` in managed set; locale sidecars for translation tracking.

### Changed

- **Ratings:** removed expensive real-time rating math from hot `me()` paths; front-end uses precomputed counts; Glicko-related tournament start fixes.
- **Full ESM** package (`"type": "module"`) with Lambda bundle smoke tests in CI.
- **Dynamic flags** on gameslib titles drive backend behaviour without hard-coded lists.
- Self-heal deprecated user settings; stop persisting redundant palette blobs on `USERS`.
- Variant **constraints** on challenges; **`expandVariants`** canonicalization.

### Fixed

- Completed-games dashboard under normalized keys; websocket subscribe permissions; nanoid/Lambda compatibility.

## [1.0.0-ci] - 2026-06-30

### Added

- **Bots:** separate dev/prod Cognito M2M pools, OAuth scopes, **secret rotation**, documented **test bot**, `botQuery` ↔ `authQuery` integration hardening.
- **Org events:** `maxPlayers`, invites, and player blocks on organized events.
- **Customizations:** `save_customizations` / `delete_customization` with typed storage.
- Admin **`fixGames`** maintenance query.
- Clock **time increments** applied when moves are auto-played (forced moves and premoves).

### Changed

- Expanded copy when the **pie** rule is invoked.
- Standing challenges: always resolve meta before variant when issuing.
- Most scheduled jobs except **`yourturn`** live in the **crons** stack; Node **24** runtime rollout and initial `docs/` architecture pass.

## [1.0.0-ci] - 2025-12-31

### Added

- **WebSocket** API: `$connect` / `$disconnect`, authenticated **subscribe**, SQS-backed **`messageHandler`** broadcasting on moves and comments; visible vs invisible presence on connections.
- **Premove** queueing and cleanup on move application.
- **POST `/query`** (and auth paths) for large request bodies (e.g. verbose error reports).

### Changed

- **ESM** migration for Lambda handlers and dependencies.
- Heavy batch jobs (**records**, **summarize**, **thumbnails**, **dumpdb**) moved to the standalone **backend-crons** repo (later re-home under `crons/`).
- Game state hydration via **`GameFactory`** (compressed representations).
- Game lists: **comments** column; challenge details promoted to top-level attributes; **`sendCommandWithRetry`** for throttled DynamoDB writes.
- Meta-game **counts** verification when new titles appear; tournament **score** fixes and randomized start order.
- Stale **push** subscription cleanup.

### Fixed

- CORS headers including credentials on API responses; VAPID subject per stage.

## [1.0.0-ci] - 2025-06-30

### Added

- **Standing challenges** revival: one active challenge per definition, `dateIssued`, stable id field, stricter typing.
- **`autopass`** for titles with the autopass flag (only move when pass is sole legal action).
- **Move-times** analytics pipeline (player timing scores, opponent h-index in summarize); summarize **hotness** timeframe tweaks.
- Tournament **start/end emails** gated on user preferences with deep links.

### Changed

- Lambda runtime bump (Node 20 era); daily stats generation experiments.

## [1.0.0-ci] - 2024-12-31

### Added

- **Organized events:** divisions, organizer flag on **`me()`**, winners as player id arrays; records capture event summaries and completed tournaments.
- **Hidden information** stripped from `game` / `submitMove` responses for spectators and non-seat players.
- **Records pipeline** split into smaller Lambdas; **time-to-move** extraction; timeout **histograms** in summarize.
- Profile **`bggid`** and **`about`** via settings; typed **`MeData`** return shape.
- **`next_game`** auth query to refresh an empty My Turn queue.

### Changed

- **Your Turn** emails: urgent-notice line; batched cron fixes after switching scan source off legacy indexes.
- **Tournaments** start twice daily; resign/timeout paths call **`applyMove`** when the engine is not yet terminal.
- Chat **`lastSeen`** always updated; supports in-game “new chat” detection on active games.

## [1.0.0-ci] - 2024-06-30

### Added

- **Bots in production:** webhook ping after moves and pie; **Furl** / AiAi scaffolding; variant-aware **MGL** selection; bots may **resign**; bots invoke **pie**; tournament auto-registration for next event.
- **Tournaments:** four players to start, auto-join next round, admin **`startATournament`** / **`endATournament`**, **`checkForTimeloss`**, **`checkForAbandonedGame`**, initial rotation fix.
- **Challenge comments** on standing challenges; **`noExplore`** on games/challenges.
- **`reportProblem`** admin helper.

### Changed

- **Automove** vs pie-even interaction fixes; standing-challenge duration race guard.
- Summarize: weekly player counts; ignore abandoned games in hours-per-move stats.
- Dev CI pulls pinned **gameslib** build; Serverless Framework 3 pin in workflows.

## [1.0.0-ci] - 2023-12-31

### Added

- **Records site** generation, S3 manifest, scheduled **summarize** Lambda (variant tabs, **`pied`** breakdown, DB export trigger).
- **Push notifications** (VAPID, **`mayPush`** setting, integrated at move/chat/game-end points).
- **Ratings and stats:** Glicko-2 and TrueSkill in records; **h-index**; **geostats**; draws counted as half a first-player win in meta stats; activity histograms and hours-per-move.
- **`USERS`** table maintenance (country, **`lastSeen`**, stars); **tags** on games; saved **player palettes**.
- **Public exploration** trees and per-player **notes** on games.
- **Standing challenge duration** (accept limit before expiry).
- **Solo playground** auth path.
- Generalized **pie** rule (player order reversal); **`automove`** when exactly one legal move; experimental **stars** on games and in **`me()`**.
- **`gameStarted`**, **`gameEnded`**, and **`lastChat`** on game records; richer **game over** emails.
- **`setLastSeen`**; completed-games list payload for the new UI page.
- Variants on current/completed game list projections.

### Changed

- **Your Turn** emails batched twice daily (cron in **`yourturn`**, 14:00 and 22:00 UTC prod) instead of per-move email.
- **GAMES** partition re-keyed for per-metaGame queries; optimistic locking on player game lists; migration away from **`CURRENTGAMES`** duplicates.
- Lambda **Node 18**; function versioning disabled to avoid code-size limits.
- Simultaneous games: respect eliminated seats in **`applySimultaneousMove`**.

### Fixed

- **`rotate90`** direction (counter-clockwise); exploration/versioning bugs; notes lifecycle when games end.

## [1.0.0-beta] - 2023-04-30

Initial beta release.
