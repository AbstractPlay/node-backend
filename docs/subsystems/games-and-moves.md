# Games and moves

## Overview

Active games are stored as `GAME` records. The sort key encodes metaGame, completion bit (`0` = in progress), and game id:

```
pk: GAME
sk: <metaGame>#0#<gameid>
```

When a game completes, the completion bit becomes `1` and summary rows are written to `COMPLETEDGAMES*` families. The live dashboard is built from `CURRENTGAMES#` merged with `USERGAME#` overlays (`seen`, `lastChat`) for active games. Legacy `USER.games[]` on the `USER` record is retired (Phase 5).

## Lifecycle

1. **Created** — from an accepted challenge, tournament/event pairing, or **`start_solo_game`** (1-player, always unrated).
2. **In progress** — `submit_move` validates via `@abstractplay/gameslib`, updates state, clocks, and `toMove`.
3. **Automove** — for games with the `automove` flag, if the next player has only one legal move, the backend plays it automatically.
4. **Time loss** — `timeloss` (auth or internal) ends games when clocks expire.
5. **Abandoned** — `abandoned` handles resign/abandon flows.
6. **Completed** — archived to `COMPLETEDGAMES#*` indexes; removed from active lists after the user has seen the result.

**Realtime Arena** uses the same `GAME` row shape but a separate move RPC (**`submit_arena_move`**), Fischer **`arenaClock`**, EventBridge Scheduler timeouts, and **`playMode: 'arena'`**. Arena games are not listed on **`me_dashboard`**. See [Realtime Arena](/backend/subsystems/arena/).

## Key queries

| Query | Endpoint | Purpose |
|-------|----------|---------|
| `submit_move` | auth | Play a move |
| `get_game` | public / auth | Fetch game state |
| `timeloss` | auth | Report timeout |
| `abandoned` | auth | Abandon game |
| `invoke_pie` | auth | Pie rule — reverse player order |
| `teaching_grant_undo` | auth | Teaching mode — offer opponent review of last ply (see below) |
| `teaching_keep_move` | auth | Teaching mode — reviewer keeps the move under review |
| `teaching_undo_move` | auth | Teaching mode — reviewer rolls back to start of their last ply batch |
| `start_solo_game` | auth | Start solo play (`numPlayers: 1`, `rated: false`, optional `challengeSeed`) |
| `set_game_state` | auth | Admin state injection |
| `update_game_settings` | auth | Per-game settings |
| `submit_comment` | auth | Game chat (`GAMECOMMENTS`) |
| `update_note` | auth | Per-user notes (`NOTE`) |

## Teaching mode (mutual undo)

When **`teachingMode: true`** on the live `GAME` (from the challenge at start), players can cooperatively rewind recent plies. Implementation: [`lib/games/teachingMode.ts`](../../lib/games/teachingMode.ts).

### `GAME` fields

| Field | When set | Purpose |
|-------|----------|---------|
| `teachingMode` | Game create | Immutable flag; gates teaching RPCs. |
| `teachingUndo` | After `teaching_grant_undo` | Handshake: `grantorSeat`, `reviewerSeat`, `stackAtGrant`, `grantorSeatAfterKeep` (0-based seats). Cleared on keep or undo. |
| `teachingPlyStart` | Start of each human ply on `submit_move` | Snapshot: `stackIndex`, `playerTimes[]`, `lastMoveTime` — used to restore clocks on undo when the anchor matches the rollback target. |

### Handshake

1. **Normal play** — `submit_move` as usual. **`invoke_pie` is not available** on teaching games (seat swap is not recorded as an engine ply and cannot be cooperatively reverted). While `teachingUndo` is set, **`submit_move` is also rejected**; only `teaching_keep_move` / `teaching_undo_move` apply for the reviewer.
2. **Grant** (`teaching_grant_undo`) — Caller must be `toMove` (grantor). Requires `stack.length > 1`. Reviewer is the **actor of the last completed ply** (`engine.getPlies()` / gameslib ply walk). Sets `toMove` to the reviewer; stack unchanged.
3. **Keep** (`teaching_keep_move`) — Reviewer only. Restores `toMove` to the grantor; clears `teachingUndo`.
4. **Undo** (`teaching_undo_move`) — Reviewer only. Rolls the engine back to the stack length **before the reviewer’s trailing same-actor ply run** (sequenced double-activation included). Restores clocks from `teachingPlyStart` when `stackIndex` matches; trims `GAMEEXPLORATION#` rows with `move` = new stack length; sets `toMove` to the reviewer for a replacement move.

Grant can be offered again on the next turn (including immediately after an undo, without an intervening move). There is no depth cap except the opening (`stack.length === 1`), where grant is rejected.

### Ply anchor on `submit_move`

For teaching games, before the human `engine.move()` in [`applyMove`](../../lib/games/playHandlers.ts), the server may refresh `teachingPlyStart` when the mover is **not** continuing the same seat’s sequenced batch (`shouldRefreshPlyStartForEngine`).

## Pie rule

`invoke_pie` reverses the player list in the `GAME` record and updates watcher summaries. Rejected when `teachingMode` is true on the live game. Pie eligibility uses `engine.getFlags()` (not static `gameinfo.flags`) so variant-gated `pie` / `pie-even` matches the front. Challenge and tournament creation use `effectiveFlags()` for `perspective`, `rotate90`, and EOG emails use it for `scores`. The stream projector refreshes each participant's `CURRENTGAMES#` row on the next `GAME` modify.

## Playground

Users can save unlimited playground positions. Each save is stored as `pk: PLAYGROUND#<userid>`, `sk: <uuid>` with `name`, `metaGame`, `date`, and `body` (JSON; auto-compressed when large). Queries: `list_playground_saves`, `get_playground_save`, `create_playground_save`, `save_playground_save`, `delete_playground_save`.

## Observability (`submit_move`)

Each successful correspondence move emits a JSON log line **`submitMoveTiming`** (phase timestamps: load, engine, persist, bot notify, WebSocket) and a CloudWatch metric **`SubmitMoveProcessingMs`** (namespace **`AbstractPlay/Correspondence`**, dimensions `stage`, `ended`).

1. Dashboard **`abstractplay-submit-move-prod`** — `npm run apply-submit-move-dashboard -- --stage prod` after deploy (prod only; not in Serverless stack; needs `cloudwatch:PutDashboard`).
2. Logs Insights on `/aws/lambda/abstract-play-<stage>-authQuery`: `filter @message like /submitMoveTiming/` — breakdown fields `loadMs`, `persistMs`, `botMs`, `explorationBytes`.

Arena live moves use **`arenaMoveTiming`** / **`AbstractPlay/Arena`** instead ([Realtime Arena](/backend/subsystems/arena/)).

## Record types

- [Database schema](/backend/database-schema/) — `GAME`, `GAMECOMMENTS`, `NOTE`, `COMPLETEDGAMES*`, `PLAYGROUND`

## Related

- [Challenges](/backend/subsystems/challenges/) — how games start
- [Gameslib](/gameslib/) — rules engine
