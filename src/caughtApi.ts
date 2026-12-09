import { toBotTool } from './botTools.ts';
import { verdictFor } from './caughtVerdict.ts';
import type { ConfessionStore } from './confessions.ts';
import type { AnalyticsStore } from './db.ts';
import { IngestRateLimit } from './ingestRateLimit.ts';

export interface ApiAnswer { status: number; body: unknown }

const confessLimit = new IngestRateLimit(1, 30);

export function answerVerdict(store: AnalyticsStore, siteId: string, traceId: string | null): ApiAnswer {
  const verdict = traceId ? verdictFor(store, siteId, traceId) : undefined;
  return verdict ? { status: 200, body: verdict } : { status: 404, body: { error: 'No recorded visit with that trace id in the last day' } };
}

export function answerConfession(store: AnalyticsStore, confessions: ConfessionStore, siteId: string, raw: string): ApiAnswer {
  if (confessLimit.take('confess', 1)) return { status: 429, body: { error: 'Too many confessions; try again shortly' } };
  let input: { traceId?: unknown; tool?: unknown };
  try {
    input = JSON.parse(raw) as typeof input;
  } catch {
    return { status: 400, body: { error: 'Send JSON: {"traceId": "...", "tool": "..."}' } };
  }
  const traceId = typeof input.traceId === 'string' ? input.traceId : '';
  const verdict = verdictFor(store, siteId, traceId);
  if (!verdict) return { status: 404, body: { error: 'No recorded visit with that trace id in the last day' } };
  const tool = toBotTool(input.tool);
  const added = confessions.add({ traceId, siteId, tool, actorType: verdict.actorType, actorName: verdict.actorName, surface: verdict.surface });
  if (!added) return { status: 409, body: { error: 'This visit has already confessed' } };
  return { status: 201, body: { tool, gotPast: verdict.actorType === 'human', verdict } };
}
