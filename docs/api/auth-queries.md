# Auth queries

Handler: `module.exports.authQuery` � requires Cognito user JWT.

POST body: `{ "query": "<name>", "pars": { ... } }`

The authenticated user id is `cognitoPoolClaims.sub`.

## Profile and dashboard

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `me_profile` | Site-wide profile for navbar, settings, and game renderer: settings, bots, tags, `activeGames` (`CURRENTGAMES#` keys only), `vacation` quota/stint snapshot. No dashboard maintenance, challenges, or `lastSeen` writes. | � |
| `me_dashboard` | Dashboard tables: active `games` (with `clockDisplayServerTime` and per on-clock player `effectiveRemainingMs` / `clockPaused`), `currentTournaments`, `notifications`, challenges, timeout sweep. Includes `vacation` snapshot. Clears `USER.cleaned` when set by abandoned-account cron. Does not refresh notification seen state. No `lastSeen` writes. | `vars`, `update` (legacy; reserved) |
| `next_game` | Next game id in user's list | � |
| `my_settings` | **Deprecated** � minimal id/name/email/language; use `me_profile` instead | � |
| `new_setting` | Update name, language, country, bggid, about | `attribute`, `value`. For `name`, value must be unique among current human and bot display names (trim + case-insensitive). |
| `new_profile` | Bulk profile update | profile fields |
| `set_lastSeen` | Update last-seen timestamp (active dashboard game or watched game) | `gameId`, optional `interval` |
| `dismiss_notification` | Remove an in-app dashboard notification (deleted from DynamoDB) | `sk` |
| `dismiss_all_notifications` | Remove all in-app notifications for the user | � |
| `list_notifications` | List in-app notifications for the navbar bell (does not mark seen) | � |
| `mark_notifications_seen` | Mark notifications as read (shortens TTL; retained until dismissed) | optional `sks` (array); omit to mark all **new** items |
| `toggle_star` | Favorite a metaGame | `metaGame` |

**`me_dashboard.currentTournaments`:** array of in-progress automated tournaments the user is assigned to (from `TOURNAMENTBYUSER#` index, filtered to `started` and not `dateEnded`). Each item: `{ id, metaGame, variants, number, matchLegs, dateStarted, divisions, players }` where `players` lists user ids with a `division` on their `TOURNAMENTPLAYER` row (same rule as `/tournaments/current` with registered-only). Empty array when none.

**`me_dashboard.notifications`:** array of `{ sk, createdAt, body, status }` items where `status` is `new` or `read` (see [Notifications � In-app dashboard feed](/backend/subsystems/notifications/)). Omitted from `me_profile`. Use `list_notifications` for navbar bootstrap and `mark_notifications_seen` when the user opens the bell panel.

## Vacation (correspondence clock pause)

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `schedule_vacation` | Start now or schedule a pause stint | `startsAt` (ms or ISO-8601), `openEnded` (boolean), optional `endsAt` when not open-ended |
| `update_vacation` | Change a future scheduled stint or adjust fixed end before it passes | optional `startsAt`, `openEnded`, `endsAt` (`null` when switching to open-ended) |
| `stop_vacation` | Cancel before start (no charge) or end active stint (charges exact pause ms to UTC-year quota) | � |

Success body: `{ vacation: VacationSnapshot }` � quota remaining, active/scheduled flags, stint times. Validation failures return **400** with `{ message: "<code>" }` (`vacation_stint_active`, `vacation_no_quota`, `vacation_invalid_range`, etc.). See [Vacation mode](/backend/subsystems/vacation/).

## Watch, highlight, and representative games

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `watch_game` | Spectate a game (non-participant) | `metaGame`, `id` |
| `unwatch_game` | Stop spectating | `metaGame`, `id` |
| `highlight_game` | Pin a participated game on player page | `metaGame`, `id` |
| `unhighlight_game` | Remove highlight | `metaGame`, `id` |
| `recommend_game` | Recommend completed game for metaGame (max 2 per metaGame) | `metaGame`, `id` |
| `unrecommend_game` | Remove recommendation | `metaGame`, `id` |
| `log_recommendation_event` | Log game-recommendation impression event (show/click/challenge) | `event`, `batchId`, `surface`, `tier`, plus event-specific fields |
| `log_gamemove_layout_event` | Log Game Move layout usage event (`session_start`, `layout_switch`) | `event`, `sessionId`, `layout`, `resolvedFrom`, `metaGame`, plus event-specific fields |

