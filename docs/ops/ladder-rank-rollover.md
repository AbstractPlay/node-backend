# Ladder rank redesign — ops runbook and Phase 0 inventory

Ordered **rank** ladder (OGS-style) replacing continuous **points** ladders. Full behaviour and phased build gates live in the Cursor plan `ogs-style_ladder_redesign_9b9c0cfb.plan.md`. This page is the **durable ops + rollover** reference for Abstract Play engineers.

**Environments:** `abstract-play-dev` (dev server) and `abstract-play-prod` only — no staging table.

---

## Environment flags (Gate 0 — confirm before Phase 1)

| Variable | Where | Default until rollover | After prod migration (T2) |
|----------|--------|------------------------|---------------------------|
| `LADDER_RANK_MODE` | node-backend [`serverless.yml`](../../serverless.yml) provider `environment` | unset or `legacy` — point-delta settlement and challenges | `ogs` — rank leapfrog, defense slots, auto-start challenges |
| `LADDER_CHALLENGES_FROZEN` | [`serverless.yml`](../../serverless.yml) `custom.ladderChallengesFrozen` per stage | unset / `false` | `true` during rollover T1–T6, then `false` (T7 redeploy) |
| `VITE_LADDER_UI_DISABLED` | front deploy | prod may still gate UI | remove at prod front deploy (T6) if present |

**Agreement (Phase 0 — signed off 2026-12-07):**

- Prod keeps **legacy** behaviour until rollover night even if `main` contains new code — rank paths gated on `LADDER_RANK_MODE=ogs`.
- After a **reasonable prod soak**, delete the legacy code path and **`LADDER_RANK_MODE`** env entirely (rank-only; follow-up PR post–Gate 5).
- **`LADDER_CHALLENGES_FROZEN`** may be dropped once rollover procedure is proven, or kept for future maintenance windows.
- All build gates and Gate 4 rehearsal use **dev** only (`abstract-play-dev`).
- **Prod rollover date:** set once dev dress rehearsal passes (comms ~24–48h before).

---

## Crons stack (`crons/`)

Ladder-related scheduled functions today ([`crons/serverless.yml`](../../../crons/serverless.yml)):

| Function | Rollover action |
|----------|-----------------|
| **`ladder-decay`** | **Removed** in repo (`crons/serverless.yml` + handler deleted). Deploy **dev/prod crons** so AWS drops the EventBridge rule (T3 prod). See [Live crons](/crons/live-crons/) and [Crons functions reference](/crons/functions/). |
| **`ladder-reconcile-counts`** | **Keep** — still needed for `activeLadderGameCount` / defense-slot counter drift; re-point schedule comment (no longer “after ladder-decay” if decay slot is gone). |

No other ladder-named crons in the stack. Meta stats are **offline** from Dynamo dump — no replacement tenure cron.

---

## RPC and API surface changes (inventory)

### Remove or stop documenting (rank ladder v1)

| Query | Today | Rank ladder |
|-------|--------|-------------|
| `join_ladder_pool` | Queue + pairing | **Remove** RPC and `LADDERPOOL` rows |
| `leave_ladder_pool` | Leave queue | **Remove** |
| `respond_ladder_challenge` | Accept/decline before game | **Remove** for ladder — games **auto-start** on `new_ladder_challenge` |

### Keep (behaviour changes)

| Query | Changes |
|-------|---------|
| `new_ladder_challenge` | Auto-starts game; rank reach (5 rungs); defender defense slots; transact re-validation |
| `get_ladder` | Rank column, `defenseStreak`, `canChallenge` per row; forming = Glicko-low sort |
| `get_ladder_activity` | Rank snapshots + `LADDEREVENT` join/leave/boot in log |
| `join_ladder` / `leave_ladder` | Integer rank, bottom join, `LADDEREVENT` |

### Backend registration (source of truth)

- [`api/routes/auth/ladders.ts`](../../api/routes/auth/ladders.ts) — pool + respond today
- [`lib/challenges/authHandlers.ts`](../../lib/challenges/authHandlers.ts) — casual guard mentions `new_ladder_challenge`
- [`lib/ladders/pool.ts`](../../lib/ladders/pool.ts) — delete usage
- [`lib/ladders/ladderChallenge.ts`](../../lib/ladders/ladderChallenge.ts) — challenge + respond handlers

