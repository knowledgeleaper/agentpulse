import { BENCHMARK_DAYS, type AgentStats } from './agentBenchmark.ts';
import { ROSTER, ROSTER_ACTOR_NAMES, type Identification, type RosterAgent } from './agentRoster.ts';
import { confessionTable, selfTestTable } from './caughtPage.ts';
import type { ConfessionTally, SelfTest } from './confessions.ts';
import { ACTOR_LABELS } from './demoPage.ts';
import { escapeHtml, formatCount, publicPage, type PublicPageLinks } from './publicPage.ts';

const IDENTIFIES: Record<Identification, string> = {
  signature: 'Signed requests',
  user_agent: 'User-Agent',
  none: 'Doesn\'t',
};

const PAGE_STYLES = `
.bench td { font-size: .92rem; }
.bench td small { display: block; color: var(--ink-2); font-size: .8rem; line-height: 1.35; max-width: 22rem; }
.bench th, .bench td.num, .bench td.nowrap { white-space: nowrap; }
.bench th, .bench td { padding-right: 1.1rem; }
.bench th:last-child, .bench td:last-child { padding-right: 0; }
.bench .unseen td:not(:first-child) { color: var(--ink-2); }
.scroll { overflow-x: auto; }
`;

function sumStats(names: string[], byName: Map<string, AgentStats>): AgentStats | undefined {
  const rows = names.map((n) => byName.get(n)).filter((r): r is AgentStats => Boolean(r));
  if (!rows.length) return undefined;
  return rows.reduce((a, b) => ({
    ...a,
    visits: a.visits + b.visits, pages: Math.max(a.pages, b.pages), readRobots: a.readRobots + b.readRobots,
    readLlms: a.readLlms + b.readLlms, ranJs: a.ranJs + b.ranJs, lastSeen: a.lastSeen > b.lastSeen ? a.lastSeen : b.lastSeen,
  }));
}

const yesNo = (n: number) => (n > 0 ? `Yes <span class="muted">(${formatCount(n)})</span>` : 'No');

function statCells(stats: AgentStats | undefined, unseenText: string): string {
  if (!stats) return `<td colspan="6">${unseenText}</td>`;
  return `<td class="num">${formatCount(stats.visits)}</td><td class="num">${formatCount(stats.pages)}</td>
<td class="nowrap">${yesNo(stats.readRobots)}</td><td class="nowrap">${yesNo(stats.readLlms)}</td>
<td class="num">${stats.ranJs ? `${Math.round((stats.ranJs / stats.visits) * 100)}%` : '0%'}</td><td class="nowrap">${stats.lastSeen.slice(0, 10)}</td>`;
}

function rosterRow(agent: RosterAgent, byName: Map<string, AgentStats>): string {
  const stats = sumStats(agent.actorNames, byName);
  const unseen = agent.identifies === 'none' ? 'Can\'t be told apart from Chrome' : 'Not seen yet';
  return `<tr${stats ? '' : ' class="unseen"'}><td><strong>${escapeHtml(agent.name)}</strong><small>${escapeHtml(agent.note)}</small></td>
<td>${escapeHtml(agent.operator)}</td><td class="nowrap">${IDENTIFIES[agent.identifies]}</td>${statCells(stats, unseen)}</tr>`;
}

function otherRow(stats: AgentStats): string {
  const kind = ACTOR_LABELS[stats.actorType]?.label ?? stats.actorType;
  return `<tr><td><strong>${escapeHtml(stats.actorName)}</strong><small>${escapeHtml(kind)}</small></td>${statCells(stats, '')}</tr>`;
}

const HEAD = `<th class="num">Visits</th><th class="num">Pages</th><th>robots.txt</th><th>llms.txt</th><th class="num">Ran JS</th><th>Last seen</th>`;

export function renderAgentsPage(rows: AgentStats[], tally: ConfessionTally[], selfTests: SelfTest[], links: PublicPageLinks, headTags: string): string {
  const byName = new Map(rows.map((r) => [r.actorName, r]));
  const others = rows.filter((r) => !ROSTER_ACTOR_NAMES.has(r.actorName));

  const body = `
<h1>Agent benchmark</h1>
<p class="lede">How the AI agents and crawlers that visit useagentpulse.com behave: whether they say who they are, how much they read, and whether they fetch <code>robots.txt</code> and <code>llms.txt</code>. Live, from the last ${BENCHMARK_DAYS} days.</p>
<div class="scroll"><table class="bench">
<thead><tr><th>Agent</th><th>Operator</th><th>Says who it is</th>${HEAD}</tr></thead>
<tbody>${ROSTER.map((a) => rosterRow(a, byName)).join('')}</tbody>
</table></div>

<h2>Also seen</h2>
${others.length
    ? `<div class="scroll"><table class="bench"><thead><tr><th>Agent</th>${HEAD}</tr></thead><tbody>${others.map(otherRow).join('')}</tbody></table></div>
<p class="small muted"><code>BrowserAgent(…)</code> is an automated browser that gave itself away (a headless User-Agent or <code>navigator.webdriver</code>) without saying whose it is. Cloud browsers such as Browserbase and Kernel usually land here.</p>`
    : '<p class="muted">No other agents in this period.</p>'}

<h2>Bots that got past us</h2>
<p>Agents that look like ordinary browsers don't show up above. To find them, <a href="/caught">a test page</a> asks bots to confess what they're built with.</p>
${confessionTable(tally)}
${selfTestTable(selfTests)}

<h2>How agents are identified</h2>
<dl class="kinds">
<dt>Signed requests</dt><dd>The agent signs each request (<a href="https://datatracker.ietf.org/doc/draft-meunier-webbotauth-httpsig-protocol/">Web Bot Auth</a>) and names its operator in a <code>Signature-Agent</code> header. AgentPulse reads that header but doesn't check the signature yet, so it's as trustworthy as a User-Agent for now.</dd>
<dt>User-Agent</dt><dd>The agent names itself in its User-Agent. Anyone can send any User-Agent; ChatGPT-User is also checked against OpenAI's published IP ranges.</dd>
<dt>Doesn't</dt><dd>It looks like an ordinary browser. AgentPulse counts it as a person unless it trips the automation checks, so these agents are undercounted everywhere, here included.</dd>
</dl>
<p class="small muted">Pages counts distinct pages. "Ran JS" is the share of visits where the page script also reported in, which only a full browser does. Visits by the site's operator aren't counted. Updated every minute.</p>
`;

  return publicPage({
    title: 'Agent benchmark · AgentPulse',
    description: 'Which AI agents visit useagentpulse.com and how they behave: Grok, Muse, Browserbase, Kernel, ChatGPT, Claude, Perplexity and more.',
    current: '/agents',
    wide: true,
    links,
    head: `<style>${PAGE_STYLES}</style>${headTags}`,
    body,
  });
}
