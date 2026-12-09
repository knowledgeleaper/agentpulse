import type { AnalyticsStore } from './db.ts';

export interface SessionStep { timestamp: string; eventName: string; path: string; durationMs: number | null }

export interface SessionJourney {
  sessionId: string;
  actorType: string;
  actorName: string;
  started: string;
  lastSeen: string;
  durationSec: number;
  pageviews: number;
  steps: SessionStep[];
}

const MAX_STEPS = 100;

export function listSessionJourneys(store: AnalyticsStore, siteId: string, limit: number): SessionJourney[] {
  const sessions = store.db
    .prepare(
      `SELECT session_id AS sessionId, MIN(timestamp) AS started, MAX(timestamp) AS lastSeen,
              SUM(event_name = 'pageview') AS pageviews
       FROM events WHERE site_id = ? AND session_id IS NOT NULL
       GROUP BY session_id ORDER BY lastSeen DESC LIMIT ?`
    )
    .all(siteId, limit) as Array<{ sessionId: string; started: string; lastSeen: string; pageviews: number }>;

  const stepsOf = store.db.prepare(
    `SELECT timestamp, event_name AS eventName, path, duration_ms AS durationMs, actor_type AS actorType, actor_name AS actorName
     FROM events WHERE site_id = ? AND session_id = ? ORDER BY timestamp, id LIMIT ${MAX_STEPS}`
  );

  return sessions.map((s) => {
    const rows = stepsOf.all(siteId, s.sessionId) as Array<SessionStep & { actorType: string; actorName: string }>;
    return {
      sessionId: s.sessionId,
      actorType: rows[0]?.actorType ?? 'unknown',
      actorName: rows[0]?.actorName ?? 'unknown',
      started: s.started,
      lastSeen: s.lastSeen,
      durationSec: Math.round((Date.parse(s.lastSeen) - Date.parse(s.started)) / 1000),
      pageviews: s.pageviews,
      steps: rows.map(({ timestamp, eventName, path, durationMs }) => ({ timestamp, eventName, path, durationMs })),
    };
  });
}