### Docs to update in later phases

- [Auth queries](/backend/api/auth-queries/) — Ladders table (pool, respond rows)
- [Continuous delta ladders](/backend/subsystems/ladders/) — full rewrite post-implementation

### Tests / tooling touching removed RPCs

| Path | Notes |
|------|--------|
| [`scripts/ladder-dev-smoke.ts`](../../scripts/ladder-dev-smoke.ts) | pool, respond steps → replace with auto-start flow |
| [`test/ladders/casualChallengeGuard.test.ts`](../../test/ladders/casualChallengeGuard.test.ts) | keep; still valid |

---

## Front inventory (`../front`)

| Path | Pool / respond / points |
|------|-------------------------|
| [`src/components/Ladder/LadderHub.js`](../../../../front/src/components/Ladder/LadderHub.js) | `join_ladder_pool`, `leave_ladder_pool`, `respond_ladder_challenge`, matchmaking UI, `nearestAnyway` |
| [`src/lib/ladderPool.js`](../../../../front/src/components/Ladder/../../lib/ladderPool.js) | pool helpers — **delete** in Phase 3 |
| [`src/components/Me/YourLaddersTable.js`](../../../../front/src/components/Me/YourLaddersTable.js) | imports `ladderPool` |
| [`src/hooks/useChallengeResponse.js`](../../../../front/src/hooks/useChallengeResponse.js) | `respond_ladder_challenge` branch |
| [`src/lib/formatLadderPoints.js`](../../../../front/src/lib/formatLadderPoints.js) | points display — rank copy in Phase 3 |
| [`src/components/Ladder/LadderOutcomeLog.js`](../../../../front/src/components/Ladder/LadderOutcomeLog.js) | point deltas → rank outcomes + membership lines |

---

## Data migration script (Phase 2 — not run in Phase 0)

`scripts/migrate-ladder-ogs-reset.ts` (tsx):

- `GAME`: `REMOVE ladderId` / `ladderSeries` on **both** `metaGame#0#id` (in progress) and `metaGame#1#id` (completed) when still tagged
- Dry-run reports `gamesDetachedActive`, `gamesDetachedCompleted`, `gamesAlreadyUntagged`, and **`orphanGameIds`** (no `GAME` at either leg — real problem rows)
- `LADDERGAME`: batch-delete link rows per ladder
- `LADDERPLAYER`: assign `rank` 1..N, `defenseStreak=0`, strip `points` / `lastDecayAt`
- Clear `LADDERPOOL`, reset `LADDERPAIR` (recommended)

**Prod live migration only at rollover T4** after `LADDER_RANK_MODE=ogs` deploy.

```bash
# Dry-run (default) — all ladders or one board
ABSTRACT_PLAY_TABLE=abstract-play-dev AWS_PROFILE=AbstractPlayDev \
  npx tsx scripts/migrate-ladder-ogs-reset.ts --dry-run
npx tsx scripts/migrate-ladder-ogs-reset.ts --dry-run --ladderId <uuid>

# Apply on dev (disposable data)
npx tsx scripts/migrate-ladder-ogs-reset.ts --live --ladderId <uuid>
```

---

## Prod rollover sequence (summary)

Prerequisites: Gates 1–4 on **dev** (`abstract-play-dev`).

| Step | Action |
|------|--------|
| T0 −24h | Player comms (below) |
| T1 | `LADDER_CHALLENGES_FROZEN=true` on prod API |
| T2 | Deploy prod API + `LADDER_RANK_MODE=ogs` |
| T3 | Deploy prod crons — **unregister `ladder-decay` only** (`ladder-reconcile-counts` stays) |
| T4 | `migrate-ladder-ogs-reset --live` on `abstract-play-prod` |
| T5 | Verify `get_ladder`, reconcile dry-run |
| T6 | Deploy prod front |
| T7 | `LADDER_CHALLENGES_FROZEN=false` |

**Rollback:** data migration is one-way; avoid code rollback without PITR.

---

## Draft player communications

Use (or adapt) for Discord / site news ~24–48h before rollover.

**Title:** Ladder rankings reset — new rank-based ladders

