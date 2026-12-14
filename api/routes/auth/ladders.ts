import type { AuthRouteHandler } from '../../../lib/api/routeTypes.js';
import {
  handleGetLadder,
  handleGetLadderActivity,
  handleJoinLadder,
  handleLeaveLadder,
  handleNewLadder,
  handleNewLadderChallenge,
  handleSubmitLadderComment,
} from '../../../lib/ladders/handlers.js';
import {
  handleInviteToLadder,
} from '../../../lib/invites/handlers.js';
import { bindAuth } from './shared.js';

export const laddersAuthRoutes: Record<string, AuthRouteHandler> = {
  new_ladder: bindAuth(handleNewLadder),
  join_ladder: bindAuth(handleJoinLadder),
  leave_ladder: bindAuth(handleLeaveLadder),
  get_ladder: bindAuth((userid, pars) => handleGetLadder(pars, userid)),
  get_ladder_activity: bindAuth((_userid, pars) => handleGetLadderActivity(pars)),
  new_ladder_challenge: bindAuth(handleNewLadderChallenge),
  submit_ladder_comment: bindAuth(handleSubmitLadderComment),
  invite_to_ladder: bindAuth(handleInviteToLadder),
};