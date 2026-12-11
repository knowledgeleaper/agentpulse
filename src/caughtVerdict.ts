import type { AnalyticsStore } from './db.ts';
import { ACTOR_LABELS } from './demoPage.ts';

export interface Verdict { actorType: string; actorName: string; surface: string; kind: string; ranJs: boolean }

// Only the visit's own random trace id unlocks its verdict, and only for a day
const MAX_AGE_MS = 86_400_000;

export function verdictFor(store: AnalyticsStore, siteId: string, traceId: string): Verdict | undefined {
  if (!/^[0-9a-f-]{36}$/i.test(traceId)) return undefined;
  const row = store.db
    .prepare("SELECT actor_type AS actorType, actor_name AS actorName, surface, timestamp FROM events WHERE site_id = ? AND trace_id = ? AND event_name = 'pageview' LIMIT 1")
    .get(siteId, traceId) as { actorType: string; actorName: string; surface: string; timestamp: string } | undefined;
  if (!row || Date.now() - Date.parse(row.timestamp) > MAX_AGE_MS) return undefined;
  return {
    actorType: row.actorType,
    // Which checks fired stays private: telling a bot why it was caught teaches it what to change
    actorName: row.actorType === 'human' ? 'Person' : row.actorType === 'unconfirmed_browser' ? 'An unconfirmed browser' : row.actorName,
    surface: row.surface,
    kind: ACTOR_LABELS[row.actorType]?.label ?? row.actorType,
    ranJs: row.surface === 'web_js',
  };
}
