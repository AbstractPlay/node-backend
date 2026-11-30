/** Shared grace for move OOT, schedule arm, and flag worker (ms). */
export const ARENA_CLOCK_GRACE_MS = 750;

/** Synchronized start countdown after both clients report play UI ready (ms). */
export const ARENA_COUNTDOWN_MS = 3000;

/** Abandon open/seated lobby tables with no watchGames watchers after this idle window (ms). */
export const ARENA_LOBBY_VACANT_MS = 5 * 60 * 1000;
