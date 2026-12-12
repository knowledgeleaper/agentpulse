import type { DatabaseSync } from 'node:sqlite';

// People's sessions that switched a page to agent mode at least once since the given time
export function agentModeSessions(db: DatabaseSync, siteId: string, sinceIso: string): number {
  const row = db.prepare(`SELECT COUNT(DISTINCT session_id) AS n FROM events
    WHERE site_id = ? AND timestamp >= ? AND event_name = 'mode_toggle' AND actor_type = 'human'
      AND json_extract(props_json, '$.to') = 'agent'`).get(siteId, sinceIso) as { n: number };
  return row.n;
}
