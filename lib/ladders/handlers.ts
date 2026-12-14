import { headers, formatReturnError } from '../api/http.js';
import type { LambdaHttpResponse } from '../api/http.js';
import { formatLadderDisplayName } from './displayName.js';
import {
  buildLadderBoard,
  buildLadderViewer,
  getLadderRecord,
  ladderToListItem,
  listAllLadders,
  queryLadderPlayers,
} from './ladderStore.js';
import { joinLadderMembership, leaveLadderMembership } from './membership.js';
import { createLadder } from './newLadder.js';
import { issueLadderChallenge } from './ladderChallenge.js';
import { getLadderCommentsItem, submitLadderComment } from './ladderComments.js';
import { ddbDocClient } from '../ddb.js';
import { getLadderActivityData } from './activity.js';
import { rankReachDefenderWindow } from './rankReach.js';
import { effectiveOgsLadderTuning } from './ogsTuning.js';
import { batchResolveLadderBoardDisplayNames } from './boardPlayerNames.js';
import {
  batchOpenLadderGamesBetweenViewerAndOpponents,
  ogsBoardBlockOpenGamesBetweenViewer,
} from './ogsBoardEligibility.js';
import { displayRankForActiveMember } from './rankBoard.js';

function jsonOk(body: unknown): LambdaHttpResponse {
  return {
    statusCode: 200,
    body: JSON.stringify(body),
    headers,
  };
}

function clientError(status: number, body: Record<string, unknown>): LambdaHttpResponse {
  return {
    statusCode: status,
    body: JSON.stringify(body),
    headers,
  };
}

export async function handleNewLadder(
  userid: string,
  pars: { metaGame?: string; variants?: string[] },
): Promise<LambdaHttpResponse> {
  if (pars.metaGame === undefined || pars.variants === undefined) {
    return formatReturnError('metaGame and variants are required');
  }
  const result = await createLadder(userid, pars.metaGame, pars.variants);
  if (!result.ok) {
    if (result.existingLadderId !== undefined) {
      return clientError(409, {
        message: result.message,
        existingLadderId: result.existingLadderId,
        seriesKey: result.seriesKey,
        displayName: formatLadderDisplayName(pars.metaGame, pars.variants),
      });
    }
    return formatReturnError(result.message);
  }
  return jsonOk({
    message: 'Ladder created',
    ladderId: result.ladderId,
    displayName: result.displayName,
  });
}

export async function handleJoinLadder(
  userid: string,
  pars: { ladderId?: string },
): Promise<LambdaHttpResponse> {
  if (pars.ladderId === undefined) {
    return formatReturnError('ladderId is required');
  }
  const result = await joinLadderMembership(pars.ladderId, userid);
  if (!result.ok) {
    return formatReturnError(result.message);
  }
  return jsonOk({ message: 'Joined ladder', ladderId: pars.ladderId });
}

export async function handleLeaveLadder(
  userid: string,
  pars: { ladderId?: string },
): Promise<LambdaHttpResponse> {
  if (pars.ladderId === undefined) {
    return formatReturnError('ladderId is required');
  }
  const result = await leaveLadderMembership(pars.ladderId, userid);
  if (!result.ok) {
    return formatReturnError(result.message);
  }
  return jsonOk({ message: 'Left ladder', ladderId: pars.ladderId });
}

export async function handleGetLadder(
  pars: { ladderId?: string },
  viewerUserId?: string,
): Promise<LambdaHttpResponse> {
  if (pars.ladderId === undefined) {
    return formatReturnError('ladderId is required');
  }
  const ladder = await getLadderRecord(pars.ladderId);
  if (ladder === undefined) {
    return formatReturnError(`Ladder ${pars.ladderId} not found`);
  }
  const players = await queryLadderPlayers(pars.ladderId);
  const tableName = process.env.ABSTRACT_PLAY_TABLE!;
  const viewerRow = viewerUserId
    ? players.find((p) => p.userid === viewerUserId)
    : undefined;
  let board = buildLadderBoard(players, 500, { ladder, viewer: viewerRow });
  if (
    viewerUserId !== undefined
    && viewerRow?.membershipStatus === 'active'
  ) {
    const opponentIds = board
      .filter((row) => row.userid !== viewerUserId)
      .map((row) => row.userid);
    const openByOpponent = await batchOpenLadderGamesBetweenViewerAndOpponents(
      ddbDocClient,
      tableName,
      pars.ladderId!,
      viewerUserId,
      opponentIds,
    );
    board = ogsBoardBlockOpenGamesBetweenViewer(
      board,
      viewerUserId,
      openByOpponent,
    );
  }
  const viewer = buildLadderViewer(players, viewerUserId, ladder);
  const comments = await getLadderCommentsItem(pars.ladderId);
  let matchmaking: Record<string, unknown> = { rankMode: 'ogs' };
  if (viewerRow !== undefined && viewerRow.membershipStatus === 'active') {
    const viewerRank = displayRankForActiveMember(ladder, players, viewerRow.userid);
    if (viewerRank !== undefined) {
      matchmaking = {
        rankReach: rankReachDefenderWindow(viewerRank, effectiveOgsLadderTuning().challengeReachRungs),
        rankMode: 'ogs',
      };
    }
  }
  const displayNames = await batchResolveLadderBoardDisplayNames(
    ddbDocClient,
    tableName,
    board.map((row) => row.userid),
  );
  const boardWithNames = board.map((row) => ({
    ...row,
    displayName: displayNames.get(row.userid),
  }));
  return jsonOk({
    ladder: {
      ladderId: ladder.id,
      displayName: formatLadderDisplayName(ladder.metaGame, ladder.variants),
      metaGame: ladder.metaGame,
      variants: ladder.variants,
      status: ladder.status,
      activeMemberCount: ladder.activeMemberCount,
      minActiveMembers: ladder.minActiveMembers,
      everActivated: ladder.everActivated,
    },
    board: boardWithNames,
    viewer,
    comments,
    matchmaking,
  });
}

export async function handleGetLadderActivity(
  pars: { ladderId?: string },
): Promise<LambdaHttpResponse> {
  if (pars.ladderId === undefined) {
    return formatReturnError('ladderId is required');
  }
  const activity = await getLadderActivityData(pars.ladderId);
  if (activity === undefined) {
    return formatReturnError(`Ladder ${pars.ladderId} not found`);
  }
  return jsonOk(activity);
}

export async function handleGetLadders(
  pars: { metaGame?: string; status?: string },
): Promise<LambdaHttpResponse> {
  let ladders = await listAllLadders();
  if (pars.metaGame !== undefined && pars.metaGame !== '') {
    ladders = ladders.filter((l) => l.metaGame === pars.metaGame);
  }
  if (pars.status !== undefined && pars.status !== '') {
    ladders = ladders.filter((l) => l.status === pars.status);
  }
  return jsonOk({
    ladders: ladders.map(ladderToListItem),
  });
}

export async function handleNewLadderChallenge(
  userid: string,
  pars: {
    ladderId?: string;
    opponentId?: string;
    nearestAnyway?: boolean;
    comment?: string;
  },
): Promise<LambdaHttpResponse> {
  if (pars.ladderId === undefined) {
    return formatReturnError('ladderId is required');
  }
  return issueLadderChallenge(userid, {
    ladderId: pars.ladderId,
    opponentId: pars.opponentId,
    nearestAnyway: pars.nearestAnyway,
    comment: pars.comment,
  });
}

export async function handleSubmitLadderComment(
  userid: string,
  pars: { ladderId?: string; comment?: string },
): Promise<LambdaHttpResponse> {
  return submitLadderComment(userid, pars);
}