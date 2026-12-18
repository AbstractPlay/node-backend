# Database schema

All data lives in one DynamoDB table per stage (`abstract-play-dev`, `abstract-play-prod`). The partition key (`pk`) names a logical record family; the sort key (`sk`) scopes items within that family.

Most access patterns use `Query` on `pk` with optional `begins_with` on `sk`. See subsystem pages for how each family is read and written.

## Games

- **Games** � full game state
  - pk: `GAME`
  - sk: `<metaGame>#<completedbit>#<gameid>`
  - optional `teachingMode`, `teachingUndo`, `teachingPlyStart` on teaching games (see [Games and moves](/backend/subsystems/games-and-moves/))

- **Game comments** � chat for a game
  - pk: `GAMECOMMENTS`
  - sk: `<gameid>`
  - Arena: created at table create with `sk = tableId` (same as `GAME.id` after launch)

- **Arena table** � lobby session (`ARENATABLE` / `ARENAINDEX#` / `ARENAUSER` � see [Realtime Arena](/backend/subsystems/arena/))

- **Arena feedback (soak)** � post-game player survey (optional v1 soak)
  - pk: `ARENAFB#<userId>`
  - sk: `<metaGame>#<gameId>`
  - Ops: `scripts/dump-arena-feedback.mjs`, `scripts/purge-arena-feedback.mjs`

- **Tournament chat** � public log per tournament (survives archive)
  - pk: `TOURNAMENTCOMMENTS`
  - sk: `<tournamentid>`
  - `comments[]`: `{ comment, userId, moveNumber, timeStamp }` (Markdown rendered on the client)

- **Notes** � per-user notes on a game
  - pk: `NOTE`
  - sk: `<gameId>#<userid>`

## Users

- **Users** � profile, settings, challenge lists (dashboard via indexes below)
  - pk: `USER`
  - sk: `<userid>`
  - fields include `publicRivalries` (boolean, default false) � opt in to public rivalries table
  - `cleaned` (boolean, optional) � set by [dashboard cruft cleanup](/crons/dashboard-cruft-cleanup/) for inactive users; cleared on `me_dashboard` login
  - Full account removal (inactive ≥ 1 year, no game rows): [abandoned account deletion](/crons/abandoned-account-deletion/) deletes `USER` / `USERS` and Cognito (distinct from `cleaned`)
  - `dashboardMaintAt` (number, optional) � lease timestamp for per-user dashboard maintenance lock (`me_dashboard` prune/timeout sweep)
  - **Retired (Phase 5):** `games[]`, `gamesUpdate` � removed from all USER records in prod (Aug 2025)
  - **Vacation (correspondence):** optional `vacationQuotaYear`, `vacationPauseMsUsed` (ms charged in current UTC quota year), `vacationStartsAt`, `vacationEndsAt`, `vacationOpenEnded`, `vacationStintStartedAt`, `vacationClockStints` (list of ended `{ pauseStart, pauseEnd }` intervals credited against think time after a stint ends) � at most one live stint; see [Vacation mode](/backend/subsystems/vacation/)

- **Push subscriptions** � web push endpoints (one record per browser/device)
  - pk: `PUSH`
  - sk: `<userid>#<subscriptionKey>` (`subscriptionKey` = first 16 hex chars of SHA-256 of `payload.endpoint`)
  - fields: `payload`, `endpoint`, `updatedAt`
  - legacy: `sk: <userid>` (migrated on next `save_push` or removed on 404/410)

