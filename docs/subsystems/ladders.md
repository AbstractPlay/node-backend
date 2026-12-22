# Correspondence rank ladders

Player-created **correspondence** ladders: one canonical board per meta game + variant series, **ordered integer ranks** (rank 1 is top), direct challenges that **auto-start** rated games, and tournament-style Fischer clocks.

## Overview

| Topic | Behavior |
|-------|----------|
| Series key | Same as single-leg `TOURNAMENTSCOUNTER` sk (`metaGame` + sorted `variants`) |
| Eligibility | Meta games that support 2-player rated play (same guard as automated tournaments) |
| Activation | `forming` until `minActiveMembers` (default 4) join; then `active` with ranks seeded from Glicko-low order |
| Clocks | 120h max, 36h inc per move (shared with automated tournaments) |
| Ratings | Ladder games are **rated** Glicko; ladder **rank** is separate from Glicko |
| Vacation | Correspondence vacation does **not** block ladder challenges |

Correspondence challenges and async play are unchanged. Ladder games are tagged with `ladderId` on `GAME` and settled through `applyLadderGameEnd` on decisive game end.

Historical ops (point-ladder rollover): [/backend/ops/ladder-rank-rollover/](/backend/ops/ladder-rank-rollover/).

## Record types

See [Database schema](/backend/database-schema/) (Ladders section). Main families:

| pk | Purpose |
|----|---------|
| `LADDER` | Board definition, `status`, member counts (tuning lives in code, not on the row) |
| `LADDERSERIES` | Series key → `ladderId` |
| `LADDERPLAYER` | Integer `rank`, defense slot counters, `activeLadderGameCount` |
| `LADDERBYUSER#<userid>` | Dashboard index of active memberships |
| `LADDERGAME` | Link game → ladder; `settled` after rank settlement |
| `LADDEREVENT` | Join, leave, boot, activation log (activity feed) |
| `LADDERPAIR` | Rematch cooldown between two members |
| `LADDERCOMMENTS` | Hub chat log |

`CURRENTGAMES#` projects `ladderId` when present.

## Lifecycle

1. **Create** — auth `new_ladder` creates `forming` ladder and joins creator. Duplicate series returns **409** with `existingLadderId`.
2. **Join / leave** — `join_ladder` / `leave_ladder`. New members on **active** boards join at the bottom rank. Leave compacts ranks below the leaver. Leave blocked while `activeLadderGameCount > 0`.
3. **Play** — `new_ladder_challenge` with `opponentId` validates rank reach and defender defense slots, then **auto-starts** the rated game (no accept step).
4. **Settle** — On win/loss/draw end, `applyLadderGameEnd` applies OGS-style leapfrog rank changes (or boot on timeout/abandon), decrements active counts, writes an **outcome snapshot** on `LADDERGAME`, and enqueues `ladderRankChange` / `ladderBoot` when applicable.
5. **Activity** — `get_ladder_activity` returns active games, last **30 days** of settled snapshots (cap 500), and membership events from `LADDEREVENT`.

## Rank display

`get_ladder` and `me_dashboard.ladderMemberships` use the same resolver (`displayRankForActiveMember`): stored `LADDERPLAYER.rank` on active/ever-activated boards, or **forming preview** order (Glicko-low) before activation.

## Tuning

Platform knobs: `effectiveLadderTuning()` (`maxConcurrentLadderGames`, `rematchCooldownDays`, `minActiveMembers`, join seed defaults) and `effectiveOgsLadderTuning()` (`challengeReachRungs`, defense slot caps). See `lib/ladders/types.ts`, `tuning.ts`, `ogsTuning.ts`.

## Auth queries

Documented in [Auth queries](/backend/api/auth-queries/) (Ladders section): `new_ladder`, `join_ladder`, `leave_ladder`, `get_ladder`, `get_ladder_activity`, `new_ladder_challenge`, `submit_ladder_comment`, `invite_to_ladder`. `me_dashboard` exposes `ladderMemberships` (rank + active game count), `currentLadderGames`, and `ladderId` on active games.

## WebSockets

Clients use `watchLadders` (see [WebSockets](/backend/subsystems/websockets/)) for hub refresh; game boards use existing game watch channels.

## Notifications

| Type | When |
|------|------|
| `ladderJoin` / `ladderLeave` | Member joins or leaves |
| `ladderActive` | Ladder becomes `active` from `forming` or `suspended` (all members) |
| `ladderRankChange` | Rank leapfrog after decisive settlement (`ladderRankUp` / `ladderRankDown` prefs) |
| `ladderBoot` | Boot after timeout or abandon |
| `ladderChat` | `submit_ladder_comment` |
| `ladderPointsChange` / `ladderDecay` | **Legacy** — inbox history only; no longer emitted |

Details: [Notifications](/backend/subsystems/notifications/).

## Scheduled jobs

| Cron | Schedule (UTC) | Role |
|------|----------------|------|
| `ladder-reconcile-counts` | 00:01 daily | Fix `activeLadderGameCount` drift; ops S3 reports |

## Operations runbook

Set `ABSTRACT_PLAY_TABLE` (or use `--stage` where supported). Prefer `scripts/` CLIs over ad-hoc `bin/` scratch.

| Script | Purpose |
|--------|---------|
| `npx tsx scripts/reconcile-ladder-active-counts.ts --dry-run` | Compare/fix `activeLadderGameCount` vs open ladder games (`--live`, optional `--ladderId`) |
| `npm run backfill-ladder-by-user -- --stage dev [--live]` | Rebuild `LADDERBYUSER#` from active `LADDERPLAYER` rows |
| `npx tsx scripts/migrate-ladder-ogs-reset.ts --dry-run` | Rollover / re-seed ranks (historical) |

## Related

- [Tournaments](/backend/subsystems/tournaments/) — shared series key and clock constants
- [Games and moves](/backend/subsystems/games-and-moves/) — play and timeloss hooks