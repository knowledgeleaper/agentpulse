import type { AnalyticsStore } from './db.ts';
import { sessionSummary } from './sessionSummary.ts';
import { trafficSources } from './trafficSources.ts';
import type { ActorType } from './types.ts';

export interface OverviewReport {
  siteId: string;
  windowHours: number;
  totalEvents: number;
  uniqueActors: number;
  byActorType: Array<{ actorType: ActorType; events: number; uniqueActors: number; bytesOut: number }>;
  topPages: Array<{ path: string; humanViews: number; aiProxyFetches: number; indexerHits: number; errors: number }>;
  mcpTools: Array<{ toolName: string; calls: number; successRate: number; avgDurationMs: number }>;
  aiReadinessIssues: Array<{ path: string; issue: string; count: number; actors: string[] }>;
  agentToHumanCorrelations: Array<{
    path: string;
    aiFetches: number;
    subsequentDirectHumanVisits: number;
    windowMinutes: number;
  }>;
}

export interface SemanticMetricDefinition {
  name: string;
  description: string;
  compute: (store: AnalyticsStore, siteId: string, windowHours: number) => unknown;
}

function sinceIso(windowHours: number): string {
  return new Date(Date.now() - windowHours * 3600 * 1000).toISOString();
}

/**
 * Deterministic semantic metric registry.
 * Both the web dashboard and the MCP server query these exact definitions so AI agents never hallucinate SQL.
 */
export const SEMANTIC_METRICS: Record<string, SemanticMetricDefinition> = {
  actor_breakdown: {
    name: 'actor_breakdown',
    description: 'Event counts, unique actors, and egress bytes grouped by actor_type.',
    compute: (store, siteId, windowHours) => {
      const cutoff = sinceIso(windowHours);
      return store.db
        .prepare(
          `SELECT
            actor_type AS actorType,
            COUNT(*) AS events,
            COUNT(DISTINCT actor_id) AS uniqueActors,
            COALESCE(SUM(bytes_out), 0) AS bytesOut
          FROM events
          WHERE site_id = ? AND timestamp >= ?
          GROUP BY actor_type
          ORDER BY events DESC`
        )
        .all(siteId, cutoff);
    },
  },
  ai_fetch_error_rate: {
    name: 'ai_fetch_error_rate',
    description: 'Percentage of AI user-proxy and search indexer HTTP requests returning status >= 400.',
    compute: (store, siteId, windowHours) => {
      const cutoff = sinceIso(windowHours);
      const row = store.db
        .prepare(
          `SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN status_code >= 400 THEN 1 ELSE 0 END) AS errors
          FROM events
          WHERE site_id = ? AND timestamp >= ?
            AND actor_type IN ('ai_user_proxy', 'ai_search_indexer')
            AND status_code IS NOT NULL`
        )
        .get(siteId, cutoff) as { total: number; errors: number | null };
      const errors = row.errors ?? 0;
      return {
        total: row.total,
        errors,
        errorRate: row.total > 0 ? Number((errors / row.total).toFixed(4)) : 0,
      };
    },
  },
  mcp_tool_success_rate: {
    name: 'mcp_tool_success_rate',
    description: 'Success rate and average latency per MCP tool call.',
    compute: (store, siteId, windowHours) => {
      const cutoff = sinceIso(windowHours);
      return store.db
        .prepare(
          `SELECT
            COALESCE(json_extract(props_json, '$.mcp_tool'), event_name) AS toolName,
            COUNT(*) AS calls,
            ROUND(AVG(CASE WHEN json_extract(props_json, '$.mcp_success') = 0 THEN 0.0 ELSE 1.0 END), 4) AS successRate,
            ROUND(COALESCE(AVG(duration_ms), 0), 1) AS avgDurationMs
          FROM events
          WHERE site_id = ? AND timestamp >= ? AND surface = 'mcp_tool'
          GROUP BY toolName
          ORDER BY calls DESC`
        )
        .all(siteId, cutoff);
    },
  },
  human_conversion_rate: {
    name: 'human_conversion_rate',
    description: 'Ratio of unique human actors triggering a conversion/signup event vs total unique human actors.',
    compute: (store, siteId, windowHours) => {
      const cutoff = sinceIso(windowHours);
      const row = store.db
        .prepare(
          `SELECT
            COUNT(DISTINCT actor_id) AS humanActors,
            COUNT(DISTINCT CASE WHEN event_name IN ('conversion', 'signup', 'purchase') THEN actor_id END) AS convertedActors
          FROM events
          WHERE site_id = ? AND timestamp >= ? AND actor_type = 'human'`
        )
        .get(siteId, cutoff) as { humanActors: number; convertedActors: number };
      return {
        humanActors: row.humanActors,
        convertedActors: row.convertedActors,
        conversionRate: row.humanActors > 0 ? Number((row.convertedActors / row.humanActors).toFixed(4)) : 0,
      };
    },
  },
  session_summary: sessionSummary,
  traffic_sources: trafficSources,
};

