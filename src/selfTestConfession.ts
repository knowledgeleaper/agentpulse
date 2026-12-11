import { toBotTool } from './botTools.ts';
import { verdictFor } from './caughtVerdict.ts';
import { confessionsFor } from './confessions.ts';
import type { AnalyticsStore } from './db.ts';
import { selfSiteId } from './selfTracking.ts';

// Records one of AgentPulse's own attempts on /caught; run from the server's command line only
export function recordSelfTest(store: AnalyticsStore, traceId: string, tool: string, note: string): string {
  const siteId = selfSiteId();
  const verdict = verdictFor(store, siteId, traceId);
  if (!verdict) throw new Error(`No visit to /caught with trace ${traceId} in the last day`);
  if (!note.trim()) throw new Error('Describe the attempt with --note');
  const added = confessionsFor(store.db).addSelfTest(
    { traceId, siteId, tool: toBotTool(tool), actorType: verdict.actorType, actorName: verdict.actorName, surface: verdict.surface },
    note.trim().slice(0, 200)
  );
  if (!added) throw new Error(`Trace ${traceId} already has a confession`);
  return verdict.actorType === 'human' ? 'got past (counted as a person)' : `caught (${verdict.actorName})`;
}