- **User list** � public directory (name, country, lastSeen, stars, bggid, optional `onVacation`; `about` fetched per profile via `player_about`)
  - pk: `USERS`
  - sk: `<userid>`
  - `about` � optional markdown bio (max 100KB UTF-8; no HTML or images; max 20 links). Not included in `user_names`; use public query `player_about`.
  - `onVacation` (boolean, optional) � mirrored from `USER` when a **live** vacation stint is active (`user_names` only); cleared when stint ends.
  - `USER` record also stores `aboutSaveDay` / `aboutSaveCount` for rate limiting (10 saves per user per UTC day across human `about` and bot `description` edits)
  - **Display name:** `USER.name` and `USERS.name` are kept in sync when a user changes name (`new_setting` with `attribute: name`). Names must be unique among current human `USERS` and `BOT` display names (trim + case-insensitive check on `new_profile` and `new_setting`). The play UI resolves **current** names by userid via open query `user_names`, which lists only humans with a non-empty `USERS.name` (completed `new_profile`).
  - **Snapshot names:** Fields such as `GAME.players[].name`, challenge `challenger` / `challengees`, feedback `authorName`, and representative-game `userName` store the name at write time and are **not** updated on rename (used for archives and for deriving past names in summarize).

- **Tags** � per-user game tags
  - pk: `TAG`
  - sk: `<userid>`

- **Private player notes** � per-user Markdown notes about other players (owner-only; not on public queries)
  - pk: `PLAYERNOTE#<ownerUserId>`
  - sk: `<subjectPlayerId>`
  - `note` � UTF-8 Markdown (max 2KB; images allowed; no raw HTML)

- **Customizations** � per-user, per-game UI settings (board colours, preferred colour, glyph map)
  - pk: `CUSTOMIZATION#<userid>`
  - sk: `<metaGame>`

**Retired (no longer written; purge with `scripts/purge-legacy-palettes.mjs`):**

- **Palettes** � legacy per-user named colour palettes (replaced by Customize)
  - pk: `PALETTES`
  - sk: `<userid>`

- **Playground saves** � per-user saved playground positions (unlimited slots)
  - pk: `PLAYGROUND#<userid>`
  - sk: `<uuid>`
  - fields: `id`, `name`, `metaGame`, `date` (epoch ms), `body` (JSON string; gzip-compressed when large)

**Retired (no longer written; purged from prod Aug 2025):**

- pk: `PLAYGROUND`, sk: `<userid>` � legacy single-slot sandbox

- **Player relations** � blocking (bidirectional)
  - pk: `PLAYER#<blockingPlayerId>`, sk: `BLOCKED#<blockedPlayerId>`
  - pk: `PLAYER#<blockedPlayerId>`, sk: `BLOCKEDBY#<blockingPlayerId>`
  - pk: `PLAYER#<userid>`, sk: `REPRESENTATIVE#<metaGame>#<gameid>` � per-user representative-game index (max 2 per metaGame)

- **Watched games** � spectator dashboard list (not a participant)
  - pk: `WATCHED#<userid>`, sk: `<gameid>`
  - summary fields mirror dashboard `Game` objects plus `addedAt`, `seen`, `lastChat`

- **Game watchers** � reverse index for fan-out on moves and chat
  - pk: `GAMEWATCHERS#<gameid>`, sk: `<userid>`

- **Highlighted games** � player page pins (participant only)
  - pk: `HIGHLIGHT#<userid>`, sk: `<metaGame>#<gameid>`
  - summary fields plus `addedAt` for display order

- **Representative games** � community recommendations per metaGame
  - pk: `REPRESENTATIVE#<metaGame>`, sk: `<userid>#<gameid>`
  - fields: `userId`, `userName`, `addedAt`, game summary fields

- **Recommendation impression events** � logged-in show/click/challenge telemetry for offline tuning (no live reads)
  - pk: `RECOMMENDS#<userid>`
  - sk: `<epochMs>#<random>`
  - fields: `event`, `batchId`, `surface`, `tier`, `expiresAt` (TTL, ~90 days), plus `metaGame`, `position`, `reasonType`, `gameIds`, `reasons` as applicable
  - no GSI; rate limit 50 events/user/UTC day