See [Recommendations](/backend/subsystems/recommendations/) for recommendation event schemas and DynamoDB layout.

See [Game Move layout analytics](/backend/subsystems/game-move-layout-analytics/) for layout event schemas.

Mutations return the updated list (`watchedGames`, `highlights`, or `representatives`) on success.

## Feedback (bugs, ideas, wishlist)

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `feedback_presign_upload` | Presigned S3 PUT for feedback attachments | `filename`, `contentType`, `contentLength` (png/jpeg/webp/svg, text/plain, text/markdown, application/json; max 5 MB). Returns `{ uploadUrl, key, headers }`. |
| `feedback_create` | Create a post | `kind`, `title`, optional `body`, `gameUrl`, `attachmentKeys`, `context` (bugs), optional `tags` (bug/feature, =3 slugs from vocab), optional `suggestedTags` (=2 strings). Bug screenshots optional (=3 when provided). Returns `{ id }`. |
| `feedback_get` | Single post (auth adds `subscribed`, `userVoted`) | `id` |
| `feedback_vote` | Toggle vote | `id`, `vote` (boolean). Returns `{ voteCount, effectiveVotes, voted }`. |
| `feedback_comment` | Add comment | `id`, `body` and/or `attachmentKeys` (bugs/features only, =3 images), optional `subscribe` (default `true`). Allowed on terminal posts until archived. Returns `{ commentId }`. |
| `feedback_set_status` | Admin status change | `id`, `status`. Sets `terminalAt` when moving to a terminal status; removes it when reopening to a non-terminal status. Notifies author and subscribers. |
| `feedback_subscribe` | Watch/unwatch | `id`, `subscribe` (boolean). Returns `{ subscribed }`. |
| `feedback_reclassify` | Admin reclassify bug ? feature | `id`. Open ? `open`; triaged ? `under_review`; monitoring ? `planned`. Terminal bugs rejected. Returns `{ id, kind, status }`. |
| `feedback_update` | Edit title/body/tags/cover | `id`, optional `title`, `body`, `attachmentKeys`, `tags`, `suggestedTags` (at least one field). Author or admin for title/body/tags on non-terminal posts. **Wishlist cover:** any signed-in user may set `attachmentKeys` when the entry has no cover; only admins may replace an existing cover (attachment-only, no other field changes). Writes `EDIT#` audit rows when title/body change. |
| `feedback_set_admin_fields` | Admin triage fields | `id`, optional `effort`, `priority`, `tags` (bug/feature, works on terminal posts), `clearSuggestedTags`, `reviewerIds`, `wishlistCategory`, `wishlistCategoryNote`. |
| `feedback_tag_vocab` | Tag vocabulary for boards | Returns `{ tags: [{ id, kinds }] }`. |
| `feedback_set_tag_vocab` | Admin replace tag vocabulary | `tags`: non-empty array of `{ id, kinds }`. |
| `feedback_mine` | List caller's feedback activity | optional `scope` (`submitted` default, `voted`, `watched`), `kind`, `limit`, `cursor`. Items include `userVoted` and `subscribed`. Returns `{ items, nextCursor? }`. |
| `feedback_admin_list` | Admin dashboard list | `kind`, optional `status`, `effort`, `priority`, `needsResponse`, `limit`, `cursor`. Returns `{ items, nextCursor? }` with `needsResponse` per item. |
| `feedback_delete` | Admin delete wishlist entry | `id`, `reason` (required). Permanently removes the post and notifies watchers. Wishlist only. Returns `{ id }`. |
| `feedback_merge` | Admin merge duplicate wishlist entries | `survivorId`, `duplicateId`. Moves comments/votes to survivor and deletes duplicate. |
| `feedback_hold_retention` | Admin retention hold (skip auto-archive) | `id`, `hold` (boolean). Returns `{ retentionHold }`. |

Data lives in DynamoDB table `abstract-play-feedback-{stage}` (not the main `abstract-play` table).

## Announcements (admin)

