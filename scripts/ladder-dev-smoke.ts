#!/usr/bin/env npx tsx
/**
 * Live dev ladder smoke — uses test/fixtures/dev-test-players.json + authQuery.
 * OGS rank mode: auto-start challenge, pool/respond rejected, rankMode on get_ladder.
 *
 * Refresh Cognito refresh tokens in the manifest when you see "Refresh Token has expired".
 *
 *   npx tsx scripts/ladder-dev-smoke.ts
 *   npx tsx scripts/ladder-dev-smoke.ts --skip-matchmaking
 *
 * Matchmaking (default) requires both defense-slot transact paths when the dev board allows:
 *   - general_below (challenger rank ≥ defender + 2) — catches invalid ConditionExpression assembly
 *   - immediate_below (challenger rank = defender + 1)
 */
import { classifyDefenseSlot } from '../lib/ladders/defenseSlots.js';
import type { DefenseSlotKind } from '../lib/ladders/defenseSlots.js';
import {
  authQueryAsPlayer,
  loadDevTestPlayersManifest,
  manifestDefaults,
  resolveDevTestPlayersPath,
  type DevTestPlayersManifest,
} from '../lib/test/devTestPlayers.js';

type StepResult = { name: string; ok: boolean; detail?: string };

class SmokeChallengeExhaustedError extends Error {
  constructor(readonly attempts: string[]) {
    super(attempts.join('; '));
    this.name = 'SmokeChallengeExhaustedError';
  }
}

function onlyRematchOrOpenGameBlocks(attempts: string[]): boolean {
  return attempts.length > 0 && attempts.every((line) => {
    const low = line.toLowerCase();
    return low.includes('rematch cooldown') || low.includes('open ladder game');
  });
}
type LadderPlayerKey = 'me' | 't1' | 't2' | 't3';
type BoardRow = { userid: string; rank?: number; canChallenge?: boolean };

type SmokeChallengeCandidate = {
  issuerKey: LadderPlayerKey;
  issuerRank: number;
  opponentId: string;
  opponentRank: number;
  slotKind: DefenseSlotKind;
};

const skipMatchmaking = process.argv.includes('--skip-matchmaking');
const ladderPlayerKeys: readonly LadderPlayerKey[] = ['me', 't1', 't2', 't3'];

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

async function collectOgsChallengeCandidates(
  manifest: DevTestPlayersManifest,
  ladderId: string,
): Promise<SmokeChallengeCandidate[]> {
  const candidates: SmokeChallengeCandidate[] = [];
  for (const issuerKey of ladderPlayerKeys) {
    const issuerId = manifest.players[issuerKey]?.userId;
    if (issuerId === undefined) {
      continue;
    }
    const boardResp = await authQueryAsPlayer(manifest, issuerKey, 'get_ladder', { ladderId });
    if (!boardResp.ok) {
      continue;
    }
    const data = boardResp.data as {
      board?: BoardRow[];
      viewer?: { rank?: number };
    };
    const issuerRank = data.viewer?.rank;
    if (issuerRank === undefined) {
      continue;
    }
    for (const row of data.board ?? []) {
      if (row.userid === issuerId || row.canChallenge !== true || row.rank === undefined) {
        continue;
      }
      const slotKind = classifyDefenseSlot(issuerRank, row.rank);
      if (slotKind === undefined) {
        continue;
      }
      candidates.push({
        issuerKey,
        issuerRank,
        opponentId: row.userid,
        opponentRank: row.rank,
        slotKind,
      });
    }
  }
  return candidates;
}

