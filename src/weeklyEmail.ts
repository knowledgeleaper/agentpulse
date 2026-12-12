import type { AgenticTrends, WeekSplit } from './agenticTrends.ts';
import { e, emailPage, H2, MUTED, P, table } from './emailLayout.ts';
import type { MailMessage } from './sesMail.ts';
import type { SiteWeek, WeeklyReport } from './weeklyReport.ts';

export interface WeeklyEmailLinks { publicUrl: string; unsubscribe: string }

const n = (v: number) => v.toLocaleString('en-US');
const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '0%');
const total = (w: WeekSplit) => w.people + w.agents + w.unconfirmed;
const sites = (count: number) => `${n(count)} site${count === 1 ? '' : 's'}`;
const inBrackets = (s: string) => (s ? ` (${s})` : '');

function change(now: number, before: number): string {
  if (!before) return now ? 'new this week' : '';
  const d = Math.round(((now - before) / before) * 100);
  return d === 0 ? 'same as last week' : `${d > 0 ? '+' : ''}${d}% on last week`;
}

function siteSection(s: SiteWeek): string {
  const d = s.data;
  const headline = table(['', 'This week', ''], [
    ['People', `<b>${n(d.people)}</b>`, `<span style="${MUTED}">${change(d.people, s.lastWeek.people)}</span>`],
    ['AI agents and bots', `<b>${n(d.agents)}</b>`, `<span style="${MUTED}">${change(d.agents, s.lastWeek.agents)}</span>`],
    ['Unconfirmed browsers', n(d.unconfirmed), `<span style="${MUTED}">${change(d.unconfirmed, s.lastWeek.unconfirmed)}</span>`],
  ]);
  const agents = d.namedAgents.slice(0, 5).map((a) => [e(a.actorName), e(a.actorType.replaceAll('_', ' ')), n(a.visits)]);
  const pages = d.topPages.slice(0, 5).map((p) => [`<code>${e(p.path)}</code>`, n(p.people), n(p.agents)]);
  const issues = d.readinessIssues.slice(0, 3).map((i) => [`<code>${e(i.path)}</code>`, e(i.issue.replace('http_', 'HTTP ').replaceAll('_', ' ')), n(i.count)]);
  return `
<h1 style="margin:0 0 6px;font-size:21px;color:#1f2328;">Your week on ${e(s.name)}</h1>
<p style="${P}${MUTED}">${n(d.visits)} visits in the last 7 days. ${pct(d.agents, d.visits)} came from AI agents and bots.</p>
${headline}
${agents.length ? `<h2 style="${H2}">Which agents came</h2>${table(['Agent', 'Kind', 'Visits'], agents)}` : ''}
${pages.length ? `<h2 style="${H2}">Most visited pages</h2>${table(['Page', 'People', 'Agents'], pages)}` : ''}
${issues.length ? `<h2 style="${H2}">Pages AI couldn't read</h2>${table(['Page', 'Problem', 'Times'], issues)}` : ''}`;
}

function lapsedSection(lapsedOn: string, siteId: string, publicUrl: string): string {
  const renew = `${publicUrl}/buy/renew?site=${encodeURIComponent(siteId)}`;
  return `<h1 style="margin:0 0 6px;font-size:21px;color:#1f2328;">${e(siteId)}: your plan ended on ${e(lapsedOn)}</h1>
<p style="${P}">Events are still being collected. <a href="${e(renew)}">Renew the site</a> to read this week's numbers. Plans never renew automatically.</p>`;
}

function trendsSection(t: AgenticTrends, note: string): string {
  const now = total(t.thisWeek);
  const before = total(t.lastWeek);
  const movers = t.topAgents.map((a) => [e(a.actorName), n(a.visits), `<span style="${MUTED}">${change(a.visits, a.previous)}</span>`]);
  return `
<h2 style="${H2}">Across the agentic web this week</h2>
<p style="${P}">Across ${sites(t.sites)} measured by FetchedBy, <b>${pct(t.thisWeek.agents, now)}</b> of visits came from AI agents and bots, against ${pct(t.lastWeek.agents, before)} the week before.</p>
${movers.length ? table(['Busiest agents', 'Visits', ''], movers) : ''}
${t.newAgents.length ? `<p style="${P}">First seen this week: ${t.newAgents.map((a) => `<b>${e(a)}</b>`).join(', ')}.</p>` : ''}
${note ? note.split(/\n{2,}/).map((para) => `<p style="${P}">${e(para)}</p>`).join('') : ''}`;
}

function plainText(r: WeeklyReport, siteId: string, links: WeeklyEmailLinks): string {
  const lines: string[] = [];
  if (r.site) {
    const d = r.site.data;
    lines.push(`Your week on ${r.site.name}`, '', `People: ${n(d.people)}${inBrackets(change(d.people, r.site.lastWeek.people))}`,
      `AI agents and bots: ${n(d.agents)}${inBrackets(change(d.agents, r.site.lastWeek.agents))}`, `Unconfirmed browsers: ${n(d.unconfirmed)}`, '');
    for (const a of d.namedAgents.slice(0, 5)) lines.push(`- ${a.actorName}: ${n(a.visits)}`);
  } else if (r.lapsedOn) {
    lines.push(`${siteId}: your plan ended on ${r.lapsedOn}. Renew to read this week's numbers: ${links.publicUrl}/buy/renew?site=${siteId}`);
  }
  const t = r.trends;
  lines.push('', `Across ${sites(t.sites)}, ${pct(t.thisWeek.agents, total(t.thisWeek))} of visits came from AI agents and bots.`);
  if (t.newAgents.length) lines.push(`First seen this week: ${t.newAgents.join(', ')}.`);
  if (r.note) lines.push('', r.note);
  lines.push('', `Dashboard: ${links.publicUrl}/`, `Unsubscribe: ${links.unsubscribe}`);
  return lines.join('\n');
}

export function weeklyEmail(to: string, siteId: string, r: WeeklyReport, links: WeeklyEmailLinks): MailMessage {
  const subject = r.site
    ? `${r.site.name}: ${n(r.site.data.people)} people and ${n(r.site.data.agents)} AI agents this week`
    : `${siteId}: this week in agent traffic`;
  const inner = `${r.site ? siteSection(r.site) : lapsedSection(r.lapsedOn ?? '', siteId, links.publicUrl)}${trendsSection(r.trends, r.note)}
<p style="${P}margin-top:22px;"><a href="${e(links.publicUrl)}/">Open the dashboard</a></p>`;
  const footer = `You asked for this weekly report on ${e(r.site?.name ?? siteId)}. <a href="${e(links.unsubscribe)}" style="color:#59636e;">Unsubscribe</a> with one click.`;
  return {
    to,
    subject,
    html: emailPage(subject, inner, footer),
    text: plainText(r, siteId, links),
    headers: { 'List-Unsubscribe': `<${links.unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
}