Requires `USER.admin === true`. Records live in the main `abstract-play` table (`pk=ANNOUNCEMENT`).

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `announcement_save` | Create or update draft; edit published body (no fan-out) | optional `id`, `title`, `body`, `attachmentKeys`, `adminNote`. Returns `{ id, status, updatedAt }`. |
| `announcements_admin_list` | List all announcements | optional `status`, `limit`, `cursor`. Returns `{ items, nextCursor? }`. |
| `announcement_get` | Load one item | `id`. Admins see drafts; non-admins get published only (same as open API). |
| `announcement_presign_upload` | Presigned S3 PUT for images | `announcementId`, `filename`, `contentType`, `contentLength` (png/jpeg/webp, max 5 MB). Returns `{ uploadUrl, key, headers }`. |
| `announcement_publish` | First publish (draft ? published) | `id`. **403** `announcements_publish_disabled_on_dev` when `WEBSOCKET_STAGE=dev`. Fan-out: Discord webhook (if configured), `news.rss` upload, email/push for users with `notifications.announcements` enabled. |
| `announcement_retract` | Hide published post from site/RSS | `id`. **403** `announcements_retract_disabled_on_dev` on dev. Sets `status: retracted` and removes published index row. |
| `announcements_mark_read` | Bump read cursor | optional `readAt` (ms). Sets `settings.all.announcementsLastReadAt`. |
| `announcement_react` | Toggle allowlisted emoji on published post | `id`, `emoji`. Returns `{ id, reactionCounts, myReactions }`. |
| `announcement_reactions_mine` | Highlight state for list | `ids: string[]`. Returns `{ byAnnouncementId }`. |

Public read: open `announcements_list` / `announcement_get` (published only).

Nightly jobs (crons stack): `feedback-archive` and `feedback-attachment-cleanup` Lambdas � same logic as `npm run feedback-archive` / `npm run feedback-attachment-cleanup` at repo root ([`utils/feedback-archive.ts`](../../utils/feedback-archive.ts), [`utils/feedback-attachment-cleanup.ts`](../../utils/feedback-attachment-cleanup.ts)). Archive snapshots terminal posts to S3, writes `HISTORY#` rows, sets `archivedAt` and `expiresAt` TTL on live rows; cleanup deletes `{postId}/` screenshot objects after purge and sweeps stale `staging/` uploads; keeps `archive/{postId}.json` snapshots.

## Push, tags, customizations

Per-user board colours and preferred colour are configured via **Customize** (`save_customization` / `delete_customization`). Legacy named palettes (`save_palettes`, `settings.color`, `me_profile.palettes`) are retired.

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `set_push` | User push preference; `{ state: false }` removes **all** device subscriptions | `state` (boolean) |
| `set_public_rivalries` | Opt in to public rivalries table (both players must opt in for a pair to be named) | `state` (boolean) |
| `save_push` | Register or refresh **this device** | `payload` (Web Push subscription object) |
| `delete_push` | Remove **this device** subscription | `endpoint` (subscription URL) |
| `save_tags` | Save game tags | `payload` (tag lists) |
| `save_customization` | Per-game UI customization | `metaGame`, settings |
| `delete_customization` | Remove customization | `metaGame` |
| `update_standing` | SDG-style standing challenge preferences | `entries` |
| `update_user_settings` | User settings blob | `settings` (full object). Optional `settings.all.profile.avatar`: `{ style, seed }` � style must be one of the allowlisted DiceBear style ids; seed is 1�64 chars (`A�Z`, `a�z`, `0�9`, `_`, `-`). Invalid avatar returns **400**. When avatar is saved, `avatarStyle` / `avatarSeed` are mirrored on both the `USER` and public `USERS` records (the `user_names` query reads `USERS`); when avatar is removed or reset to default (key omitted), those mirror fields are removed from both. Optional `settings.all.noDirectChallenges` (boolean): when `true`, incoming direct challenges are auto-declined with a system note; open challenges are unchanged. |

## Player blocking

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `block_player` | Block a player | `playerId` |
| `unblock_player` | Unblock a player | `playerId` |
| `get_player_note` | Read your private note about a player | `subjectId` � returns `{ note: string \| null }`; only the authenticated owner can read |
| `update_player_note` | Save or clear your private note about a player | `subjectId`, optional `note` (omit or empty to delete). Markdown, 2KB UTF-8 max; images allowed. Returns `{ note, playerNoteSubjects }` |

`me_profile` / `me_dashboard` include `playerNoteSubjects` (subject user ids only, no note text) for UI highlights.

See [Player blocking](/backend/subsystems/player-blocking/).