- **Game Move layout usage events** � append-only play-page layout telemetry (CLI export only; no live reads)
  - pk: `LAYOUTEVT#<userid>` or `LAYOUTEVT#anon#<sessionId>`
  - sk: `<serverTsMs>#<random>`
  - fields: `event`, `sessionId`, `layout`, `resolvedFrom`, `metaGame`, `ts`, `isLoggedIn`, optional `storedLayout`, `viewportWidth`, `userHash` (authed), `from` / `to` on `layout_switch`
  - no GSI; rate limit 100 events/user/UTC day (authed), 25/session/UTC day (anonymous)
  - ops ingest: `gamemove-layout/ingest/latest.json` (private ops S3, nightly `records` dump stream); CLI: `scripts/dump-gamemove-layout-events.mjs`; purge preview rows: `scripts/purge-layout-feedback-events.mjs` (`LAYOUTFB#*` retired)

- **In-app dashboard notifications** � per-user feed shown on `me_dashboard` (distinct from email/push)
  - pk: `NOTIFICATION#<userid>`
  - sk: `<epochMs>#<random>`
  - fields: `body` (typed JSON object), `expiresAt` (TTL seconds; 180 days on create, tightened to 30 days on first dashboard fetch)
  - no GSI
  - `body.type` values: `gameStart`, `gameEnd`, `ratingChange`, `challengeIssued`, `challengeDeclined`, `challengeRevoked`, `eventInvitation`, `ladderInvitation`, `tournamentInvitation`, `eventEnd`, `completedGameChat`, `tournamentChat`
  - `eventInvitation` is sent when an organizer saves the invite list on a moderated `ORGEVENT` (`event_update_invites`); not used for automated tournaments. Body includes `eventId`, `eventName`, `organizerId`, `organizerName`. Inspect rows with `scripts/dump-dashboard.mjs` `--include-notifications` (read-only; does not refresh TTL)
  - `eventEnd` is sent when an organizer closes an `ORGEVENT` (`event_close`, first close only). Body includes `eventId`, `eventName`, optional `winnerNames`. Email/push use `settings.all.notifications.eventEnd` (default on). In-app uses category `eventEnd`

- **Announcements** � site news ([subsystem doc](/backend/subsystems/announcements/))
  - pk: `ANNOUNCEMENT`, sk: `<id>` � canonical row (`title`, `body`, `status`, `publishedAt`, `attachmentKeys`, �)
  - pk: `ANNOUNCEMENT_PUBLISHED`, sk: `<paddedPublishedAt>#<id>` � published list index (newest first via `Query` + `ScanIndexForward: false`)
  - pk: `ANNOUNCEMENT`, sk: `REACTION#<emoji>#<userId>` � per-reaction rows (Phase 4)
  - Attachments: S3 bucket `ap-announcements-attachments-<stage>`

- **Public read rate limits** — ephemeral counters for `query` per-route throttles (no GSI)
  - pk: `RATELIMIT#public#<scope>#<hashedIp>` (`scope` e.g. `user_names`, `user_names_all`, `get_public_exploration`)
  - sk: UTC window bucket (`minute` …`Z`, `hour` `YYYY-MM-DDTHH`, `day` `YYYY-MM-DD`)
  - fields: `c` (count), `expiresAt` (TTL seconds — table TTL attribute)
  - one conditional `UpdateItem` per window per allowed request; excluded from live product reads

- **WebSocket connect rate limits** — per-IP counters at `$connect` authorizer (no GSI)
  - pk: `RATELIMIT#ws#ws_connect#<hashedIp>`
  - sk / fields: same window + `c` + `expiresAt` pattern as public read limits

- **Auth write rate limits** — per-user (`sub`) counters at `authQuery` (no GSI)
  - pk: `RATELIMIT#auth#<scope>#<hashedSub>` (`scope` e.g. `auth_write_global`, `auth_write_move`, `auth_write_exploration`)
  - sk / fields: same window + `c` + `expiresAt` pattern as public read limits

