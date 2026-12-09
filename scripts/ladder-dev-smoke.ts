#!/usr/bin/env npx tsx
/**
 * Live dev ladder smoke — uses test/fixtures/dev-test-players.json + authQuery.
 * OGS rank mode: auto-start challenge, pool/respond rejected, rankMode on get_ladder.
 *
 * Refresh Cognito refresh tokens in the manifest when you see "Refresh Token has expired".
 *
 *   npx tsx scripts/ladder-dev-smoke.ts
 *   npx tsx scripts/ladder-dev-smoke.ts --skip-matchmaking
 */
import {
  authQueryAsPlayer,
  loadDevTestPlayersManifest,
  manifestDefaults,
  resolveDevTestPlayersPath,
} from '../lib/test/devTestPlayers.js';

type StepResult = { name: string; ok: boolean; detail?: string };

const skipMatchmaking = process.argv.includes('--skip-matchmaking');

function assert(cond: unknown, msg: string): void {
  if (!cond) {
    throw new Error(msg);
  }
}

function expectQueryError(r: { ok: boolean; message?: string }, substring: string): void {
  assert(!r.ok, 'expected query to fail');
  assert(
    (r.message ?? '').toLowerCase().includes(substring.toLowerCase()),
    `expected message containing "${substring}", got: ${r.message}`,
  );
}

async function step(
  name: string,
  fn: () => Promise<void>,
): Promise<StepResult> {
  try {
    await fn();
    return { name, ok: true };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { name, ok: false, detail };
  }
}

