/** Lightweight RPC access lines for CloudWatch (no full API Gateway events). */

import type { RateLimitWindow } from '../rateLimit/fixedWindow.js';

export function rpcParsKeyList(pars: unknown): string[] {
  if (!pars || typeof pars !== 'object' || Array.isArray(pars)) {
    return [];
  }
  return Object.keys(pars as Record<string, unknown>)
    .filter((k) => k !== '_clientIp')
    .sort();
}

export type RpcRateLimitLogFields = {
  scope: string;
  window: RateLimitWindow;
};

export function logPublicQueryAccess(record: {
  httpMethod: string;
  query?: string;
  sourceIp?: string;
  requestId?: string;
  parsKeys?: string[];
  statusCode?: number;
  rateLimit?: RpcRateLimitLogFields;
  error?: string;
}): void {
  console.log(JSON.stringify({ evt: 'public_query', ...record }));
}

export function logAuthQueryAccess(record: {
  query?: string;
  sub?: string;
  requestId?: string;
  statusCode?: number;
  parsKeys?: string[];
  rateLimit?: RpcRateLimitLogFields;
}): void {
  console.log(JSON.stringify({ evt: 'auth_query', ...record }));
}