- **Competition invite anti-harassment** — per-pair / per-target / inbound counters (`lib/invites/harassmentLimits.ts`; not auth RPC scopes)
  - pk: `RATELIMIT#invite_abuse#h1#<hash>`, `…#pair#<hash>`, `…#inbound#<hash>`
  - sk: UTC day bucket `YYYY-MM-DD` for daily caps; `expiresAt` TTL on row

## Game lists

- **Current games by player** � per-player active game summaries (stream-maintained; Phase 3 reads from here)
  - pk: `CURRENTGAMES#<userid>`
  - sk: `<gameid>`
  - summary fields mirror dashboard `Game` objects (`id`, `metaGame`, `players`, `toMove`, `lastMoveTime`, `numMoves`, `gameStarted`, `gameEnded`, `winner`, `commented`, etc.)
  - optional **`gameEndKind`**: `normal` | `resign` | `timeout` | `abandoned` | `draw` (derived from completed engine state when the index row is written)
  - optional **`gameEndPlayer`**: 1-based seat for `resign` or `timeout`
  - optional **`eogReason`**: engine `{ type: "eog", reason }` code when `gameEndKind` is `normal` (localized on the client via apresults)

- **Recent completed games by player** � moved to **Retired** below

- **Completed games by metaGame** � summary rows for the completed-games page
  - pk: `COMPLETEDGAMES#<metaGame>`
  - sk: `<timestamp>#<gameid>`

- **Completed games by player** � one item per player per game
  - pk: `COMPLETEDGAMES#<userid>`
  - sk: `<timestamp>#<gameid>`

- **Completed games (global)** � site-wide summary index for recent-completions queries (stream-maintained; no historical backfill)
  - pk: `COMPLETEDGAMES`
  - sk: `<timestamp>#<gameid>` (`timestamp` = `lastMoveTime` epoch ms)
  - same summary fields as `COMPLETEDGAMES#<metaGame>` rows
  - `recent_completed_games` queries with `sk >= <sinceMs>` (lexicographic order matches time order for 13-digit epoch-ms prefixes)

**Retired (no longer written; purged from prod � zero rows remain):**

- pk: `RECENTCOMPLETED#<userid>`, sk: `<gameid>` � legacy completed-dashboard index; post-game chat uses `completedGameChat` notifications
- pk: `COMPLETEDGAMES#<metaGame>#<userid>`, sk: `<timestamp>#<gameid>` � legacy per-player-per-game index

## Exploration

- **Game exploration** � move tree for a game position entered by a user
  - pk: `GAMEEXPLORATION#<gameid>`
  - sk: `<userid>#<movenumber>`

## Ratings and meta games

- **Ratings (deprecated, purged)** � legacy realtime Elo leaderboard rows and `USER.ratings` maps; excised after batch Glicko migration. Prod verified clean 2026-12-14 (no `RATINGS#*` rows, no `USER.ratings`). Key shape if encountered on a restore: pk `RATINGS#<metaGame>`, sk `<userid>`.

- **Meta game counts** � aggregate stats (retired monolith; admin recount writes sharded items)
  - pk: `METAGAMES` / sk: `COUNTS` � **retired** (Phase 5); delete after verification

- **Meta game counts (sharded, authoritative)** � per-metaGame live counters; stream + inline app writes; `meta_games` reads and admin `update_meta_game_counts` write here
  - pk: `METAGAMES#<metaGame>`
  - sk: `COUNTS`
  - fields: `currentgames`, `completedgames`, `standingchallenges`, `stars`, `ratingsCount` (distinct rated players per meta game; sourced from `_summary-ratings.json` `playerCountsByUid` on recount and served by `meta_games`)

- **Per-user game overlay (Phase 5)** � per-user `seen` / `lastChat` on dashboard games; sole overlay store
  - pk: `USERGAME#<userid>`
  - sk: `<gameid>`

## Challenges

- **Standing challenges** � open challenges listed by game
  - pk: `STANDINGCHALLENGE#<metaGame>`
  - sk: `<challengeid>`

