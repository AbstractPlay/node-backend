import { gameinfo } from '@abstractplay/gameslib';
import { ddbDocClient } from '../ddb.js';
import { headers, formatReturnError, logGetItemError } from '../api/http.js';
import { queryStandingChallengesForMetaGame, type OpenChallengeRecord } from '../openChallengeQueries.js';
import { getPlayerRelationIds } from '../playerRelations.js';
import { variantsEqual } from '../resolveGameVariants.js';
import { validateChallengeVariantUids } from './variantUids.js';

export type OpenChallengeCountRow = OpenChallengeRecord & {
  numPlayers?: number;
  openSlots?: number;
  players?: { id?: string }[];
  variants?: string[];
  challenger?: { id?: string };
};

/** Joinable seats; matches front StandingChallenges row shaping. */
export function listableOpenSlots(challenge: OpenChallengeCountRow): number {
  if (challenge.openSlots !== undefined) {
    return challenge.openSlots;
  }
  const numPlayers = challenge.numPlayers ?? 2;
  const seated = challenge.players?.length ?? 1;
  return Math.max(0, numPlayers - seated);
}

export function isJoinableOpenChallenge(challenge: OpenChallengeCountRow): boolean {
  return listableOpenSlots(challenge) > 0;
}

export type ComputeOpenChallengeCountsOpts = {
  blockedChallengerIds?: readonly string[];
  /** Requester id — own issued open challenges are excluded from matchmaking counts. */
  excludeChallengerId?: string;
  numPlayers?: number;
  variants?: readonly string[];
};

export type OpenChallengeCounts = {
  metaGameCount: number;
  variantCount: number;
};

export function computeOpenChallengeCounts(
  items: readonly OpenChallengeCountRow[],
  opts: ComputeOpenChallengeCountsOpts = {},
): OpenChallengeCounts {
  const blocked = opts.blockedChallengerIds?.length
    ? new Set(opts.blockedChallengerIds)
    : undefined;

  const joinable = items.filter((row) => {
    if (!isJoinableOpenChallenge(row)) {
      return false;
    }
    const challengerId = row.challenger?.id;
    if (
      opts.excludeChallengerId !== undefined
      && challengerId === opts.excludeChallengerId
    ) {
      return false;
    }
    if (blocked !== undefined && challengerId !== undefined && blocked.has(challengerId)) {
      return false;
    }
    return true;
  });

  let variantCount = 0;
  if (opts.numPlayers !== undefined && opts.variants !== undefined) {
    variantCount = joinable.filter((row) => {
      if ((row.numPlayers ?? 2) !== opts.numPlayers) {
        return false;
      }
      return variantsEqual(row.variants ?? [], opts.variants ?? []);
    }).length;
  }

  return {
    metaGameCount: joinable.length,
    variantCount,
  };
}

export async function openChallengeCountsAuth(
  userId: string,
  pars: { metaGame?: string; numPlayers?: number; variants?: string[] },
) {
  if (!pars?.metaGame) {
    return formatReturnError('metaGame is required.');
  }
  const metaGame = pars.metaGame;
  if (!gameinfo.has(metaGame)) {
    return {
      statusCode: 400,
      body: JSON.stringify({ message: `Unknown metaGame: ${metaGame}` }),
      headers,
    };
  }

  const variants = pars.variants ?? [];
  const variantErr = validateChallengeVariantUids(metaGame, variants);
  if (variantErr) {
    return variantErr;
  }

  let numPlayers: number | undefined;
  if (pars.numPlayers !== undefined && pars.numPlayers !== null) {
    const n = Number(pars.numPlayers);
    if (!Number.isInteger(n) || n < 2) {
      return formatReturnError('numPlayers must be an integer >= 2 when provided.');
    }
    numPlayers = n;
  }

  const tableName = process.env.ABSTRACT_PLAY_TABLE!;
  try {
    const blockedByPromise = getPlayerRelationIds(userId, 'BLOCKEDBY#');
    const itemsPromise = queryStandingChallengesForMetaGame(ddbDocClient, tableName, metaGame);
    const [blockedBy, items] = await Promise.all([blockedByPromise, itemsPromise]);

    const counts = computeOpenChallengeCounts(items, {
      blockedChallengerIds: blockedBy,
      excludeChallengerId: userId,
      numPlayers,
      variants,
    });

    return {
      statusCode: 200,
      body: JSON.stringify(counts),
      headers,
    };
  } catch (error) {
    logGetItemError(error);
    return formatReturnError(`Unable to count open challenges for ${metaGame}`);
  }
}