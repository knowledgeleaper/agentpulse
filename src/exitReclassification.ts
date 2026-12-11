import type { DatabaseSync } from 'node:sqlite';
import type { ClassificationResult, IngestPayload } from './types.ts';

// A page view is classified as the page loads, before any mouse has moved. When the visitor leaves, the page script
// reports what it saw; if that gives automation away, the view is recounted. It only ever moves towards "agent".
export function recountViewOnExit(db: DatabaseSync, siteId: string, payload: IngestPayload, verdict: ClassificationResult): void {
  if (payload.surface !== 'web_js' || payload.eventName !== 'page_exit' || !payload.traceId) return;
  if (verdict.actorType !== 'browser_agent') return;
  db.prepare(
    `UPDATE events SET actor_type = ?, actor_name = ?, confidence = ?,
       props_json = json_set(props_json, '$.recounted_on_exit', json(?))
     WHERE site_id = ? AND trace_id = ? AND event_name = 'pageview' AND actor_type IN ('human', 'unconfirmed_browser')`
  ).run(verdict.actorType, verdict.actorName, verdict.confidence, JSON.stringify(verdict.reasons), siteId, payload.traceId);
}