**Body:**

We are switching correspondence ladders from **points** to an **ordered rank list** (like classic async ladder sites): rank 1 is the top, you challenge players above you within five rungs, and wins can move you up when games finish.

**What changes for you**

- **Standings** show **rank** and **defense streak**, not ladder points. Inactivity no longer slowly removes points; very inactive ladder games can still remove players from the board (timeout rules).
- **Challenges** start the game immediately — no separate accept step for ladder challenges. Match **pool** is removed; challenge opponents from the leaderboard when the button is available.
- **One-time reset:** when we turn this on, **ladder rankings restart** from current membership (ordered by rating at activation). **Past ladder games stay in your game history and ratings**, but they will no longer appear on the ladder board activity feed or ladder records export grouping.
- **Games in progress** at the moment of the switch will **finish as normal rated games** but will **not** affect the new ladder rank.

**When:** [INSERT DATE/TIME UTC]

Questions: [#dev-curious on Discord](https://discord.abstractplay.com) or support channel.

---

## Phase 0 gate checklist

| Item | Status |
|------|--------|
| Runbook + inventory (this page) | **Approved** |
| Dev `abstract-play-dev` for all testing / Gate 4 | **Approved** |
| Env flags (`LADDER_RANK_MODE`; remove flag after soak) | **Approved** |
| Player comms text | **Approved** (insert date when rollover scheduled) |
| Prod rollover datetime | **Pending** — after dev dress rehearsal |

**Gate 0 closed** — proceed to Phase 1.

---

## Gate 1 — dev smoke (after Phase 1 API deploy to dev)

**Scope:** Prove OGS backend on `abstract-play-dev` (`LADDER_RANK_MODE=ogs`). Not prod migration, not full front UX (Phase 3), not Gate 4 dress rehearsal.

**Prerequisites:** `npm run typecheck`, `npm run lint`, and `npm test` exit 0 on the deployed commit; dev deploy complete.

### Automated (CI / local — run every Gate 1 check)

```bash
npm test
npm run lint
```

### Live dev API (after deploy)

Uses gitignored `test/fixtures/dev-test-players.json` ([Dev auth RPC testing](/backend/testing/dev-auth-rpc/)). Refresh tokens when Cognito reports **Refresh Token has expired** (`npx tsx scripts/seed-dev-test-players.ts`).

```bash
# Read-only + OGS guardrails (pool/respond rejected); no new game
npx tsx scripts/ladder-dev-smoke.ts --skip-matchmaking

# Include auto-start challenge (creates a ladder game on dev)
npx tsx scripts/ladder-dev-smoke.ts
```

The script asserts `matchmaking.rankMode === "ogs"`, integer `rank` on board rows, `canChallenge`, `get_ladder_activity.membershipEvents`, pool/respond errors, and (unless `--skip-matchmaking`) separate successful `new_ladder_challenge` calls for **`general_below`** (rank gap ≥ 2) and **`immediate_below`** (rank+1 pursuer) when the dev board has eligible pairs — so defender `ConditionExpression` bugs on both transact paths fail smoke instead of passing on the first reachable opponent.

**Manual follow-ups** (not in script): finish a rated game and confirm rank leapfrog + `ladderRankChange` notification; timeout/abandoned boot; freeze flag redeploy.

**Data:** Manifest `defaults.ladderId` should be an **active** dev ladder with **4+** members and integer ranks. Unmigrated legacy boards may fail rank assertions until Phase 2 `migrate-ladder-ogs-reset` on dev.

**Gate 1 exit:** Commands above pass on dev; prod migration **not** run.

---

## Implementation log

| Date | Note |
|------|------|
| 2026-12-07 | Dev API live: Deploy Dev `5c5ab9f` (GH Actions 47939045093), `LADDER_RANK_MODE=ogs` via `serverless.yml` |
| 2026-12-07 | Phase 1 Gate 1 code complete; Gate 1 manual smoke checklist (this page); smoke sign-off pending |
| 2026-12-07 | Phase 0: runbook, inventory, comms draft |
| 2026-12-07 | Gate 0 owner sign-off; crons: remove `ladder-decay` only; keep `ladder-reconcile-counts`; post-soak remove `LADDER_RANK_MODE` |