import type { AnalyticsStore } from './db.ts';
import type { SemanticMetricDefinition } from './metrics.ts';

const KNOWN_HOSTS: Array<[RegExp, string]> = [
  [/^news\.ycombinator\.com$|^hn\.algolia\.com$/, 'Hacker News'],
  [/(^|\.)reddit\.com$/, 'Reddit'],
  [/^lobste\.rs$/, 'Lobsters'],
  [/^t\.co$|(^|\.)x\.com$|(^|\.)twitter\.com$/, 'X'],
  [/(^|\.)bsky\.app$/, 'Bluesky'],
  [/(^|\.)linkedin\.com$|^lnkd\.in$/, 'LinkedIn'],
  [/(^|\.)github\.com$/, 'GitHub'],
  [/(^|\.)google\.[a-z.]+$/, 'Google'],
  [/(^|\.)bing\.com$/, 'Bing'],
  [/(^|\.)duckduckgo\.com$/, 'DuckDuckGo'],
  [/^chatgpt\.com$|^chat\.openai\.com$/, 'ChatGPT'],
  [/(^|\.)perplexity\.ai$/, 'Perplexity'],
  [/^claude\.ai$/, 'Claude'],
  [/(^|\.)kagi\.com$/, 'Kagi'],
];

const KNOWN_TAGS: Record<string, string> = {
  hn: 'Hacker News', hackernews: 'Hacker News', ycombinator: 'Hacker News',
  reddit: 'Reddit', lobsters: 'Lobsters', twitter: 'X', x: 'X', bluesky: 'Bluesky', linkedin: 'LinkedIn',
  github: 'GitHub', google: 'Google', chatgpt: 'ChatGPT', perplexity: 'Perplexity', newsletter: 'Newsletter',
};

export const DIRECT = 'Direct or unknown';
export const OTHER = 'Other sites';

export function sourceTag(path: string | undefined): string | undefined {
  const query = path?.split('?')[1];
  if (!query) return undefined;
  const params = new URLSearchParams(query);
  const tag = params.get('utm_source') ?? params.get('ref') ?? params.get('source');
  return tag ? tag.trim().toLowerCase().slice(0, 64) || undefined : undefined;
}

export function referrerHost(referrer: string | null | undefined): string | undefined {
  if (!referrer) return undefined;
  try {
    return new URL(referrer).hostname.replace(/^www\./, '').toLowerCase() || undefined;
  } catch {
    return undefined;
  }
}

export const knownSourceName = (host: string) => KNOWN_HOSTS.find(([re]) => re.test(host))?.[1];

// Owners see raw hosts and tags; a public page sees only well-known names, since anyone can forge a referrer
export function sourceLabel(tag: string | null, host: string | undefined, publicView: boolean): string {
  if (tag) return KNOWN_TAGS[tag] ?? (publicView ? OTHER : tag);
  if (!host) return DIRECT;
  return knownSourceName(host) ?? (publicView ? OTHER : host);
}

export interface SourceRow { source: string; people: number; agents: number; unconfirmed: number }

export function arrivalsBySource(store: AnalyticsStore, siteId: string, cutoff: string, publicView: boolean): SourceRow[] {
  const site = store.db.prepare('SELECT domain FROM sites WHERE site_id = ?').get(siteId) as { domain: string | null } | undefined;
  const ownHost = referrerHost(site?.domain ? `https://${site.domain.replace(/^https?:\/\//, '')}` : undefined);
  const rows = store.db
    .prepare(
      `SELECT referrer, json_extract(props_json, '$.source_tag') AS tag,
              SUM(actor_type = 'human') AS people, SUM(actor_type = 'unconfirmed_browser') AS unconfirmed,
              SUM(actor_type NOT IN ('human', 'unconfirmed_browser')) AS agents
       FROM events WHERE site_id = ? AND timestamp >= ? AND event_name = 'pageview'
       GROUP BY referrer, tag`
    )
    .all(siteId, cutoff) as Array<{ referrer: string | null; tag: string | null; people: number; agents: number; unconfirmed: number }>;

  const totals = new Map<string, SourceRow>();
  for (const r of rows) {
    const host = referrerHost(r.referrer);
    // Moving between pages of the same site isn't an arrival
    if (!r.tag && host && host === ownHost) continue;
    const source = sourceLabel(r.tag, host, publicView);
    const row = totals.get(source) ?? { source, people: 0, agents: 0, unconfirmed: 0 };
    row.people += r.people;
    row.agents += r.agents;
    row.unconfirmed += Number(r.unconfirmed);
    totals.set(source, row);
  }
  return [...totals.values()].sort((a, b) => b.people + b.agents + b.unconfirmed - (a.people + a.agents + a.unconfirmed));
}

export const trafficSources: SemanticMetricDefinition = {
  name: 'traffic_sources',
  description:
    'Where page views arrived from, by people and by agents: referring site (e.g. news.ycombinator.com) or a utm_source / ref tag in the URL. Same-site navigation is excluded; no referrer counts as direct.',
  compute: (store, siteId, windowHours) =>
    arrivalsBySource(store, siteId, new Date(Date.now() - windowHours * 3_600_000).toISOString(), false),
};
