import { randomUUID } from 'node:crypto';
import { signatureAgentHost } from './signedAgents.ts';
import type { BehavioralSignals, IngestPayload } from './types.ts';

export interface EdgeRequestContext {
  siteId?: string;
  method: string;
  path: string;
  userAgent?: string;
  ip?: string;
  referrer?: string;
  acceptHeader?: string;
  statusCode: number;
  bytesOut?: number;
  durationMs?: number;
  htmlBodySample?: string;
  // The request's Sec-Fetch-Mode and Sec-Fetch-Dest; pass them to catch bots posing as browsers
  secFetch?: { mode?: string; dest?: string };
  // The raw Signature-Agent header, sent by agents that sign requests with Web Bot Auth
  signatureAgent?: string;
}

/**
 * Detects whether an HTML response is likely an unhydrated JS-only SPA shell
 * that AI fetchers without a full browser cannot read.
 */
export function detectEmptyShell(htmlBody?: string): boolean {
  if (!htmlBody) return false;
  const trimmed = htmlBody.trim();
  if (!trimmed.includes('<html') && !trimmed.includes('<div')) return false;
  const textOnly = trimmed
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return textOnly.length < 120 && /id=["'](root|app|__next)["']/i.test(trimmed);
}

function edgeBehavior(emptyShell: boolean, ctx: EdgeRequestContext): BehavioralSignals | undefined {
  const signer = signatureAgentHost(ctx.signatureAgent);
  if (!emptyShell && !ctx.secFetch && !signer) return undefined;
  return {
    ...(emptyShell ? { emptyShell: true } : {}),
    ...(ctx.secFetch ? { secFetch: { mode: ctx.secFetch.mode ?? null, dest: ctx.secFetch.dest ?? null } } : {}),
    ...(signer ? { signatureAgent: signer } : {}),
  };
}

/**
 * Builds an AgentPulse http_edge payload and returns a traceId to inject into
 * <meta name="agentpulse-trace" content="..."> so Browser JS events deduplicate cleanly.
 */
export function buildEdgeEvent(ctx: EdgeRequestContext): {
  traceId: string;
  payload: IngestPayload;
} {
  const traceId = randomUUID();
  const emptyShell = detectEmptyShell(ctx.htmlBodySample);

  return {
    traceId,
    payload: {
      siteId: ctx.siteId ?? 'default',
      traceId,
      surface: 'http_edge',
      eventName: 'pageview',
      path: ctx.path,
      referrer: ctx.referrer,
      userAgent: ctx.userAgent,
      ip: ctx.ip,
      acceptHeader: ctx.acceptHeader,
      statusCode: ctx.statusCode,
      bytesOut: ctx.bytesOut,
      durationMs: ctx.durationMs,
      behavior: edgeBehavior(emptyShell, ctx),
      props: { method: ctx.method },
    },
  };
}