## Challenges and games

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `new_challenge` | Issue direct or standing challenge | `FullChallenge` fields; optional `teachingMode` (2P, non-simultaneous, no bots � forces `rated: false`); optional `startPosition: { state }` (2P direct or standing � forces teaching mode, stores payload on `CHALLENGEPOSITION`, sets `hasStartPosition` on challenge) |
| `get_challenge_position_preview` | Start position for a pending challenge | `id`, `metaGame` � direct: participants only; open standing: any signed-in user |
| `open_challenge_counts` | Joinable open-challenge counts for matchmaking UI | `metaGame`; optional `numPlayers`, `variants` — excludes requester’s own listings and blocked issuers; `variantCount` matches seat count + variant combo |
| `challenge_revoke` | Cancel a challenge | `id`, `metaGame`, `standing`, `comment` |
| `challenge_response` | Accept or decline | `response`, `id`, `standing`, `metaGame`, `comment` |
| `start_solo_game` | Start a 1-player solo run (`rated: false`; optional `challengeSeed`, server assigns if omitted) | `metaGame`, optional `variants`, `challengeSeed`, clock fields |
| `standing_challenges` | Open challenges (filters blocked issuers) | `metaGame` |
| `all_standing_challenges` | All open standing challenges site-wide (filters blocked issuers) | � |
| `submit_move` | Play a move | `metaGame`, `id`, `move`, … |
| `submit_arena_move` | Play a move on a live **arena** game (`playMode: 'arena'`) | `metaGame`, `id`, `move`, `cbit` (`0`) |
| `create_arena_dev_game` | **Dev only** — start unrated arena game without table flow | `metaGame`, `arenaTcId`, `opponentId` |
| `timeloss` | Report time loss | game ids |
| `abandoned` | Mark game abandoned | game ids |
| `invoke_pie` | Pie rule: reverse player order (not available when `teachingMode` on game) | game ids |
| `teaching_grant_undo` | Teaching mode: grantor offers opponent review of last ply | `metaGame`, `id`, `cbit` (`0`) |
| `teaching_keep_move` | Teaching mode: reviewer keeps the move | `metaGame`, `id`, `cbit` (`0`) |
| `teaching_undo_move` | Teaching mode: reviewer undoes to ply-start snapshot | `metaGame`, `id`, `cbit` (`0`) |
| `get_game` | Game with user context and `watchCount`; active games include `clockDisplayServerTime` and per on-clock player `effectiveRemainingMs` / `clockPaused` | `metaGame`, `id`, `cbit` |
| `update_game_settings` | Per-game settings | game + settings |
| `update_note` | User note on a game | `gameId`, note text |
| `update_commented` | Mark comments seen | game ids |
| `submit_comment` | Game chat message | `gameId`, comment |
| `set_game_state` | Admin: replace game state | game id, state (admin only) |
| `mark_published` | Publish exploration | exploration ids |

## Explorations and playground

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `save_exploration` | Save exploration branch | game + move tree |
| `get_exploration` | Load exploration | game, user, move |
| `get_private_exploration` | Private exploration | game, user, move |
| `list_playground_saves` | List user's playground saves (metadata only) | � |
| `get_playground_save` | Load one playground save | `id` |
| `create_playground_save` | Create playground save | `name`, `metaGame`, `date`, `body` |
| `save_playground_save` | Overwrite playground save | `id`, `name`, `metaGame`, `date`, `body` |
| `delete_playground_save` | Delete playground save | `id` |

## Tournaments

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `new_tournament` | Create automated tournament (meta game must support `playercount: 2`) | `metaGame`, `variants`, optional `matchLegs` (`1` default, `2` = two games per pairing with alternating seats) |
| `join_tournament` | Enter tournament (same 2-player requirement) | `id` |
| `withdraw_tournament` | Leave tournament | `id` |
| `end_tournament` | End tournament | `id` |
| `submit_tournament_comment` | Tournament chat message (participants and admins) | `tournamentid`, `comment`, optional `metaGame` for archived lookup |
| `invite_to_tournament` | In-app invite to open signup for the series (enrolled participants) | `id` (page tournament id), `inviteeId`; harassment limits return **409** with `inviteLimitCode`, `message`, `nextInviteAt` |

## Ladders

