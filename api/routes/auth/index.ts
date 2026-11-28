import { headers } from '../../../lib/api/http.js';
import type { ApiHandlerResult } from '../../../lib/api/routeTypes.js';
import type { PartialClaims } from '../../../lib/api/types.js';
import { analyticsAuthRoutes } from './analytics.js';
import { announcementsAuthRoutes } from './announcements.js';
import { vacationAuthRoutes } from './vacation.js';
import { arenaAuthRoutes } from './arena.js';
import { botsAuthRoutes } from './bots.js';
import { challengesAuthRoutes } from './challenges.js';
import { coreAuthRoutes } from './core.js';
import { eventsAuthRoutes } from './events.js';
import { tournamentsAuthRoutes } from './tournaments.js';
import { laddersAuthRoutes } from './ladders.js';
import { gamesAuthRoutes } from './games.js';
import { feedbackAuthRoutes } from './feedback.js';
import { marksAuthRoutes } from './marks.js';
import { notificationsAuthRoutes } from './notifications.js';
import { playgroundAuthRoutes } from './playground.js';
import { profileAuthRoutes } from './profile.js';
import { socialAuthRoutes } from './social.js';
import { logAuthQueryAccess, type RpcRateLimitLogFields } from '../../../lib/api/rpcAccessLog.js';
import { rateLimitExceededResponse } from '../../../lib/api/rateLimitResponse.js';
import { enforceAuthWriteRateLimit } from '../../../lib/rateLimit/authWriteLimits.js';
import { meDeprecatedResponse } from './shared.js';

export type AuthQueryLogContext = {
  requestId?: string;
  parsKeys?: string[];
};

export const authRoutes: Record<string, import('../../../lib/api/routeTypes.js').AuthRouteHandler> = {
  me: async () => meDeprecatedResponse(),
  ...profileAuthRoutes,
  ...botsAuthRoutes,
  ...socialAuthRoutes,
  ...challengesAuthRoutes,
  ...gamesAuthRoutes,
  ...arenaAuthRoutes,
  ...tournamentsAuthRoutes,
  ...laddersAuthRoutes,
  ...eventsAuthRoutes,
  ...coreAuthRoutes,
  ...notificationsAuthRoutes,
  ...playgroundAuthRoutes,
  ...marksAuthRoutes,
  ...analyticsAuthRoutes,
  ...feedbackAuthRoutes,
  ...announcementsAuthRoutes,
  ...vacationAuthRoutes,
};

export async function runAuthQuery(
  queryName: string | undefined,
  claims: PartialClaims,
  pars: any,
  logCtx?: AuthQueryLogContext,
): Promise<ApiHandlerResult> {
  const sub = claims.sub;
  const logAccess = (result: ApiHandlerResult, rateLimit?: RpcRateLimitLogFields) => {
    logAuthQueryAccess({
      query: queryName,
      sub,
      requestId: logCtx?.requestId,
      statusCode: result.statusCode,
      parsKeys: logCtx?.parsKeys,
      rateLimit,
    });
  };

  const handler = queryName ? authRoutes[queryName] : undefined;
  if (!handler) {
    const result: ApiHandlerResult = {
      statusCode: 500,
      body: JSON.stringify({
        message: `Unable to execute unknown query '${queryName}'`,
      }),
      headers,
    };
    logAccess(result);
    return result;
  }
  const rate = await enforceAuthWriteRateLimit(claims.sub, queryName);
  if (!rate.allowed) {
    const rateLimit = { scope: rate.scope, window: rate.window };
    console.warn(JSON.stringify({
      evt: 'auth_query_rate_limited',
      query: queryName,
      scope: rate.scope,
      window: rate.window,
      sub: claims.sub,
      requestId: logCtx?.requestId,
      parsKeys: logCtx?.parsKeys,
    }));
    const result = rateLimitExceededResponse();
    logAccess(result, rateLimit);
    return result;
  }
  const handlerResult = await handler(claims, pars);
  const result = handlerResult ?? {
    statusCode: 500,
    body: JSON.stringify({ message: 'Handler returned no response' }),
    headers,
  };
  logAccess(result);
  return result;
}
