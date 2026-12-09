import type { AuthRouteHandler } from '../../../lib/api/routeTypes.js';
import {
  endATournament,
  joinTournament,
  newTournament,
  withdrawTournament,
} from '../../../lib/tournaments/authHandlers.js';
import { submitTournamentComment } from '../../../lib/tournaments/tournamentComments.js';
import { handleInviteToTournament } from '../../../lib/invites/handlers.js';
import { bindAuth } from './shared.js';

export const tournamentsAuthRoutes: Record<string, AuthRouteHandler> = {
  new_tournament: bindAuth(newTournament),
  join_tournament: bindAuth(joinTournament),
  withdraw_tournament: bindAuth(withdrawTournament),
  end_tournament: bindAuth(endATournament),
  submit_tournament_comment: bindAuth(submitTournamentComment),
  invite_to_tournament: bindAuth(handleInviteToTournament),
};