function candidatesForSlot(
  candidates: SmokeChallengeCandidate[],
  slotKind: DefenseSlotKind,
  usedPairKeys: Set<string>,
): SmokeChallengeCandidate[] {
  return candidates.filter((c) => {
    if (c.slotKind !== slotKind) {
      return false;
    }
    const pairKey = `${c.issuerKey}:${c.opponentId}`;
    return !usedPairKeys.has(pairKey);
  });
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

  for (const key of ladderPlayerKeys) {
    assert(manifest.players[key]?.refreshToken || manifest.players[key]?.idToken, `player ${key} has no auth`);
  }

  const results: StepResult[] = [];
  let metaGame = 'amazons';
  let boardUserIds: string[] = [];
  let challengeIssuerKey: LadderPlayerKey | undefined;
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

  for (const key of ladderPlayerKeys) {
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
  let generalBelowSkippedRematch = false;
  let immediateBelowSkippedRematch = false;
  const usedChallengePairs = new Set<string>();

  async function trySmokeChallenge(
    candidate: SmokeChallengeCandidate,
    stepLabel: string,
  ): Promise<'ok' | 'frozen' | string> {
    const r = await authQueryAsPlayer(manifest, candidate.issuerKey, 'new_ladder_challenge', {
      ladderId,
      opponentId: candidate.opponentId,
      comment: `ladder-dev-smoke-ogs-${stepLabel}`,
    });
    const msg = r.message ?? 'failed';
    if (msg.toLowerCase().includes('frozen')) {
      challengesFrozen = true;
      return 'frozen';
    }
    if (!r.ok) {
      return `${candidate.issuerKey} rank ${candidate.issuerRank} → ${candidate.opponentId} rank ${candidate.opponentRank}: ${msg}`;
    }
    const data = r.data as { gameId?: string };
    if (typeof data.gameId !== 'string' || data.gameId.length === 0) {
      return `${candidate.issuerKey}→${candidate.opponentId}: missing gameId`;
    }
    challengeIssuerKey = candidate.issuerKey;
    challengeOpponentId = candidate.opponentId;
    usedChallengePairs.add(`${candidate.issuerKey}:${candidate.opponentId}`);
    return 'ok';
  }

  async function runSlotKindChallenges(
    candidates: SmokeChallengeCandidate[],
    slotKind: DefenseSlotKind,
    stepLabel: string,
    emptyMessage: string,
  ): Promise<void> {
    const pool = candidatesForSlot(candidates, slotKind, usedChallengePairs);
    assert(pool.length > 0, emptyMessage);
    const errors: string[] = [];
    for (const candidate of pool) {
      const outcome = await trySmokeChallenge(candidate, stepLabel);
      if (outcome === 'frozen') {
        return;
      }
      if (outcome === 'ok') {
        return;
      }
      errors.push(outcome);
    }
    throw new SmokeChallengeExhaustedError(errors);
  }

  async function runSlotKindChallengesOrSkipRematch(
    candidates: SmokeChallengeCandidate[],
    slotKind: DefenseSlotKind,
    stepLabel: string,
    emptyMessage: string,
  ): Promise<'ok' | 'frozen' | 'skipped_rematch'> {
    try {
      await runSlotKindChallenges(candidates, slotKind, stepLabel, emptyMessage);
      return 'ok';
    } catch (err) {
      if (err instanceof SmokeChallengeExhaustedError && onlyRematchOrOpenGameBlocks(err.attempts)) {
        return 'skipped_rematch';
      }
      throw err;
    }
  }

  if (!skipMatchmaking && ogsMode) {
    let ogsCandidates: SmokeChallengeCandidate[] = [];

    results.push(await step('new_ladder_challenge — general_below (≥2 rungs, defender transact)', async () => {
      ogsCandidates = await collectOgsChallengeCandidates(manifest, ladderId);
      if (await runSlotKindChallengesOrSkipRematch(
        ogsCandidates,
        'general_below',
        'general-below',
        'no general_below canChallenge pair on dev board (need active ladder with rank gap ≥ 2 and open defense slot)',
      ) === 'skipped_rematch') {
        generalBelowSkippedRematch = true;
      }
    }));

    results.push(await step('new_ladder_challenge — immediate_below (rank+1 pursuer transact)', async () => {
      if (challengesFrozen) {
        return;
      }
      if (ogsCandidates.length === 0) {
        ogsCandidates = await collectOgsChallengeCandidates(manifest, ladderId);
      }
      if (await runSlotKindChallengesOrSkipRematch(
        ogsCandidates,
        'immediate_below',
        'immediate-below',
        'no immediate_below canChallenge pair on dev board (need pursuer exactly one rank below defender)',
      ) === 'skipped_rematch') {
        immediateBelowSkippedRematch = true;
      }
    }));

    if (!challengesFrozen) {
      results.push(await step('new_ladder_challenge — transact path coverage', async () => {
        assert(
          challengeIssuerKey !== undefined,
          'no challenge started: all general_below and immediate_below pairs were in rematch/open-game cooldown on dev (wait or use a fresher ladder)',
        );
        assert(
          !generalBelowSkippedRematch,
          'general_below transact was not exercised — need a canChallenge pair with rank gap ≥ 2 not in rematch cooldown',
        );
      }));
    }

    if (challengesFrozen) {
      results.push(await step('new_ladder_challenge — frozen (rollover window)', async () => {
        const r = await authQueryAsPlayer(manifest, 't1', 'new_ladder_challenge', {
          ladderId,
          opponentId: manifest.players.me?.userId ?? manifest.players.t1?.userId!,
          comment: 'ladder-dev-smoke-frozen-check',
        });
        expectQueryError(r, 'frozen');
      }));
    } else if (challengeIssuerKey !== undefined && challengeOpponentId !== undefined) {
      const issuerKey = challengeIssuerKey;
      const issuerId = manifest.players[issuerKey]?.userId!;
      const opponentId = challengeOpponentId;

      results.push(await step('get_ladder — active game counts bumped after challenge', async () => {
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
  if (generalBelowSkippedRematch) {
    console.log('WARN  general_below transact not exercised — all 2+ rung pairs on dev were in rematch/open-game cooldown');
  }
  if (immediateBelowSkippedRematch) {
    console.log('WARN  immediate_below transact not exercised — all rank+1 pairs on dev were in rematch/open-game cooldown');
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