Player-created correspondence **rank** ladders (one canonical ladder per meta + variants series). See [Correspondence rank ladders](/backend/subsystems/ladders/) and [Database schema](/backend/database-schema/) (Ladders section).

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `new_ladder` | Create ladder in `forming` and join as first member (2-player meta only; duplicate series ? **409** with `existingLadderId`, `seriesKey`) | `metaGame`, `variants` |
| `join_ladder` | Join or rejoin after `left` | `ladderId` |
| `leave_ladder` | Soft leave (blocked while `activeLadderGameCount > 0`) | `ladderId` |
| `get_ladder` | Leaderboard, **`comments`**, **`matchmaking`** (`rankMode: ogs`, `rankReach` when viewer has rank), board rows include **`canChallenge`**; plus auth **`viewer`** (`rank`, defense counters) | `ladderId` |
| `get_ladder_activity` | Active ladder games (`toCurrentSummary` rows) plus last 30d settled outcomes from `LADDERGAME` snapshots and **`membershipEvents`**; public `query` + auth | `ladderId` |
| `new_ladder_challenge` | Challenge opponent; **auto-starts** rated game when eligible | `ladderId`, `opponentId`, optional `comment` |
| `submit_ladder_comment` | Ladder hub chat (active members) | `ladderId`, `comment` |
| `invite_to_ladder` | In-app invite to join ladder (active members) | `ladderId`, `inviteeId`; harassment **409** as `invite_to_tournament` |

`me_dashboard` adds **`ladderMemberships`** (active only; each row includes `ladderId`, `displayName`, `metaGame`, `variants`, **`rank`** (same source as `get_ladder.viewer.rank`), `activeLadderGameCount`, `ladderStatus`), **`currentLadderGames`**, and **`ladderId`**, **`tournament`**, and **`event`** on each active game row when set on the game.

## Realtime arena (tables)

Lobby tables (2-player Fischer clocks). **`GAME.id = tableId`** when play starts. Arena games are excluded from `me_dashboard`. Public **`list_arena_tables`** on the unauthenticated `query` endpoint.

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `create_arena_table` | Host a table | `metaGame`, `arenaTcId`, optional `variants`, `open` (default true), `inviteUserId` when closed |
| `join_arena_table` | Take seat 2 (open or invited) | `tableId` |
| `leave_arena_table` | Leave lobby (host cancel abandons) | `tableId` |
| `cancel_arena_table` | Host abandon before launch | `tableId` |
| `get_arena_table` | Lobby state + `viewer` | `tableId` |
| `get_my_arena_table` | Caller's seated table from `ARENAUSER`, or `{ table: null }` | — |
| `set_arena_ready` | Ready toggle; launches when both ready | `tableId`, `ready` |
| `arena_play_ready` | Player ping after play board rendered; starts 3s countdown when both seated players have pinged | `metaGame`, `id` (game id = table id) |
| `arena_play_stand_down` | Remove caller's play-ready ping during launch sync (leave play page or disconnect); clears countdown if armed but Fischer not live | `metaGame`, `id` |
| `abort_arena_launch_sync` | Either seated player rolls back half-started launch to lobby (no moves, competitive clock not live); deletes `#0#` game, table `seated`, both unready | `tableId` |
| `propose_arena_seat_swap` | Request swap (clears ready) | `tableId` |
| `accept_arena_seat_swap` | Accept swap (clears ready) | `tableId` |
| `reject_arena_seat_swap` | Decline a pending swap offer | `tableId` |
| `submit_arena_feedback` | Post-game soak survey (players, after end; idempotent) | `metaGame`, `gameId`, Likert 1–5, `unfairFlag`, `queueAgain`, optional `comment` |

Pre-launch chat uses **`submit_comment`** with `id = tableId` (same `GAMECOMMENTS` row as the live game). Spectators may kibitz before launch and after arena game end; during live play only seated players may chat.

## Organizer events

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `event_create` | Create event | event fields |
| `event_delete` | Delete event | `id` |
| `event_publish` | Publish event | `id` |
| `event_register` | Register player | `id` |
| `event_withdraw` | Withdraw player | `id` |
| `event_update_start` | Update start time | `id`, start |
| `event_update_name` | Rename event | `id`, name |
| `event_update_desc` | Update description | `id`, desc |
| `event_update_invites` | Update invite/block lists for a moderated event; newly added invitees receive an in-app `eventInvitation` notification | `eventid`, `invited`, `blocked` |
| `event_update_result` | Record result | `id`, result |
| `event_update_divisions` | Update divisions | `id`, divisions |
| `event_create_games` | Create linked games | `id` |
| `event_close` | Close event; notifies registered players (`eventEnd` in-app, email/push when enabled) | `eventid`, `winner` |

