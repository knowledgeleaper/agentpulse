import type { DemoData } from './demoData.ts';
import type { Plan, PlanId } from './plans.ts';
import { escapeHtml, formatCount, publicPage, type PublicPageLinks } from './publicPage.ts';

const MIN_VISITS_FOR_CLAIM = 50;

function liveLine(week: DemoData): string {
  if (week.visits < MIN_VISITS_FOR_CLAIM) {
    return `<p class="muted">This site measures itself. <a href="/demo">See its traffic, live</a>.</p>`;
  }
  const share = Math.round(week.agentShare * 100);
  return `<p class="live">Over the last 7 days, <strong>${share}% of the ${formatCount(week.visits)} visits</strong> to this site came from agents and bots. <a href="/demo">See the live data</a>.</p>`;
}

const LANDING_STYLES = `
.live { border-left: 2px solid var(--agents); padding: .1rem 0 .1rem .9rem; margin: 1.5rem 0 2rem; }
.prices td:first-child { white-space: nowrap; }
.cta { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1.25rem; margin: 0 0 2rem; }
.cta a.button { font-weight: 600; padding: .55rem 1.1rem; border-radius: 4px; background: var(--accent); color: #fff; text-decoration: none; }
.cta a.button:hover { opacity: .9; }
ul.plain { padding-left: 1.1rem; margin: 0 0 1rem; }
ul.plain li { margin: .3rem 0; }
`;

