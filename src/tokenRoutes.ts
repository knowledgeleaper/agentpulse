import type { IncomingMessage } from 'node:http';
import { apiTokensFor } from './apiTokens.ts';
import { getBearerToken, hashToken } from './auth.ts';
import type { AnalyticsStore } from './db.ts';
import type { AuthContext } from './types.ts';

export interface TokenAnswer { status: number; body: unknown }

// The operator's AGENTPULSE_API_TOKEN lives in the environment, not the database, so it can't be rotated here
const isEnvToken = (auth: AuthContext) => auth.user.id === 0;

export function rotationFor(store: AnalyticsStore, auth: AuthContext, req: IncomingMessage): (() => { token: string; revoked: number }) | undefined {
  if (isEnvToken(auth)) return undefined;
  if (auth.via === 'session') return () => apiTokensFor(store.db).rotate(auth.user.id);
  const bearer = getBearerToken(req);
  return bearer ? () => apiTokensFor(store.db).rotate(auth.user.id, hashToken(bearer)) : undefined;
}

export function answerRotate(store: AnalyticsStore, auth: AuthContext, req: IncomingMessage, publicUrl: string): TokenAnswer {
  const rotate = rotationFor(store, auth, req);
  if (!rotate) return { status: 400, body: { error: 'This token is set in the server environment; change AGENTPULSE_API_TOKEN instead.' } };
  const { token, revoked } = rotate();
  return {
    status: 201,
    body: {
      token,
      revoked,
      note: auth.via === 'session'
        ? 'All your previous API tokens stopped working. Update anything that used them.'
        : 'The token you called with stopped working. Update anything that used it.',
      mcp: { url: `${publicUrl}/mcp`, header: `Authorization: Bearer ${token}` },
    },
  };
}

export function answerListTokens(store: AnalyticsStore, auth: AuthContext): TokenAnswer {
  if (isEnvToken(auth)) return { status: 200, body: { tokens: [] } };
  return { status: 200, body: { tokens: apiTokensFor(store.db).list(auth.user.id) } };
}
