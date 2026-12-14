import { formatReturnError } from '../api/http.js';
import type { LambdaHttpResponse } from '../api/http.js';
import { ddbDocClient } from '../ddb.js';
import { createLadderGame } from './createLadderGame.js';
import { isLadderChallengesFrozen } from './ladderChallengesFrozen.js';
import {
  defenseSlotKindForPair,
  ogsEligibilityMessage,
  opponentPassesOgsLadderGuards,
} from './ogsEligibility.js';
import { headers } from '../api/http.js';
import {
  assertActiveLadderMember,
  assertLadderMatchmakingOpen,
} from './eligibility.js';
import { getLadderPlayer, getLadderRecord } from './ladderStore.js';
import { getParticipants } from '../participants.js';
import { isBlankDisplayName } from '../userDisplayName.js';

const TABLE = () => process.env.ABSTRACT_PLAY_TABLE!;

export async function issueLadderChallenge(
  userid: string,
  pars: {
    ladderId: string;
    opponentId?: string;
    nearestAnyway?: boolean;
    comment?: string;
  },
): Promise<LambdaHttpResponse> {
  if (isLadderChallengesFrozen()) {
    return errorResponse('Ladder challenges are temporarily frozen for maintenance.');
  }
  if (pars.nearestAnyway === true) {
    return errorResponse('Nearest-player challenge is not used on rank ladders.');
  }
  const ladderId = pars.ladderId;
  const opponentId = pars.opponentId;
  if (opponentId === undefined || opponentId === '') {
    return errorResponse('opponentId is required');
  }
  const now = Date.now();
  const ladder = await getLadderRecord(ladderId);
  if (ladder === undefined) {
    return errorResponse(ogsEligibilityMessage('ladder_not_found'));
  }
  const open = assertLadderMatchmakingOpen(ladder);
  if (open !== null) {
    return errorResponse(ogsEligibilityMessage(open));
  }
  const caller = await getLadderPlayer(ladderId, userid);
  const memberErr = assertActiveLadderMember(caller);
  if (memberErr !== null || caller === undefined) {
    return errorResponse(ogsEligibilityMessage(memberErr ?? 'not_active_member'));
  }
  const opponent = await getLadderPlayer(ladderId, opponentId);
  if (opponent === undefined) {
    return errorResponse(ogsEligibilityMessage('opponent_not_active_member'));
  }
  const guard = await opponentPassesOgsLadderGuards({
    client: ddbDocClient,
    tableName: TABLE(),
    ladder,
    caller,
    opponent,
    now,
  });
  if (guard !== null) {
    return errorResponse(ogsEligibilityMessage(guard));
  }
  const slotKind = defenseSlotKindForPair(caller, opponent);
  if (slotKind === undefined) {
    return errorResponse(ogsEligibilityMessage('no_defense_slot'));
  }
  const parts = await getParticipants([userid, opponentId]);
  const challenger = parts.find((p) => p.id === userid);
  const challengee = parts.find((p) => p.id === opponentId);
  if (!challenger || !challengee) {
    return errorResponse('Opponent not found');
  }
  if (isBlankDisplayName(challengee.name)) {
    return errorResponse('Opponent has not completed registration.');
  }
  try {
    const { gameId } = await createLadderGame({
      client: ddbDocClient,
      tableName: TABLE(),
      ladderId,
      players: [
        { id: challenger.id, name: challenger.name, time: 0 },
        { id: challengee.id, name: challengee.name, time: 0 },
      ],
      now,
      ogs: {
        challengerId: userid,
        defenderId: opponentId,
        defenseSlotKind: slotKind,
      },
    });
    return {
      statusCode: 200,
      body: JSON.stringify({ gameId, message: 'Ladder game started' }),
      headers,
    };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'TransactionCanceledException') {
      return errorResponse('Unable to start ladder game — opponent may have no defense slot left.');
    }
    console.error('issueLadderChallenge createLadderGame failed', err);
    return errorResponse('Unable to start ladder game.');
  }
}

function errorResponse(message: string): LambdaHttpResponse {
  return formatReturnError(message);
}