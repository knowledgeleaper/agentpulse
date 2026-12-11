import type { DatabaseSync } from 'node:sqlite';
import { ensureNetworkColumns } from './eventNetwork.ts';

export interface NetworkRow { network: string; country: string | null; dataCentre: boolean; agents: number; people: number; unconfirmed: number }
export interface NetworkBreakdown { rows: NetworkRow[]; located: number; fromDataCentres: number; since: string | null }

// A home internet provider seen only once or twice could point at one person, so those are grouped on a public page
const MIN_VISITS_TO_NAME = 3;
const SHOWN = 10;

interface Grouped { network: string; country: string | null; dataCentre: number; agents: number; people: number; unconfirmed: number; visits: number }

export function networkBreakdown(db: DatabaseSync, siteId: string, cutoff: string): NetworkBreakdown {
  ensureNetworkColumns(db);
  const grouped = db
    .prepare(
      `SELECT MAX(network) AS network, MAX(data_centre) AS dataCentre,
              CASE WHEN COUNT(DISTINCT country) = 1 THEN MAX(country) END AS country,
              SUM(actor_type NOT IN ('human', 'unconfirmed_browser')) AS agents,
              SUM(actor_type = 'human') AS people, SUM(actor_type = 'unconfirmed_browser') AS unconfirmed, COUNT(*) AS visits
       FROM events WHERE site_id = ? AND timestamp >= ? AND event_name = 'pageview' AND asn IS NOT NULL
       GROUP BY asn ORDER BY visits DESC`
    )
    .all(siteId, cutoff) as unknown as Grouped[];
  const since = (db.prepare('SELECT MIN(timestamp) AS t FROM events WHERE site_id = ? AND asn IS NOT NULL').get(siteId) as { t: string | null }).t;

  const named: NetworkRow[] = [];
  const other: NetworkRow = { network: 'Other networks', country: null, dataCentre: false, agents: 0, people: 0, unconfirmed: 0 };
  for (const g of grouped) {
    if (named.length < SHOWN && (g.dataCentre || g.visits >= MIN_VISITS_TO_NAME)) {
      named.push({ network: g.network, country: g.country, dataCentre: Boolean(g.dataCentre), agents: g.agents, people: g.people, unconfirmed: g.unconfirmed });
    } else {
      other.agents += g.agents;
      other.people += g.people;
      other.unconfirmed += g.unconfirmed;
    }
  }
  if (other.agents + other.people + other.unconfirmed > 0) named.push(other);

  return {
    rows: named,
    located: grouped.reduce((n, g) => n + g.visits, 0),
    fromDataCentres: grouped.reduce((n, g) => n + (g.dataCentre ? g.visits : 0), 0),
    since,
  };
}
