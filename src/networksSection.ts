import { tableView } from './demoCharts.ts';
import type { NetworkBreakdown, NetworkRow } from './networkBreakdown.ts';
import { escapeHtml, formatCount } from './publicPage.ts';
import { stackedBars } from './stackedBars.ts';

const regions = new Intl.DisplayNames(['en'], { type: 'region' });

function countryName(code: string | null): string | null {
  if (!code) return null;
  try {
    return regions.of(code) ?? code;
  } catch {
    return code;
  }
}

const detail = (r: NetworkRow) => [r.dataCentre ? 'Data centre' : null, countryName(r.country)].filter(Boolean).join(' · ') || undefined;

export function networksSection(n: NetworkBreakdown, visits: number): string {
  const intro = '<h2>Which networks</h2>';
  if (!n.located) return `${intro}<p class="muted">No network data in this range yet.</p>`;
  const share = Math.round((n.fromDataCentres / n.located) * 100);
  const partial = n.located < visits && n.since ? ` Recorded since ${escapeHtml(n.since.slice(0, 10))}, so ${formatCount(n.located)} of the ${formatCount(visits)} visits in this range have it.` : '';
  return `${intro}
<p class="small">${share}% of visits came from data centres: cloud and hosting networks, where servers and hosted browsers run and people rarely browse from.${partial}</p>
<div class="legend"><span><i class="key-box is-agent"></i>Agents and bots</span><span><i class="key-box is-people"></i>People</span><span><i class="key-box is-unconfirmed"></i>Unconfirmed browsers</span></div>
${stackedBars(n.rows.map((r) => ({ label: r.network, detail: detail(r), agents: r.agents, people: r.people, unconfirmed: r.unconfirmed })))}
${tableView('Networks', ['Network', 'Agents and bots', 'People', 'Unconfirmed'], n.rows.map((r) => [r.network, r.agents, r.people, r.unconfirmed]))}
<p class="small muted">Network and country from <a href="https://db-ip.com">IP Geolocation by DB-IP</a> (CC BY 4.0). Addresses aren't stored, only the network they belong to. Networks seen fewer than three times are grouped, unless they're data centres.</p>`;
}
