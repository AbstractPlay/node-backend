import type { AuthRouteHandler } from '../../../lib/api/routeTypes.js';
import {
  newChallenge,
  respondedChallenge,
  revokeChallenge,
} from '../../../lib/challenges/authHandlers.js';
import { openChallengeCountsAuth } from '../../../lib/challenges/openChallengeCounts.js';
import { getChallengePositionPreviewAuth } from '../../../lib/challenges/startPositionPreview.js';
import { bindAuth } from './shared.js';

export const challengesAuthRoutes: Record<string, AuthRouteHandler> = {
  new_challenge: bindAuth(newChallenge),
  challenge_revoke: bindAuth(revokeChallenge),
  challenge_response: bindAuth(respondedChallenge),
  get_challenge_position_preview: bindAuth(getChallengePositionPreviewAuth),
  open_challenge_counts: bindAuth(openChallengeCountsAuth),
};