async function main() {
  const manifest = await loadDevTestPlayersManifest(resolveDevTestPlayersPath());
  const defaults = manifestDefaults(manifest);
  const ladderId = defaults.ladderId;
  assert(ladderId, 'manifest defaults.ladderId is required');

  const ladderPlayers = ['me', 't1', 't2', 't3'] as const;
  for (const key of ladderPlayers) {
    assert(manifest.players[key]?.refreshToken || manifest.players[key]?.idToken, `player ${key} has no auth`);
  }

  const results: StepResult[] = [];
  let metaGame = 'amazons';
  let boardUserIds: string[] = [];
  let challengeIssuerKey: (typeof ladderPlayers)[number] | undefined;
  let challengeOpponentId: string | undefined;
  let ogsMode = false;

  results.push(await step('get_ladder (me) — active ladder + OGS board', async () => {
    const r = await authQueryAsPlayer(manifest, 'me', 'get_ladder', { ladderId });
    assert(r.ok, !r.ok ? r.message : 'get_ladder failed');
    const data = r.data as {
      ladder?: { status?: string; metaGame?: string; ladderId?: string };
      board?: { userid: string; rank?: number; canChallenge?: boolean }[];
      viewer?: { membershipStatus?: string; rank?: number };
      matchmaking?: { rankMode?: string };
    };
    assert(data.ladder?.status === 'active', `expected active, got ${data.ladder?.status}`);
    assert(data.ladder?.ladderId === ladderId, 'ladderId mismatch');
    assert(data.viewer?.membershipStatus === 'active', 'viewer not active member');
    assert((data.board?.length ?? 0) >= 4, 'board needs at least 4 members');
    ogsMode = data.matchmaking?.rankMode === 'ogs';
    assert(ogsMode, `expected matchmaking.rankMode ogs on dev deploy (got ${data.matchmaking?.rankMode ?? 'unset'})`);
    assert(data.board?.every((row) => typeof row.rank === 'number' && row.rank >= 1), 'board rows need integer rank');
    assert(
      data.board?.some((row) => row.userid !== manifest.players.me?.userId && row.canChallenge !== undefined),
      'board rows need canChallenge for other members',
    );
    metaGame = data.ladder?.metaGame ?? metaGame;
    boardUserIds = (data.board ?? []).map((row) => row.userid);
  }));

  for (const key of ladderPlayers) {
    results.push(await step(`get_ladder (${key}) — active membership`, async () => {
      const r = await authQueryAsPlayer(manifest, key, 'get_ladder', { ladderId });
      assert(r.ok, !r.ok ? r.message : 'get_ladder failed');
      const data = r.data as { viewer?: { membershipStatus?: string } };
      assert(data.viewer?.membershipStatus === 'active', `${key} not active on ladder`);
    }));
  }

  results.push(await step('get_ladder_activity — outcomes + membershipEvents shape', async () => {
    const r = await authQueryAsPlayer(manifest, 'me', 'get_ladder_activity', { ladderId });
    assert(r.ok, !r.ok ? r.message : 'get_ladder_activity failed');
    const data = r.data as {
      outcomes?: unknown[];
      membershipEvents?: unknown[];
    };
    assert(Array.isArray(data.outcomes), 'outcomes must be an array');
    assert(Array.isArray(data.membershipEvents), 'membershipEvents must be an array (OGS)');
  }));

  results.push(await step('me_dashboard (me) — ladderMemberships', async () => {
    const r = await authQueryAsPlayer(manifest, 'me', 'me_dashboard', { vars: ['ladderMemberships', 'currentLadderGames'] });
    assert(r.ok, !r.ok ? r.message : 'me_dashboard failed');
    const data = r.data as {
      ladderMemberships?: { ladderId?: string }[];
    };
    const member = (data.ladderMemberships ?? []).some((m) => m.ladderId === ladderId);
    assert(member, 'ladderId missing from ladderMemberships');
  }));

  results.push(await step('submit_ladder_comment (me)', async () => {
    const stamp = `smoke ${new Date().toISOString()}`;
    const r = await authQueryAsPlayer(manifest, 'me', 'submit_ladder_comment', {
      ladderId,
      comment: stamp,
    });
    assert(r.ok, !r.ok ? r.message : 'submit_ladder_comment failed');
  }));

  if (ogsMode) {
    results.push(await step('join_ladder_pool (me) — rejected in OGS mode', async () => {
      const r = await authQueryAsPlayer(manifest, 'me', 'join_ladder_pool', { ladderId });
      expectQueryError(r, 'pool');
    }));

    results.push(await step('respond_ladder_challenge (t2) — rejected in OGS mode', async () => {
      const r = await authQueryAsPlayer(manifest, 't2', 'respond_ladder_challenge', {
        id: '00000000-0000-0000-0000-000000000000',
        metaGame,
        response: true,
      });
      expectQueryError(r, 'automatically');
    }));
  } else {
    results.push(await step('leave_ladder_pool (me) — idempotent', async () => {
      const r = await authQueryAsPlayer(manifest, 'me', 'leave_ladder_pool', { ladderId });
      assert(r.ok, !r.ok ? r.message : 'leave_ladder_pool failed');
    }));
  }

  let challengesFrozen = false;
  if (!skipMatchmaking && ogsMode) {
    results.push(await step('new_ladder_challenge — auto-start gameId (reachable pair)', async () => {
      const errors: string[] = [];
      for (const key of ladderPlayers) {
        const viewerId = manifest.players[key]?.userId;
        if (viewerId === undefined) {
          continue;
        }
        const boardResp = await authQueryAsPlayer(manifest, key, 'get_ladder', { ladderId });
        if (!boardResp.ok) {
          errors.push(`${key} get_ladder: ${boardResp.message}`);
          continue;
        }
        const board = (boardResp.data as { board?: { userid: string; canChallenge?: boolean }[] }).board ?? [];
        const targets = board.filter((row) => row.userid !== viewerId && row.canChallenge === true);
        for (const target of targets) {
          const r = await authQueryAsPlayer(manifest, key, 'new_ladder_challenge', {
            ladderId,
            opponentId: target.userid,
            comment: 'ladder-dev-smoke-ogs',
          });
          if (r.ok) {
            challengeIssuerKey = key;
            challengeOpponentId = target.userid;
            const data = r.data as { gameId?: string };
            assert(typeof data.gameId === 'string' && data.gameId.length > 0, 'expected gameId');
            return;
          }
          const msg = r.message ?? 'failed';
          if (msg.toLowerCase().includes('frozen')) {
            challengesFrozen = true;
            return;
          }
          errors.push(`${key}→${target.userid}: ${msg}`);
        }
      }
      throw new Error(errors.length > 0 ? errors.join('; ') : 'no canChallenge targets on dev board');
    }));

    if (challengesFrozen) {
      results.push(await step('new_ladder_challenge — frozen (rollover window)', async () => {
        const r = await authQueryAsPlayer(manifest, 't1', 'new_ladder_challenge', {
          ladderId,
          opponentId: manifest.players.me?.userId ?? manifest.players.t1?.userId!,
          comment: 'ladder-dev-smoke-frozen-check',
        });
        expectQueryError(r, 'frozen');
      }));
    } else {
      const issuerKey = challengeIssuerKey!;
      const issuerId = manifest.players[issuerKey]?.userId!;
      const opponentId = challengeOpponentId!;

      results.push(await step('get_ladder — active game counts bumped after challenge', async () => {
        assert(challengeIssuerKey !== undefined, 'challenge must succeed before count check');
        const r = await authQueryAsPlayer(manifest, issuerKey, 'get_ladder', { ladderId });
        assert(r.ok, !r.ok ? r.message : 'get_ladder failed');
        const data = r.data as { board?: { userid: string; activeLadderGameCount?: number }[] };
        const issuerRow = data.board?.find((row) => row.userid === issuerId);
        const oppRow = data.board?.find((row) => row.userid === opponentId);
        assert((issuerRow?.activeLadderGameCount ?? 0) >= 1, 'issuer activeLadderGameCount');
        assert((oppRow?.activeLadderGameCount ?? 0) >= 1, 'opponent activeLadderGameCount');
      }));
    }
  }

  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    const mark = r.ok ? 'PASS' : 'FAIL';
    console.log(`${mark}  ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
  }
  console.log(`\n${results.length - failed.length}/${results.length} passed (ladderId=${ladderId}, ogs=${ogsMode})`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});