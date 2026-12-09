import type { AnalyticsStore } from './db.ts';

export interface AgentStats {
  actorName: string;
  actorType: string;
  visits: number;
  pages: number;
  readRobots: number;
  readLlms: number;
  ranJs: number;
  lastSeen: string;
}

export const BENCHMARK_DAYS = 30;
const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; rows: AgentStats[] }>();

// People and plain bots (link previews, uptime checks, scripts) aren't what the benchmark compares
const AGENT_TYPES = "('ai_user_proxy', 'ai_search_indexer', 'ai_trainer', 'browser_agent', 'mcp_client', 'spoofed_or_scraper')";

function compute(store: AnalyticsStore, siteId: string): AgentStats[] {
  const cutoff = new Date(Date.now() - BENCHMARK_DAYS * 86_400_000).toISOString();
  return store.db
    .prepare(
      `SELECT actor_name AS actorName, actor_type AS actorType, COUNT(*) AS visits,
              COUNT(DISTINCT CASE WHEN instr(path, '?') > 0 THEN substr(path, 1, instr(path, '?') - 1) ELSE path END) AS pages,
              SUM(path = '/robots.txt') AS readRobots,
              SUM(path IN ('/llms.txt', '/llm.txt', '/llms-full.txt') OR path LIKE '%.md') AS readLlms,
              SUM(surface = 'web_js') AS ranJs, MAX(timestamp) AS lastSeen
       FROM events WHERE site_id = ? AND timestamp >= ? AND event_name = 'pageview' AND actor_type IN ${AGENT_TYPES}
       GROUP BY actor_name, actor_type ORDER BY visits DESC`
    )
    .all(siteId, cutoff)
    .map((r) => ({
      actorName: String(r.actorName), actorType: String(r.actorType), visits: Number(r.visits), pages: Number(r.pages),
      readRobots: Number(r.readRobots), readLlms: Number(r.readLlms), ranJs: Number(r.ranJs), lastSeen: String(r.lastSeen),
    }));
}

export function agentBenchmark(store: AnalyticsStore, siteId: string): AgentStats[] {
  const hit = cache.get(siteId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.rows;
  const rows = compute(store, siteId);
  cache.set(siteId, { at: Date.now(), rows });
  return rows;
}

export const clearBenchmarkCache = () => cache.clear();