- **Direct challenges** � challenge details (`openSlots` = seats open to anyone; named invitees on `challengees`; optional `teachingMode` with `rated: false`)
  - pk: `CHALLENGE`
  - sk: `<challengeid>`

- **Fillable direct listing** � same `sk` as the direct challenge; `fillableDirect: true` when `openSlots > 0` (canonical row remains `CHALLENGE`)
  - pk: `STANDINGCHALLENGE#<metaGame>`
  - sk: `<challengeid>`

- **SDG-style standing requests** � standing requests for open challenges with a limit
  - pk: `REALSTANDING`
  - sk: `<userid>`

## Bots

- **Bot identity** � Cognito client linkage and owner
  - pk: `BOT`
  - sk: `<clientId>`

- **Bot display name reservation**
  - pk: `BOTNAME`
  - sk: `<normalizedName>`

## Automated tournaments

- **Tournaments** � signup or in-progress tournaments
  - pk: `TOURNAMENT`
  - sk: `<tournamentid>`

- **Tournament player** � player reference
  - pk: `TOURNAMENTPLAYER`
  - sk: `<tournamentid>#<division>#<playerid>`

- **Tournament by user** � sparse index of in-progress tournaments a user is assigned to (dashboard / `me_dashboard`)
  - pk: `TOURNAMENTBYUSER#<userid>`
  - sk: `<tournamentid>`
  - optional: `division`, `metaGame`

- **Tournament game** � game reference
  - pk: `TOURNAMENTGAME`
  - sk: `<tournamentid>#<division>#<gameid>`

- **Completed tournaments**
  - pk: `COMPLETEDTOURNAMENT`
  - sk: `<metaGame>#<tournamentid>`

- **Tournament chat**
  - pk: `TOURNAMENTCOMMENTS`
  - sk: `<tournamentid>`

- **Tournament counter** � per metaGame + variants combination (`variants` is a sorted, pipe-delimited variant list)
  - pk: `TOURNAMENTSCOUNTER`
  - sk: `<metaGame>#<variants>` (single-leg) or `�#2` (two-leg `matchLegs`)
  - fields: `counter`, `over`

## Ladders (continuous delta)

- **Ladder** � one canonical board per meta + variants series
  - pk: `LADDER`
  - sk: `<ladderId>`
  - `metaGame`, `variants`, `status` (`forming` | `active` | `suspended`), `activeMemberCount`, `activeMemberIds`, … (platform tuning in code; legacy rows may still carry a `tuning` map until stripped)

- **Ladder series registry** � maps tournament-style series key ? `ladderId`
  - pk: `LADDERSERIES`
  - sk: `<metaGame>#<variants>` (same as single-leg `TOURNAMENTSCOUNTER` sk via `tournamentSeriesCounterSk`)

- **Ladder member**
  - pk: `LADDERPLAYER`
  - sk: `<ladderId>#<userid>`
  - `points`, `membershipStatus` (`active` | `left`), join seed snapshot, `activeLadderGameCount`, `lastDecayAt` (ms; last daily decay application), �

- **Per-user ladder index** (dashboard)
  - pk: `LADDERBYUSER#<userid>`
  - sk: `<ladderId>`

- **Ladder game link**
  - pk: `LADDERGAME`
  - sk: `<ladderId>#<gameid>`
  - `settled`, `settledAt` after decisive end
  - **Outcome snapshot** (written at settlement; used by `get_ladder_activity` — no `GAME` replay on read): `outcome` (`win` \| `draw`), `playerIds`, `playerNames`, `winnerSeat`, `winnerId`, `loserId`, decisive `winnerPointsBefore` / `loserPointsBefore` / `winnerGain` / `loserLoss`, `upset`, rank before/after for winner and loser, optional `gameEndKind`

- **Pool waiters**
  - pk: `LADDERPOOL`
  - sk: `<ladderId>#<userid>`

