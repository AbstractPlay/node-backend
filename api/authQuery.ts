import type { PartialClaims } from '../lib/api/types.js';
import { rpcParsKeyList } from '../lib/api/rpcAccessLog.js';
import { runAuthQuery } from './routes/auth/index.js';

export const authQuery = async (event: {
  body: { query: any; pars: any };
  cognitoPoolClaims: PartialClaims;
  requestContext?: {
    requestId?: string;
    authorizer?: { claims?: { sub?: string } };
  };
}) => {
  return runAuthQuery(
    event.body.query,
    event.cognitoPoolClaims,
    event.body.pars,
    {
      requestId: event.requestContext?.requestId,
      parsKeys: rpcParsKeyList(event.body.pars),
    },
  );
};