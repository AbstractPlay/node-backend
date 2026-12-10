#!/usr/bin/env npx tsx
/**
 * Resign all open ladder games on the manifest dev ladder for test players (me, t1–t3).
 * Clears dev board state for ladder smoke / rematch cooldown.
 *
 *   npx tsx scripts/resign-dev-ladder-games.ts
 *   npx tsx scripts/resign-dev-ladder-games.ts --ladderId <uuid>
 */
import {
  authQueryAsPlayer,
  loadDevTestPlayersManifest,
  manifestDefaults,
  resolveDevTestPlayersPath,
} from '../lib/test/devTestPlayers.js';

const playerKeys = ['me', 't1', 't2', 't3'] as const;
type LadderDashGame = {
  id: string;
  metaGame: string;
  ladderId?: string;
  players?: { id: string }[];
};

async function main() {
  const manifest = await loadDevTestPlayersManifest(resolveDevTestPlayersPath());
  const ladderIdx = process.argv.indexOf('--ladderId');
  const ladderId = ladderIdx >= 0
    ? process.argv[ladderIdx + 1]
    : manifestDefaults(manifest).ladderId;
  if (!ladderId) {
    console.error('ladderId required (manifest defaults.ladderId or --ladderId)');
    process.exit(1);
  }

  const gamesById = new Map<string, LadderDashGame>();
  for (const key of playerKeys) {
    const r = await authQueryAsPlayer(manifest, key, 'me_dashboard', {
      vars: ['currentLadderGames'],
    });
    if (!r.ok) {
      console.warn(`${key}: me_dashboard failed: ${r.message}`);
      continue;
    }
    const list = (r.data as { currentLadderGames?: LadderDashGame[] }).currentLadderGames ?? [];
    for (const g of list) {
      if (g.ladderId === ladderId) {
        gamesById.set(g.id, g);
      }
    }
  }

  if (gamesById.size === 0) {
    console.log(`No open ladder games on ladder ${ladderId}`);
    return;
  }

  console.log(`Resigning ${gamesById.size} ladder game(s) on ${ladderId}…`);
  for (const game of gamesById.values()) {
    let done = false;
    for (const key of playerKeys) {
      const uid = manifest.players[key]?.userId;
      if (uid === undefined || !game.players?.some((p) => p.id === uid)) {
        continue;
      }
      const r = await authQueryAsPlayer(manifest, key, 'submit_move', {
        metaGame: game.metaGame,
        id: game.id,
        cbit: 0,
        move: 'resign',
      });
      if (r.ok) {
        console.log(`  OK  ${game.metaGame} ${game.id} (resigned as ${key})`);
        done = true;
        break;
      }
      console.log(`  …   ${game.id} as ${key}: ${r.message}`);
    }
    if (!done) {
      console.error(`  FAIL ${game.id} — no participant could resign`);
      process.exitCode = 1;
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});