- **Rematch cooldown** (last rated ladder pairing between two members)
  - pk: `LADDERPAIR`
  - sk: `<ladderId>#<useridLo>#<useridHi>` (sorted user ids)
  - `lastPlayedAt`

- **Ladder hub chat**
  - pk: `LADDERCOMMENTS`
  - sk: `<ladderId>`
  - `comments[]`

`CHALLENGE` rows may include `ladderId` (and optional `reachOverride: nearest_anyway`). `GAME` rows may include `ladderId` (rated ladder games), `tournament`, or `event`. `CURRENTGAMES#` summaries project `ladderId`, `tournament`, and `event` when present.

## Organized events

- **Events** � organizer-run event details
  - pk: `ORGEVENT`
  - sk: `<eventid>`

- **Event players**
  - pk: `ORGEVENTPLAYER`
  - sk: `<eventid>#<playerid>`

- **Event games**
  - pk: `ORGEVENTGAME`
  - sk: `<eventid>#<gameid>`

## WebSockets

- **WebSocket connections** � active API Gateway connection registry
  - pk: `wsConnections`
  - sk: `<connectionId>`
  - `userId`, `invisible`, `endpoint` � connection owner and API GW endpoint URL
  - `watchingGames` � string set of `metaGame#gameId` keys the client wants game events for
  - `wantsPresence` � boolean, default true; receive presence snapshot/delta messages
  - `watchVersion` � `1` when the client uses targeted game watch (enables strict filtering)
  - `ttl` � Unix epoch expiry (24h; refreshed on subscribe and `watchGames`)

- **WebSocket presence sequence** � monotonic counter for presence deltas
  - pk: `wsMeta`
  - sk: `presenceSeq`
  - `seq` � incremented on each debounced presence delta broadcast

## Feedback (separate table)

In-app bugs, feature ideas, and game wishlist use table `abstract-play-feedback-{stage}` (not the main game table).

- **Post meta** � full post record
  - pk: `POST#{id}`
  - sk: `META`
  - GSI `ByKind`: `gsi1pk` = `KIND#{kind}`, `gsi1sk` = `VOTES#�` / `RECENT#�` / `UPDATED#�` on companion `LIST#*` rows
  - GSI `ByStatus`: `gsi2pk` = `STATUS#{kind}#{status}`, `gsi2sk` = createdAt (admin triage, Phase 3+)

- **List index rows** � sparse GSI projections for board sort orders
  - pk: `POST#{id}`
  - sk: `LIST#VOTES` \| `LIST#RECENT` \| `LIST#UPDATED`

- **Comments** � pk: `POST#{id}`, sk: `COMMENT#{ts}#{commentId}`

- **Votes** � pk: `POST#{id}`, sk: `VOTE#{userId}`

- **Subscriptions** � pk: `POST#{id}`, sk: `SUB#{userId}`

- **User index** � pk: `USER#{userId}`, sk: `POST#{kind}#{createdAt}#{id}`

- **Tag vocabulary** � pk: `CONFIG#FEEDBACK`, sk: `TAGVOCAB` � ordered `{ id, kinds }[]` for bug/feature topic tags

Post `META` and `LIST#*` rows may include `tags` (string slugs). `META` may include `suggestedTags` (submitter suggestions; admin-only on get).

Attachments: S3 bucket `ap-feedback-attachments-{stage}`, keys under `staging/{userId}/` (presign upload in Phase 2).

## Related docs

- [Games and moves](/backend/subsystems/games-and-moves/)
- [Challenges](/backend/subsystems/challenges/)
- [Tournaments](/backend/subsystems/tournaments/)
- [Events](/backend/subsystems/events/)
- [Bots](/backend/subsystems/bots/)
- [WebSockets](/backend/subsystems/websockets/)
- [Player blocking](/backend/subsystems/player-blocking/)
- [Recommendations](/backend/subsystems/recommendations/) � impression event storage
