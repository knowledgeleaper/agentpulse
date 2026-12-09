import type { AnalyticsStore } from './db.ts';
import type { SemanticMetricDefinition } from './metrics.ts';

const SESSIONS_CTE = `
  WITH session_events AS (
    SELECT session_id, actor_type, event_name, path, timestamp,
           ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY timestamp, id) AS first_rank,
           ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY timestamp DESC, id DESC) AS last_rank
    FROM events
    WHERE site_id = ? AND timestamp >= ? AND session_id IS NOT NULL
  ),
  sessions AS (
    SELECT session_id,
           MAX(CASE WHEN first_rank = 1 THEN actor_type END) AS actor_type,
           SUM(event_name = 'pageview') AS pageviews,
           (julianday(MAX(timestamp)) - julianday(MIN(timestamp))) * 86400 AS duration_sec
    FROM session_events
    GROUP BY session_id
  )`;

const round = (n: number | null, digits = 2) => Number((n ?? 0).toFixed(digits));

function topPages(store: AnalyticsStore, siteId: string, cutoff: string, rank: 'first_rank' | 'last_rank') {
  return store.db
    .prepare(
      `${SESSIONS_CTE}
       SELECT path, COUNT(*) AS sessions FROM session_events
       WHERE ${rank} = 1 GROUP BY path ORDER BY sessions DESC LIMIT 10`
    )
    .all(siteId, cutoff);
}

export const sessionSummary: SemanticMetricDefinition = {
  name: 'session_summary',
  description:
    'Browser sessions (30 idle minutes end one): count, pages per session, bounce rate (one page), duration, by actor type, plus top entry and exit pages.',
  compute: (store, siteId, windowHours) => {
    const cutoff = new Date(Date.now() - windowHours * 3600 * 1000).toISOString();
    const byActorType = (store.db
      .prepare(
        `${SESSIONS_CTE}
         SELECT actor_type AS actorType, COUNT(*) AS sessions, AVG(pageviews) AS pagesPerSession,
                AVG(pageviews <= 1) AS bounceRate, AVG(duration_sec) AS avgDurationSec
         FROM sessions GROUP BY actor_type ORDER BY sessions DESC`
      )
      .all(siteId, cutoff) as Array<{ actorType: string; sessions: number; pagesPerSession: number; bounceRate: number; avgDurationSec: number }>)
      .map((r) => ({
        actorType: r.actorType,
        sessions: r.sessions,
        pagesPerSession: round(r.pagesPerSession),
        bounceRate: round(r.bounceRate, 4),
        avgDurationSec: round(r.avgDurationSec, 1),
      }));
    return {
      sessions: byActorType.reduce((n, r) => n + r.sessions, 0),
      byActorType,
      entryPages: topPages(store, siteId, cutoff, 'first_rank'),
      exitPages: topPages(store, siteId, cutoff, 'last_rank'),
    };
  },
};
