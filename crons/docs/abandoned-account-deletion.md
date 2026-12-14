# Abandoned account deletion

Daily cron (prod, batched) that **fully deletes** human accounts inactive ≥ 1 year with **no game participation**, after live confirmation. Distinct from [dashboard cruft cleanup](/crons/dashboard-cruft-cleanup/) (index prune only).

## Schedule

| | |
|---|---|
| **Handler** | [`src/functions/abandoned-account-deletion.ts`](../src/functions/abandoned-account-deletion.ts) |
| **Schedule** | Daily **03:30 UTC** (prod only) |
| **Timeout / memory** | 900 s / **10240 MB** (full-table ION export, same class as `records`) |
| **Layer** | `@abstractplay/gameslib` (open-challenge live checks import gameslib) |

## Eligibility

**Inactive:** `USER.lastSeen` numeric and older than `ABANDONED_ACCOUNT_INACTIVE_MS` (default 365 days).

**Hard blockers (skip user):** any `COMPLETEDGAMES#<userId>`, `CURRENTGAMES#<userId>`, or seated `ARENAUSER` row. Registered display name required; skip bots and admins.

**Soft defer:** open `CHALLENGE` / `REALSTANDING` involvement → skip with `open_challenge` until [inactive-challenge-cleanup](/crons/inactive-challenge-cleanup/) clears them.

**Not blockers:** tournament / ladder / org registrations — **detached** during delete via [`lib/abandonedAccountDeletion.ts`](../../lib/abandonedAccountDeletion.ts).

## Candidate discovery

**Primary:** read `abandonedAccountDeletion.candidates` from ops S3 **`internal/ops-candidates/latest.json`** (unified **`records`** @ 03:00 UTC).

**Fallback:** full ION export scan via [`lib/abandonedAccountDumpCandidates.ts`](../../lib/abandonedAccountDumpCandidates.ts) / [`dumpExport.ts`](../src/utils/dumpExport.ts) when the artifact is absent.

## Environment

| Variable | Default | Purpose |
|----------|---------|---------|
| `ABANDONED_ACCOUNT_DELETE_ENABLED` | `true` | Must be `true` to run the job (dump + live path); set `false` to no-op |
| `ABANDONED_ACCOUNT_DELETE_DRY_RUN` | `true` (dev); **`false` in prod** (`serverless.yml`) | When `true`, no DDB/Cognito mutations (log skips and would-delete only) |
| `ABANDONED_ACCOUNT_DELETE_BATCH_SIZE` | `25` | Max users per run |
| `ABANDONED_ACCOUNT_INACTIVE_MS` | `31536000000` | Inactivity threshold |
| `USERPOOL_ID` | stage pool id | Cognito delete (see **Identity** below) |
| `ABSTRACT_PLAY_TABLE` | `abstract-play-{stage}` | Main table |
| `FEEDBACK_TABLE` | `abstract-play-feedback-{stage}` | Removes `USER#` index partition |

## Sizing (read-only)

From repo root (requires AWS profile with S3 access to `abstractplay-db-dump`; export is large):

```bash
npm run download-ion-dump -- --profile AbstractPlayProd
npm run audit-cognito-without-ddb -- --stage prod --download-dump
```

`download-ion-dump` caches under `.local/ion-dump/` (gitignored). `audit-cognito-without-ddb` writes Cognito export + confirmed orphan list under `.local/cognito-orphan-audit/`.

**Cognito-only purge (no DDB):** after audit, `npm run purge-cognito-without-ddb -- --stage prod --dry-run` (default) re-checks live `USER`/`BOT`, then `AdminDeleteUser` via `sub` lookup. `--apply` for real deletes. CONFIRMED and UNCONFIRMED from the audit file are both eligible.

```bash
npm run list-abandoned-account-candidates -- --download
npm run list-abandoned-account-candidates -- --dump-dir .local/abandoned-account-ion-dump/<exportUid> --out bin/abandoned-account-candidates.json --csv --include-deferred
```

## Identity (DynamoDB vs Cognito)

| Identifier | Where | Used by this job |
|------------|--------|------------------|
| **Player id / `sub`** | Cognito attribute; `USER.sk`, `USERS.sk` | All eligibility, DDB purge, and **finding** the Cognito user (`ListUsers` filter `sub = "<uuid>"`) |
| **Cognito sign-in username** | Chosen at account creation (with password) | **`AdminDeleteUser` `Username`** only — from Cognito’s response, not from DynamoDB |
| **Site display name** | `USERS.name` (changes freely) | Eligibility requires a registered name; **never** used for Cognito API calls |

## Apply order (live delete)

Per user, after eligibility: **Cognito** (`ListUsers` on `sub`, then `AdminDeleteUser`) → **detach** tournament/ladder/org rows → **purge** DynamoDB (+ feedback). Cognito runs before DDB so a Cognito/IAM failure does not remove table data while sign-in remains.

Crons Lambda IAM needs `cognito-idp:ListUsers` and `AdminDeleteUser` on the stage user pool.

## Manual single-user delete

Pass the player id (**Cognito `sub`** / `USER.sk`):

```bash
npm run abandoned-account-deletion -- --stage prod --user-id <cognito-sub> --dry-run
npm run abandoned-account-deletion -- --stage prod --user-id <cognito-sub> --apply
```

## Rollout

1. Run list script; review candidate counts.
2. Soak with `ABANDONED_ACCOUNT_DELETE_DRY_RUN=true`, then set prod to `false` in `serverless.yml` (`abandonedAccountDeleteDryRun.prod`).
3. Manual `--apply` on a prod candidate before the first live cron batch if desired.

## Related

- [Live crons](/crons/live-crons/)
- [Backend database schema](/backend/database-schema/) — account removal vs `USER.cleaned`