export function renderLandingPage(opts: {
  week: DemoData;
  plans: Record<PlanId, Plan>;
  publicUrl: string;
  links: PublicPageLinks;
  headTags: string;
  cardCheckout?: boolean;
}): string {
  const { weekly, monthly, annual } = opts.plans;
  const u = escapeHtml(opts.publicUrl);
  const repoUrl = opts.links.repoUrl ? escapeHtml(opts.links.repoUrl) : undefined;

  const body = `
<h1>Web analytics that can tell people from AI agents</h1>
<p class="lede">A growing share of the requests to any public site now comes from ChatGPT fetching pages for its users, AI search indexers, training crawlers, headless browsers and MCP clients. Most analytics tools miss them, because they never run JavaScript, or file them away as bot noise. AgentPulse counts them alongside your human visitors and says which is which.</p>
${liveLine(opts.week)}
${opts.cardCheckout ? `<p class="cta"><a class="button" href="/try">Try it free for 14 days</a><span class="muted small">No card. Then $${weekly.usd} a week, $${monthly.usd} for 30 days or $${annual.usd} a year, or <a href="/buy">buy now</a>. <strong>Nothing renews automatically.</strong></span></p>
` : ''}
<h2>What it tells apart</h2>
<dl class="kinds">
  <dt>People</dt><dd>A real browser that ran the page script, with nothing automated about it.</dd>
  <dt>Unconfirmed browsers</dt><dd>Requests that look like a browser but never run the page script. Mostly bots, so they aren't counted as people.</dd>
  <dt>AI assistants</dt><dd>Pages fetched on someone's behalf: ChatGPT-User, Claude-User, Perplexity-User.</dd>
  <dt>AI search indexers</dt><dd>OAI-SearchBot, PerplexityBot, Claude-SearchBot.</dd>
  <dt>Training crawlers</dt><dd>GPTBot, ClaudeBot, CCBot, Google-Extended.</dd>
  <dt>Browser agents</dt><dd>Headless or automated browsers, such as Playwright scripts or computer-use agents.</dd>
  <dt>MCP clients</dt><dd>Tool calls from agents to your MCP server, if you send them.</dd>
  <dt>Impostors</dt><dd>Requests that claim to be an AI fetcher from the wrong network.</dd>
</dl>
<p>It also flags pages that AI fetchers couldn't read: ones that returned 403 or 429 to them, or an empty shell that only fills in with JavaScript.</p>

<h2>No Google account, no login</h2>
<p>You don't need a Google account, or any account, to use it. A site comes with an API token, and that token is all you need for the API, the MCP server and the numbers. A dashboard password is optional. The tracker sets no cookies. If a token leaks, swap it for a new one: the old one stops working at once.</p>

<h2>Setting it up</h2>
<p>Add one script to your pages:</p>
<pre><code>&lt;script defer src="${u}/tracker.js"
  data-site="my-site"
  data-endpoint="${u}/api/ingest"&gt;&lt;/script&gt;</code></pre>
<p>That counts people and browser agents. AI fetchers don't run scripts, so to count them too, send a line per request from your server or CDN to <code>/api/ingest</code>; <a href="/docs/setup-tracking">the setup guide</a> has examples. When both arrive for the same page view, they're merged, not counted twice.</p>
<p>Visits are grouped into sessions without cookies, using a random ID in <code>localStorage</code> that expires after 30 idle minutes. Add <code>data-sessions="off"</code> to store nothing at all.</p>

<h2>Asking it questions</h2>
<p>There's a dashboard, a JSON API, and an MCP server, so you can ask Claude or Cursor things like "how much of last week's /docs traffic was AI assistants?" The answers come from fixed, versioned metric definitions rather than SQL written on the fly.</p>
<p>Hosted sites connect to the MCP server by URL:</p>
<pre><code>claude mcp add --transport http agentpulse ${u}/mcp \\
  --header "Authorization: Bearer $TOKEN"</code></pre>
<p>Or use the JSON API directly:</p>
<pre><code>curl "${u}/api/metric/actor_breakdown?siteId=my-site&amp;windowHours=168" \\
  -H "Authorization: Bearer $TOKEN"</code></pre>

<h2>Price</h2>
<table class="prices">
${repoUrl ? `  <tr><td>Self-hosted</td><td>Free. <a href="${repoUrl}">MIT licensed</a>, Node 24 and SQLite, no dependencies to install. One Docker container.</td></tr>
` : ''}  <tr><td>Hosted, free trial</td><td>14 days, no card. <a href="/try">Start one</a>, or agents can <code>POST /api/trial</code></td></tr>
  <tr><td>Hosted, a week</td><td>$${weekly.usd} per site</td></tr>
  <tr><td>Hosted, 30 days</td><td>$${monthly.usd} per site</td></tr>
  <tr><td>Hosted, a year</td><td>$${annual.usd} per site</td></tr>
</table>
<p><strong>No plan renews automatically.</strong> You pay once for the time you choose, and nothing is charged again unless you renew.</p>
<p>You can also give your email and get a weekly report: how many people and AI agents visited your site, which agents they were and what they read, plus what's new in AI agent traffic across the web.</p>
<p class="small muted">Every hosted plan includes up to 100,000 events a month per site.${opts.links.contactEmail ? ` Need more? <a href="mailto:${escapeHtml(opts.links.contactEmail)}">Email us</a>.` : ''}</p>
${opts.cardCheckout ? `<p><a href="/buy">Buy a hosted site by card</a>, let an agent pay in USDC over x402, below, or buy <a href="/credit">prepaid credit</a> your agent can spend through the API with no wallet.</p>
` : ''}<p>If a plan lapses, events keep being collected; you just can't read them until it's renewed.</p>

<h2>Agents can sign up by themselves</h2>
<p>Hosted sites are bought over <a href="https://x402.org">x402</a>: an agent posts to <code>/api/sites</code>, gets an HTTP 402 with the price, pays in USDC on Base, and receives a site and an API token. No account, form or card${opts.cardCheckout ? ' (people can still <a href="/buy">pay by card</a>)' : ''}. What agents need to know is in <a href="/llms.txt">llms.txt</a> and <a href="/openapi.json">the OpenAPI spec</a>.${repoUrl && !opts.cardCheckout ? " If you'd rather not touch crypto, self-host it." : ''}</p>

<h2>Where it falls short</h2>
<ul class="plain">
  <li>AI fetchers are recognised mainly by user agent. Network checks cover only a few providers, so a scraper can still pass as ChatGPT-User elsewhere.</li>
  <li>Spotting browser agents is a heuristic: automation flags, headless giveaways, and how the mouse moves and clicks. An agent driving a real browser carefully can still look human. <a href="/caught">We test this ourselves</a>.</li>
  <li>Everything is one SQLite file. That's plenty for most sites; a very large one would want something else.</li>
</ul>
<p>Read ${repoUrl ? `<a href="${repoUrl}">the source</a>, ` : ''}<a href="/docs">the docs</a>, or <a href="/demo">this site's own numbers</a>.</p>
`;

  return publicPage({
    title: 'AgentPulse: web analytics that can tell people from AI agents',
    description: `${repoUrl ? 'Open-source web' : 'Web'} analytics that separates human visitors from AI assistants, AI crawlers, browser agents and MCP clients. ${repoUrl ? 'Self-host free, or hosted' : 'Hosted'} from $${weekly.usd} a week.`,
    current: '/',
    links: opts.links,
    // SaaS City directory ownership check
    head: `<meta name="saascity-verify" content="e16fbe81896db6884272fcc0934926af" /><style>${LANDING_STYLES}</style>${opts.headTags}`,
    body,
  });
}
