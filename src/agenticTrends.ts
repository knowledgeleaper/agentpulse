import type { DatabaseSync } from 'node:sqlite';

export interface WeekSplit { people: number; agents: number; unconfirmed: number }
export interface AgentMover { actorName: string; actorType: string; visits: number; previous: number }
export interface AgenticTrends { sites: number; thisWeek: WeekSplit; lastWeek: WeekSplit; topAgents: AgentMover[]; newAgents: string[] }

const WEEK_MS = 7 * 86_400_000;
const SPLIT = `COALESCE(SUM(actor_type = 'human'), 0) AS people, COALESCE(SUM(actor_type = 'unconfirmed_browser'), 0) AS unconfirmed,
  COALESCE(SUM(actor_type NOT IN ('human', 'unconfirmed_browser')), 0) AS agents`;
// Unrecognised clients name themselves; a report shared across sites groups them rather than print those names
const NAMED = `actor_type NOT IN ('human', 'unconfirmed_browser') AND props_json NOT LIKE '%unrecognized_non_browser%'`;

export function weekSplit(db: DatabaseSync, siteId: string | null, from: string, to: string): WeekSplit {
  const row = db
    .prepare(`SELECT ${SPLIT} FROM events WHERE event_name = 'pageview' AND timestamp >= ? AND timestamp < ? AND (? IS NULL OR site_id = ?)`)
    .get(from, to, siteId, siteId) as unknown as WeekSplit;
  return { people: Number(row.people), agents: Number(row.agents), unconfirmed: Number(row.unconfirmed) };
}

// What every site on this server saw: the "agentic web" half of the weekly email
export function agenticTrends(db: DatabaseSync, now = Date.now()): AgenticTrends {
  const weekAgo = new Date(now - WEEK_MS).toISOString();
  const twoWeeksAgo = new Date(now - 2 * WEEK_MS).toISOString();
  const end = new Date(now).toISOString();
  const sites = (db.prepare(`SELECT COUNT(DISTINCT site_id) AS n FROM events WHERE timestamp >= ?`).get(weekAgo) as { n: number }).n;
  const topAgents = db
    .prepare(
      `SELECT actor_name AS actorName, actor_type AS actorType,
              SUM(timestamp >= ?) AS visits, SUM(timestamp < ?) AS previous
       FROM events WHERE event_name = 'pageview' AND timestamp >= ? AND timestamp < ? AND ${NAMED} AND actor_name IS NOT NULL
       GROUP BY actor_name, actor_type HAVING visits > 0 ORDER BY visits DESC LIMIT 6`
    )
    .all(weekAgo, weekAgo, twoWeeksAgo, end) as unknown as AgentMover[];
  const newAgents = db
    .prepare(
      `SELECT actor_name AS name FROM events WHERE ${NAMED} AND actor_name IS NOT NULL
       GROUP BY actor_name HAVING MIN(timestamp) >= ? ORDER BY COUNT(*) DESC LIMIT 5`
    )
    .all(weekAgo)
    .map((r) => String(r.name));
  return {
    sites,
    thisWeek: weekSplit(db, null, weekAgo, end),
    lastWeek: weekSplit(db, null, twoWeeksAgo, weekAgo),
    topAgents: topAgents.map((a) => ({ ...a, visits: Number(a.visits), previous: Number(a.previous) })),
    newAgents,
  };
}
