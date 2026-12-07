# Continuous delta ladders

Player-created **correspondence** ladders: one canonical board per meta game + variant series, continuous point totals (not seasons), matchmaking pool, direct challenges, and tournament-style Fischer clocks on ladder games.

## Overview

| Topic | Behavior |
|-------|----------|
| Series key | Same as single-leg `TOURNAMENTSCOUNTER` sk (`metaGame` + sorted `variants`) |
| Eligibility | Meta games that support 2-player rated play (same guard as automated tournaments) |
| Activation | `forming` until `minActiveMembers` (default 4) join; then `active` |
| Clocks | 120h max, 36h inc per move (shared with automated tournaments) |
| Ratings | Ladder games are **rated** Glicko; ladder **points** are separate from Glicko |
| Vacation | Correspondence vacation does **not** block ladder pool or challenges |

Correspondence challenges and async play are unchanged. Ladder games are tagged with `ladderId` on `GAME` and settled through `applyLadderGameEnd` on decisive game end.

**Planned rank-ladder redesign** (ops runbook, rollover, RPC inventory): [/backend/ops/ladder-rank-rollover/](/backend/ops/ladder-rank-rollover/).

## Record types

See [Database schema](/backend/database-schema/) (Ladders section). Main families:

| pk | Purpose |
|----|---------|
| `LADDER` | Board definition, `status`, member counts (tuning lives in code, not on the row) |
| `LADDERSERIES` | Series key → `ladderId` |
| `LADDERPLAYER` | Member points, caps, decay timestamps |
| `LADDERBYUSER#<userid>` | Dashboard index of active memberships |
| `LADDERGAME` | Link game → ladder; `settled` after Δ applied |
| `LADDERPOOL` | Matchmaking queue |
| `LADDERPAIR` | Rematch cooldown between two members |
| `LADDERCOMMENTS` | Hub chat log |

`CHALLENGE` rows may include `ladderId`. `CURRENTGAMES#` projects `ladderId` when present.

## Lifecycle

1. **Create** — auth `new_ladder` creates `forming` ladder and joins creator. Duplicate series returns **409** with `existingLadderId`.
2. **Join / leave** — `join_ladder` / `leave_ladder`. Rejoin after `left` keeps prior points. Leave blocked while `activeLadderGameCount > 0`.
3. **Play** — `join_ladder_pool`, `new_ladder_challenge` + `respond_ladder_challenge`, or pool pairing creates rated games via `createLadderGame`.
4. **Settle** — On win/loss/draw end, `runLadderGameEndHook` updates points (draw: no Δ), decrements active counts, writes an **outcome snapshot** on the `LADDERGAME` row, and enqueues `ladderPointsChange` when Δ ≠ 0.
5. **Activity** — `get_ladder_activity` (public + auth) queries all `LADDERGAME` links for a board, BatchGets live `GAME` rows for unsettled links, and returns last **30 days** of settled snapshots (cap 500). Run `npm run backfill-ladder-game-snapshots` for rows settled before snapshot writes shipped.
6. **Decay (point ladder only)** — On the legacy **points** model, inactivity decay ran via the daily `ladder-decay` cron (removed from the crons stack once boards use **OGS rank** mode). With `LADDER_RANK_MODE=ogs`, ranks replace points; decay is not used. See [Ladder rank rollover](/backend/ops/ladder-rank-rollover/).

## Point deltas

Constants and formulas live in `lib/ladders/delta.ts` and `DEFAULT_LADDER_TUNING` / `effectiveLadderTuning()` in `lib/ladders/types.ts` and `tuning.ts` (platform-wide; deploy updates all ladders). Pace multiplier uses game duration and move count (`paceMultiplier.ts`). Settled `LADDERGAME` rows store outcome snapshots (`winnerGain`, `loserLoss`, …) for audit — not per-ladder tuning copies.

| Tuning field | Platform default | Role |
|--------------|------------------|------|
| `B` | 17 | Baseline win Δ at even points (`M_pace = 1`) |
| `K` | 0.001 | Skill-gap multiplier on upsets / favorites |
| `lossFraction` | 0.8 | Loser loses this fraction of winner gain |
| `paceThresholdHours` | 12 | Pace qualification threshold |
| `paceMultiplierMax` | 1.15 | Cap on pace bonus |
| `decayAfterDaysNoActiveLadderGames` | 45 | Idle days before inactivity decay |
| `decayRatePerDay` | 0.004 | Daily multiplicative decay (0.4%/day) |
| `challengeReachPercent` | 20 | Direct challenge pairing band |
| `rematchCooldownDays` | 3 | Same-opponent rated ladder cooldown |
| `maxConcurrentLadderGames` | 7 | Open ladder games per member per board |