## Bots (owner)

| Query | Aliases | Purpose | Key `pars` |
|-------|---------|---------|------------|
| `create_bot` | `createBot` | Register a bot | name, endpoint URL, � |
| `update_bot` | `updateBot` | Update bot config | `clientId`, fields |
| `delete_bot` | `deleteBot` | Delete bot | `clientId` |
| `begin_bot_secret_rotation` | `beginBotSecretRotation` | Start secret rotation | `clientId` |
| `finalize_bot_secret_rotation` | `finalizeBotSecretRotation` | Complete rotation | `clientId`, secret |
| `ping_bot` | � | Health check bot endpoint | `clientId` |
| `test_bot_status` | � | Dev test bot status | � |
| `update_test_bot` | � | Dev test bot config | fields |

## Admin and maintenance

Post�Phase 5 the dashboard is **index-only** (`CURRENTGAMES#`, `USERGAME#`). Legacy `USER.games[]` and `RECENTCOMPLETED#` are retired.

### Still supported (authQuery)

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `update_meta_game_counts` | Recompute sharded `METAGAMES#<metaGame>/COUNTS` from live queries | � |
| `delete_games` | Hard-delete game records and all related dashboard / spectator / exploration rows | `metaGame`, `cbit` (`0` active / `1` completed), `gameids` (comma-separated) |
| `admin_set_game_rating_exclusions` | Set `players[].skipRating` on a completed rated game (asymmetric rating opt-out) | `metaGame`, `gameId`, `userIds` (array or comma-separated); optional `clear: true` to remove flags |
| `set_game_state` | Replace in-progress game state (`GAME` only; stream refreshes `CURRENTGAMES#`) | `id`, `metaGame`, `newState` |
| `test_push` | Send test push notification | � |
| `test_async` | Async test hook | varies |

`delete_games` removes, per game id:

- `GAME`, `NOTE`, `GAMECOMMENTS`, exploration branches
- `CURRENTGAMES#` / `USERGAME#` for human participants (stream projector also deletes legacy `RECENTCOMPLETED#` on game remove)
- `WATCHED#` / `GAMEWATCHERS#`, participant `HIGHLIGHT#`, `REPRESENTATIVE#` / `PLAYER#` recommendation rows
- Sharded meta counts (`currentgames` for active deletes; completed deletes rely on the stream projector for `completedgames` after `GAME` removal)

If `cbit` does not match the stored game, the handler tries the other completion bit automatically.

### Retired � returns `{ deprecated: true, useInstead: ... }`

Do **not** run these from the admin UI; use the replacement instead.

| Query | Replacement |
|-------|-------------|
| `me` | `me_profile` (site-wide bootstrap) and `me_dashboard` (`/me` page). `size: small` is not supported. |
| `fix_games` | `scripts/verify-dashboard-index.mjs` then `scripts/dashboard-index-maintenance.mjs --step purge-usergame-orphans --user-id <cognitoSub>` |
| `purge_retired_completed_games` | One-time purge complete (no retired rows remain) |
| `onetime_fix` | No replacement (legacy `USERS` directory sync) |

### Local scripts (not authQuery)

| Task | Command |
|------|---------|
| Dashboard health check | `node scripts/verify-dashboard-index.mjs --stage prod [--verbose] <userId>�` |
| Purge legacy `RECENTCOMPLETED#` (if rows reappear) | `node scripts/dashboard-index-maintenance.mjs --stage prod --step purge-all-recent-completed [--user-id <id>]` |
| Purge `USERGAME#` orphans | `node scripts/dashboard-index-maintenance.mjs --stage prod --step purge-usergame-orphans [--user-id <id>]` |

```bash
# Example dashboard repair for one user
node scripts/verify-dashboard-index.mjs --stage prod --verbose <cognitoSub>
node scripts/dashboard-index-maintenance.mjs --stage prod --step purge-usergame-orphans --user-id <cognitoSub>
node scripts/verify-dashboard-index.mjs --stage prod <cognitoSub>
```

## Related

- [API overview](/backend/api/overview/)
- [Public queries](/backend/api/public-queries/)
- [Subsystem docs](/backend/subsystems/challenges/)
