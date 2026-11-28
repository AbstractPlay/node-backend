# Public queries

Handler: `module.exports.query` — no authentication required.

POST body: `{ "query": "<name>", "pars": { ... } }`

## Users and meta

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `user_names` | Player and bot directory for challenges (no `about` field; use `player_about`). Omits humans who have not completed registration (no `USERS.name`). By default omits humans with no `lastSeen` in the past 30 days (same window as green/yellow activity markers); all bots are always included. Humans may include `onVacation: true` during a live vacation stint. | optional `all` (boolean) — when true, returns every registered human (legacy full directory) |
| `player_highlights` | Highlighted games for a player page | `userId` |
| `player_about` | Player or bot bio (`about` / `description`) and optional `vacation` object (stint times, open-ended quota remaining) | `userId` |
| `meta_games` | Meta game counts and stats | — |

## Games

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `games` | Active games for a metaGame (`type=current` uses `GAME` row summaries, not full state) | `metaGame`, `type` (`current` \| `completed`) |
| `recent_completed_games` | Completed games site-wide in the last N days (default 7, max 30; global `COMPLETEDGAMES` index) | `days` (optional) — returns `{ items }` for the full in-window list |
| `representative_games` | Community-recommended completed games | `metaGame` |
| `get_game` | Full game record with `watchCount` | `metaGame`, `id`, `cbit` |
| `get_public_exploration` | Published exploration tree | `gameid`, `userid`, `movenumber` |

## Challenges

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `challenge_details` | Single challenge record | `id` |
| `standing_challenges` | Open challenges for a metaGame (unfiltered) | `metaGame` |
| `all_standing_challenges` | All open standing challenges site-wide (unfiltered) | — |

Logged-in clients should use the auth `standing_challenges` or `all_standing_challenges` query instead so blocked players' challenges are hidden.

## Tournaments

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `get_tournaments` | Active automated tournaments | — |
| `get_old_tournaments` | Tournament history (archived plus the latest completed round still on `TOURNAMENT`) | `metaGame` |
| `get_tournament` | Single tournament (includes `comments` chat log) | `tournamentid`, `metaGame`, optional `isArchived`, `gameId` — archived rows use `isArchived=true` or `metaGame` with a single `COMPLETEDTOURNAMENT` Get (id-only links are not supported after archive) |
| `archive_tournaments` | Scheduler: archive completed tournaments | — |

## Ladders

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `get_ladders` | List player-created ladders | optional `metaGame`, `status` (`forming` \| `active` \| `suspended`) |
| `get_ladder` | Leaderboard (`board` = active members), ladder metadata, computed `displayName` | `ladderId` |
| `get_ladder_activity` | Active ladder games plus last 30 days of settled outcomes (from `LADDERGAME` snapshots) | `ladderId` |

Authenticated clients may call auth `get_ladder` for the same ladder with a **`viewer`** block (membership and points when not on the public board). `get_ladder_activity` is the same on public `query` and auth (rate-limited on public reads).

## Events

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `get_events` | List organizer events | — |
| `get_event` | Single event | `id` |

## Telemetry

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `log_gamemove_layout_event` | Anonymous Game Move layout usage event | `event`, `sessionId`, `layout`, `resolvedFrom`, `metaGame`, plus event-specific fields |

Logged-in clients should use the auth `log_gamemove_layout_event` query instead (higher server rate limit; `userHash` stored).

See [Game Move layout analytics](/backend/subsystems/game-move-layout-analytics/).

## Feedback (bugs, ideas, wishlist)

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `feedback_list` | Public board listing | `kind` (`bug` \| `feature` \| `wishlist`), optional `sort` (`votes` \| `recent` \| `updated`, default `votes`), optional `closedOnly` (`true` lists terminal, not-yet-archived items only), `limit`, `cursor` |
| `feedback_tag_vocab` | Tag slugs for bug/feature boards | Returns `{ tags: [{ id, kinds }] }` |
| `feedback_get` | Single post with comments and presigned attachment URLs | `id` |
| `feedback_history_list` | Archived summaries for a kind | `kind` (`bug` \| `feature` \| `wishlist`), optional `limit`, `cursor` |

Returns `{ items, nextCursor? }` for list; `{ post, comments, attachmentUrls, archived? }` for get when live rows still exist. After TTL purge, get returns `{ archived: true, purged: true, summary }` with no comments. By default, terminal items are excluded from `feedback_list`; pass `closedOnly: true` to list terminal posts that are not yet archived. Archived summaries appear in `feedback_history_list`.

## Announcements (site news)

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `announcements_list` | Published announcements, newest first | optional `limit` (default 50, max 100), optional `cursor`, optional `publishedAfter` (ms, inclusive), optional `publishedBefore` (ms, exclusive) |
| `announcement_get` | Single announcement | `id` |

List returns `{ items, nextCursor? }` where each item includes `id`, `title`, `body`, `publishedAt`, optional `attachmentKeys`, optional `reactionCounts`. Get adds presigned `attachmentUrls` when attachments exist.

See [Announcements](/backend/subsystems/announcements/).

## Realtime arena

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `list_arena_time_controls` | Fischer time control catalog for arena | — |
| `list_arena_tables` | Waiting, seated, and in-progress lobby rows (newest activity first) | optional `metaGame`, optional `limit` (default 50) |

See [Auth queries — Realtime arena](/backend/api/auth-queries/) for table create/join/ready and `submit_arena_move`.

## Maintenance

| Query | Purpose | Key `pars` |
|-------|---------|------------|
| `report_problem` | User problem reports | varies |

## Related

- [API overview](/backend/api/overview/)
- [Auth queries](/backend/api/auth-queries/)
