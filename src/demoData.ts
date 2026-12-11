import { type NetworkBreakdown, networkBreakdown } from './networkBreakdown.ts';
import type { AnalyticsStore } from './db.ts';
import { buildOverviewReport } from './metrics.ts';
import { arrivalsBySource, type SourceRow } from './trafficSources.ts';

export type DemoRange = '24h' | '7d' | '30d';

export const DEMO_RANGES: Record<DemoRange, { hours: number; bucket: 'hour' | 'day'; label: string }> = {
  '24h': { hours: 24, bucket: 'hour', label: 'Last 24 hours' },
  '7d': { hours: 24 * 7, bucket: 'day', label: 'Last 7 days' },
  '30d': { hours: 24 * 30, bucket: 'day', label: 'Last 30 days' },
};

export interface DemoData {
  range: DemoRange;
  generatedAt: string;
  visits: number;
  people: number;
  unconfirmed: number;
  agents: number;
  agentShare: number;
  byActorType: Array<{ actorType: string; visits: number }>;
  namedAgents: Array<{ actorName: string; actorType: string; visits: number }>;
  networks: NetworkBreakdown;
  timeline: Array<{ bucket: string; people: number; agents: number; unconfirmed: number }>;
  topPages: Array<{ path: string; people: number; agents: number; unconfirmed: number }>;
  sources: SourceRow[];
  humanSessions: { sessions: number; pagesPerSession: number; avgDurationSec: number };
  readinessIssues: Array<{ path: string; issue: string; count: number }>;
}

const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; data: DemoData }>();

export const parseRange = (value: string | null): DemoRange => (value === '24h' || value === '30d' ? value : '7d');

// A visit is a pageview (edge fetch and browser pageview merged by traceId); page_exit and custom events don't count
const VISITS = "site_id = ? AND timestamp >= ? AND event_name = 'pageview'";
// Three groups: people (ran the page script), unconfirmed browsers (never did), and agents and bots (everything else)
const SPLIT = `SUM(actor_type = 'human') AS people, SUM(actor_type = 'unconfirmed_browser') AS unconfirmed,
  SUM(actor_type NOT IN ('human', 'unconfirmed_browser')) AS agents`;

function bucketKeys(range: DemoRange, now: number): string[] {
  const { hours, bucket } = DEMO_RANGES[range];
  const step = bucket === 'hour' ? 3_600_000 : 86_400_000;
  const count = bucket === 'hour' ? hours : hours / 24;
  const width = bucket === 'hour' ? 13 : 10;
  return Array.from({ length: count }, (_, i) => new Date(now - (count - 1 - i) * step).toISOString().slice(0, width));
}

function compute(store: AnalyticsStore, siteId: string, range: DemoRange): DemoData {
  const now = Date.now();
  const { hours, bucket } = DEMO_RANGES[range];
  const cutoff = new Date(now - hours * 3_600_000).toISOString();
  const db = store.db;

  const byActorType = db
    .prepare(`SELECT actor_type AS actorType, COUNT(*) AS visits FROM events WHERE ${VISITS} GROUP BY actor_type ORDER BY visits DESC`)
    .all(siteId, cutoff) as Array<{ actorType: string; visits: number }>;
  const people = byActorType.find((r) => r.actorType === 'human')?.visits ?? 0;
  const unconfirmed = byActorType.find((r) => r.actorType === 'unconfirmed_browser')?.visits ?? 0;
  const visits = byActorType.reduce((n, r) => n + r.visits, 0);

  const namedAgents = db
    .prepare(
      // A client the classifier doesn't recognise names itself, so a public page groups those rather than print them
      `SELECT CASE WHEN props_json LIKE '%unrecognized_non_browser%' THEN 'Unidentified clients' ELSE actor_name END AS actorName,
              actor_type AS actorType, COUNT(*) AS visits FROM events
       WHERE ${VISITS} AND actor_type NOT IN ('human', 'unconfirmed_browser') GROUP BY 1, 2 ORDER BY visits DESC LIMIT 12`
    )
    .all(siteId, cutoff) as DemoData['namedAgents'];

  const width = bucket === 'hour' ? 13 : 10;
  const rows = db
    .prepare(
      `SELECT substr(timestamp, 1, ${width}) AS bucket, ${SPLIT}
       FROM events WHERE ${VISITS} GROUP BY bucket`
    )
    .all(siteId, cutoff) as Array<{ bucket: string; people: number; agents: number; unconfirmed: number }>;
  const byBucket = new Map(rows.map((r) => [r.bucket, r]));
  const timeline = bucketKeys(range, now).map((key) => ({
    bucket: key,
    people: byBucket.get(key)?.people ?? 0,
    agents: byBucket.get(key)?.agents ?? 0,
    unconfirmed: byBucket.get(key)?.unconfirmed ?? 0,
  }));

  const topPages = db
    .prepare(
      `SELECT CASE WHEN instr(path, '?') > 0 THEN substr(path, 1, instr(path, '?') - 1) ELSE path END AS page,
              ${SPLIT} FROM events
       WHERE ${VISITS} GROUP BY page ORDER BY people + agents + unconfirmed DESC LIMIT 10`
    )
    .all(siteId, cutoff)
    .map((r) => ({ path: String(r.page), people: Number(r.people), agents: Number(r.agents), unconfirmed: Number(r.unconfirmed) }));

  const session = db
    .prepare(
      `WITH s AS (
         SELECT session_id, SUM(event_name = 'pageview') AS pages,
                (julianday(MAX(timestamp)) - julianday(MIN(timestamp))) * 86400 AS seconds
         FROM events WHERE site_id = ? AND timestamp >= ? AND session_id IS NOT NULL AND actor_type = 'human'
         GROUP BY session_id)
       SELECT COUNT(*) AS sessions, AVG(pages) AS pages, AVG(seconds) AS seconds FROM s`
    )
    .get(siteId, cutoff) as { sessions: number; pages: number | null; seconds: number | null };

  const overview = buildOverviewReport(store, siteId, hours);

  return {
    range,
    generatedAt: new Date(now).toISOString(),
    visits,
    people,
    unconfirmed,
    agents: visits - people - unconfirmed,
    agentShare: visits ? (visits - people - unconfirmed) / visits : 0,
    byActorType,
    namedAgents,
    networks: networkBreakdown(db, siteId, cutoff),
    timeline,
    topPages,
    sources: arrivalsBySource(store, siteId, cutoff, true).slice(0, 10),
    humanSessions: {
      sessions: session.sessions,
      pagesPerSession: Number((session.pages ?? 0).toFixed(1)),
      avgDurationSec: Math.round(session.seconds ?? 0),
    },
    readinessIssues: overview.aiReadinessIssues.map(({ path, issue, count }) => ({ path, issue, count })),
  };
}

// Cached so a burst of visitors (say, from a Show HN) costs one set of queries a minute, not one per page load
export function demoData(store: AnalyticsStore, siteId: string, range: DemoRange): DemoData {
  const key = `${siteId}:${range}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  const data = compute(store, siteId, range);
  cache.set(key, { at: Date.now(), data });
  return data;
}

export const clearDemoCache = () => cache.clear();