Formula (decisive games): Δ_win = `B` × max(0.2, 1 + `K` × (loserPoints − winnerPoints)) × `M_pace`; loser −=`lossFraction` × Δ_win. Draws: no Δ.

## Auth queries

Documented in [Auth queries](/backend/api/auth-queries/) (Ladders section): `new_ladder`, `join_ladder`, `leave_ladder`, `get_ladder`, pool/challenge/comment RPCs. `me_dashboard` exposes `ladderMemberships`, `currentLadderGames`, and `ladderId` on active games.

## WebSockets

Clients use `watchLadders` (see [WebSockets](/backend/subsystems/websockets/)) for hub refresh; game boards use existing game watch channels.

## Notifications

| Type | When |
|------|------|
| `ladderJoin` / `ladderLeave` | Member joins or leaves (`join_ladder` / `leave_ladder`) |
| `ladderPointsChange` | Decisive settlement (`applyLadderGameEnd`); prefs `ladderPointsGain` / `ladderPointsLoss` |
| `ladderChat` | `submit_ladder_comment` |
| `ladderDecay` | Legacy point-ladder daily decay (cron removed under OGS rank mode) |

Details: [Notifications](/backend/subsystems/notifications/).

## Scheduled jobs

| Cron | Schedule (UTC) | Role |
|------|----------------|------|
| `ladder-reconcile-counts` | 00:01 daily | Fix `activeLadderGameCount` drift; ops S3 reports |

See [Live crons](/crons/live-crons/) and `crons/docs/functions.md`.

## Records site

Completed ladder metadata is published under `records` `event/{ladderId}.json` (crons records pipeline).

## Operations runbook

Set `ABSTRACT_PLAY_TABLE` (or use `--stage` where supported). Prefer `scripts/` CLIs over ad-hoc `bin/` scratch.

| Script | Purpose |
|--------|---------|
| `npx tsx scripts/reconcile-ladder-active-counts.ts --dry-run` | Compare/fix `activeLadderGameCount` vs open ladder games (`--live`, optional `--ladderId`) |
| `npm run backfill-ladder-by-user -- --stage dev [--live]` | Rebuild `LADDERBYUSER#` from active `LADDERPLAYER` rows |
| `npm run backfill-ladder-join-seeds -- --stage dev` (`--dry-run` / `--live`, optional `--ladderId`) | Fix join `startingPoints` / Glicko seed snapshot from `_summary-ratings` (meta UID game keys) |
| `npm run replay-ladder-member -- <ladderId> <userid>` | Replay Δ from `startingPoints` + settled games; exit 2 on mismatch (decay excluded) |
| `npm run strip-ladder-tuning -- --stage prod [--live]` | Remove legacy `tuning` attribute from `LADDER` rows (one-time after code-only migration) |
| `npx tsx scripts/audit-ladder-snapshot.ts <ladderId>` | Read-only health snapshot (members, pool, drift) |

Daily reconcile JSON: private ops S3 `ladders/reconcile/daily/YYYY-MM-DD.json` and `latest.json`. Alert on non-zero `driftCorrections` or `overCapIncidents` (`LadderActiveCountDrift` / `LadderActiveCountOverCap` metrics from the cron).

**Launch checklist (prod):**

1. Deploy API + crons; staging exercised end-to-end.
2. `reconcile-ladder-active-counts --dry-run` clean (or fixes applied with `--live`).
3. Published `/backend/subsystems/ladders/` and `docs:check` green.
4. Front: remove `VITE_LADDER_UI_DISABLED` and deploy (see front CHANGELOG).

## Related

- [Tournaments](/backend/subsystems/tournaments/) — shared series key and clock constants
- [Challenges](/backend/subsystems/challenges/) — ladder challenges reuse `CHALLENGE`
- [Games and moves](/backend/subsystems/games-and-moves/) — play and timeloss hooks