export function querySemanticMetric(
  store: AnalyticsStore,
  metricName: string,
  siteId = 'default',
  windowHours = 24
): { metric: string; description: string; windowHours: number; data: unknown } {
  const def = SEMANTIC_METRICS[metricName];
  if (!def) {
    throw new Error(`Unknown metric '${metricName}'. Available: ${Object.keys(SEMANTIC_METRICS).join(', ')}`);
  }
  return {
    metric: def.name,
    description: def.description,
    windowHours,
    data: def.compute(store, siteId, windowHours),
  };
}

export function buildOverviewReport(store: AnalyticsStore, siteId = 'default', windowHours = 24): OverviewReport {
  const cutoff = sinceIso(windowHours);

  const totals = store.db
    .prepare(
      `SELECT COUNT(*) AS totalEvents, COUNT(DISTINCT actor_id) AS uniqueActors
       FROM events WHERE site_id = ? AND timestamp >= ?`
    )
    .get(siteId, cutoff) as { totalEvents: number; uniqueActors: number };

  const byActorType = SEMANTIC_METRICS.actor_breakdown.compute(store, siteId, windowHours) as OverviewReport['byActorType'];

  const topPages = store.db
    .prepare(
      `SELECT
        path,
        SUM(CASE WHEN actor_type = 'human' AND event_name = 'pageview' THEN 1 ELSE 0 END) AS humanViews,
        SUM(CASE WHEN actor_type = 'ai_user_proxy' THEN 1 ELSE 0 END) AS aiProxyFetches,
        SUM(CASE WHEN actor_type = 'ai_search_indexer' THEN 1 ELSE 0 END) AS indexerHits,
        SUM(CASE WHEN status_code >= 400 THEN 1 ELSE 0 END) AS errors
      FROM events
      WHERE site_id = ? AND timestamp >= ? AND surface IN ('web_js', 'http_edge')
      GROUP BY path
      ORDER BY (humanViews + aiProxyFetches + indexerHits) DESC
      LIMIT 20`
    )
    .all(siteId, cutoff) as OverviewReport['topPages'];

  const mcpTools = SEMANTIC_METRICS.mcp_tool_success_rate.compute(store, siteId, windowHours) as OverviewReport['mcpTools'];

  // AI Readiness diagnostics: HTTP errors or JS-only empty shells served to AI crawlers/proxies
  const issueRows = store.db
    .prepare(
      `SELECT
        path,
        CASE
          WHEN status_code >= 400 THEN 'http_' || status_code
          WHEN json_extract(props_json, '$.behavior.emptyShell') = 1 THEN 'empty_js_shell'
          ELSE 'other'
        END AS issue,
        COUNT(*) AS count,
        GROUP_CONCAT(DISTINCT actor_name) AS actorsCsv
      FROM events
      WHERE site_id = ? AND timestamp >= ?
        AND actor_type IN ('ai_user_proxy', 'ai_search_indexer')
        AND (status_code >= 400 OR json_extract(props_json, '$.behavior.emptyShell') = 1)
      GROUP BY path, issue
      ORDER BY count DESC
      LIMIT 20`
    )
    .all(siteId, cutoff) as Array<{ path: string; issue: string; count: number; actorsCsv: string | null }>;

  const aiReadinessIssues = issueRows.map((r) => ({
    path: r.path,
    issue: r.issue,
    count: r.count,
    actors: r.actorsCsv ? r.actorsCsv.split(',') : [],
  }));

  // Temporal correlation: AI user-proxy fetches followed within 60 minutes by direct/brand human visits to the same path
  const correlationRows = store.db
    .prepare(
      `SELECT
        ai.path AS path,
        COUNT(DISTINCT ai.id) AS aiFetches,
        COUNT(DISTINCT h.id) AS subsequentDirectHumanVisits
      FROM events ai
      JOIN events h
        ON ai.site_id = h.site_id
        AND ai.path = h.path
        AND h.actor_type = 'human'
        AND (h.referrer IS NULL OR h.referrer = '')
        AND julianday(h.timestamp) >= julianday(ai.timestamp)
        AND (julianday(h.timestamp) - julianday(ai.timestamp)) * 1440.0 <= 60.0
      WHERE ai.site_id = ? AND ai.timestamp >= ?
        AND ai.actor_type = 'ai_user_proxy'
      GROUP BY ai.path
      ORDER BY aiFetches DESC
      LIMIT 10`
    )
    .all(siteId, cutoff) as Array<{ path: string; aiFetches: number; subsequentDirectHumanVisits: number }>;

  const agentToHumanCorrelations = correlationRows.map((r) => ({
    ...r,
    windowMinutes: 60,
  }));

  return {
    siteId,
    windowHours,
    totalEvents: totals.totalEvents,
    uniqueActors: totals.uniqueActors,
    byActorType,
    topPages,
    mcpTools,
    aiReadinessIssues,
    agentToHumanCorrelations,
  };
}
