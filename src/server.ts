import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { buildSessionCookie, clearSessionCookie, getBearerToken, getSessionCookieToken } from './auth.ts';
import type { AnalyticsStore } from './db.ts';
import { renderDocsPageHtml } from './docs.ts';
import { buildOverviewReport, querySemanticMetric, SEMANTIC_METRICS } from './metrics.ts';
import { agentsJson, robotsTxt, wellKnownX402 } from './agentDiscovery.ts';
import { IngestRateLimit } from './ingestRateLimit.ts';
import { DEMO_RANGES, demoData, parseRange } from './demoData.ts';
import { renderDemoPage } from './demoPage.ts';
import { agentBenchmark, BENCHMARK_DAYS } from './agentBenchmark.ts';
import { renderAgentsPage } from './agentsPage.ts';
import { answerConfession, answerVerdict } from './caughtApi.ts';
import { renderCaughtPage } from './caughtPage.ts';
import { confessionsFor } from './confessions.ts';
import { cardRoute } from './cardRoutes.ts';
import { trialLimit } from './trialLimit.ts';
import { trialRoute } from './trialRoutes.ts';
import { reportMailer } from './reportMailer.ts';
import { accountRoute } from './accountRoutes.ts';
import { agentModeSessions } from './modeToggles.ts';
import { reportRoute } from './reportRoutes.ts';
import { type CreditAttempt, type CreditNote, creditRenewal, creditSiteSignup } from './creditPurchases.ts';
import type { HttpReply } from './x402Charge.ts';
import { creditRoute } from './creditRoutes.ts';
import { legacyHostsFromEnv, movedTo } from './legacyHost.ts';
import { eventQuotaFor } from './eventQuota.ts';
import { stripeConfigFromEnv } from './stripeClient.ts';
import { renderLandingPage } from './landingPage.ts';
import { llmsTxt } from './llmsTxt.ts';
import { answerMcpPost, MCP_METHOD_NOT_ALLOWED, mcpUnauthorized, type McpHttpReply } from './mcpHttp.ts';
import { userAccess } from './mcpScope.ts';
import { trackerScript } from './trackerScript.ts';
import { answerListTokens, answerRotate, rotationFor } from './tokenRoutes.ts';
import type { PublicPageLinks } from './publicPage.ts';
import { clientIp, recordOwnRequest, selfSiteId, selfTrackerTags } from './selfTracking.ts';
import { openapi } from './openapi.ts';
import { paidSiteSignup } from './paidSiteSignup.ts';
import type { PaidContext } from './planOffer.ts';
import { plansFromEnv } from './plans.ts';
import { listSessionJourneys } from './sessionJourneys.ts';
import { planGate, renewSite } from './siteRenewal.ts';
import { selling, x402ConfigFromEnv } from './x402.ts';
import type { AuthContext, GlobalRole, IngestPayload, SiteRole, UpsertSiteInput, UserRecord } from './types.ts';

const CORS_ALLOW_HEADERS = 'content-type, x-ingest-key, authorization, payment-signature, x-payment, mcp-session-id, mcp-protocol-version';
const CORS_EXPOSE_HEADERS = 'payment-required, payment-response, extension-responses';

const ingestRateLimit = IngestRateLimit.fromEnv();
const RENEW_PATH = /^\/api\/sites\/([^/]+)\/renew$/;

// When credit couldn't cover a purchase, the x402 offer says why and how to top up
function withCreditNote(result: HttpReply, note: CreditNote | null): HttpReply {
  if (!note || result.status !== 402 || typeof result.body !== 'object' || result.body === null) return result;
  return { ...result, body: { ...(result.body as Record<string, unknown>), credit: note } };
}

function paidContext(store: AnalyticsStore): PaidContext {
  return {
    store,
    config: x402ConfigFromEnv(),
    plans: plansFromEnv(),
    publicUrl: (process.env.AGENTPULSE_PUBLIC_URL || 'https://fetchedby.com').replace(/\/+$/, ''),
    contactEmail: process.env.AGENTPULSE_CONTACT_EMAIL?.trim() || undefined,
    repoUrl: process.env.AGENTPULSE_REPO_URL?.trim() || undefined,
    cardCheckout: Boolean(stripeConfigFromEnv()),
  };
}

const publicLinks = (ctx: PaidContext): PublicPageLinks => ({
  repoUrl: ctx.repoUrl,
  contactEmail: ctx.contactEmail,
  cardCheckout: ctx.cardCheckout,
  trial: selling(ctx.config) || Boolean(ctx.cardCheckout),
});

function paymentHeader(req: IncomingMessage): string | undefined {
  const header = req.headers['payment-signature'] ?? req.headers['x-payment'];
  return Array.isArray(header) ? header[0] : header;
}

function sendText(res: ServerResponse, contentType: string, body: string): void {
  res.writeHead(200, { 'content-type': contentType, 'access-control-allow-origin': '*', 'cache-control': 'no-cache' });
  res.end(body);
}

async function lapsedPlanGate(
  store: AnalyticsStore,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  user: UserRecord,
  siteId: string
): Promise<{ headers: Record<string, string> } | null> {
  const gate = await planGate(paidContext(store), user, siteId, url.searchParams.get('plan') ?? undefined, paymentHeader(req), url.pathname + url.search);
  if (gate.allowed) return { headers: gate.headers };
  sendJson(res, gate.reply.status, gate.reply.body, gate.reply.headers);
  return null;
}

// sendBeacon always sends credentials, and browsers refuse a credentialed preflight answered with origin "*"
function ingestCorsHeaders(req: IncomingMessage): Record<string, string> {
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !origin) return {};
  return { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', vary: 'Origin' };
}

const faviconContent = readFileSync(fileURLToPath(new URL('./favicon.ico', import.meta.url)));

function sendJson(
  res: ServerResponse,
  status: number,
  data: unknown,
  extraHeaders: Record<string, string> = {}
): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
    'access-control-allow-headers': CORS_ALLOW_HEADERS,
    'access-control-expose-headers': CORS_EXPOSE_HEADERS,
    ...extraHeaders,
  });
  res.end(JSON.stringify(data));
}

function redirect(res: ServerResponse, location: string): void {
  res.writeHead(302, { location });
  res.end();
}

function authenticateRequest(store: AnalyticsStore, req: IncomingMessage): AuthContext | null {
  const sessionToken = getSessionCookieToken(req);
  if (sessionToken) {
    const user = store.getUserBySessionToken(sessionToken);
    if (user) return { user, via: 'session' };
  }

  const bearer = getBearerToken(req);
  const envApiToken = process.env.AGENTPULSE_API_TOKEN;
  if (bearer && envApiToken && bearer === envApiToken) {
    return {
      user: {
        id: 0,
        email: 'api-token@local',
        role: 'owner',
        createdAt: new Date(0).toISOString(),
      },
      via: 'api_token',
    };
  }

  if (bearer) {
    const dbUser = store.getUserByApiToken(bearer);
    if (dbUser) return { user: dbUser, via: 'api_token' };
  }

  return null;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const higherLimitContact = (email?: string) => (email ? `email ${email}` : 'contact the operator');

function extractClientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress ?? '';
}

function renderLoginHtml(needsSetup: boolean): string {
  const title = needsSetup ? 'Create Owner Account' : 'Sign In';
  const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
  const subtitle = needsSetup
    ? 'First-time setup: create your FetchedBy owner credentials.'
    : 'Sign in to access your web & agent analytics.';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>FetchedBy — ${title}</title>
  <style>
    :root { color-scheme: dark; --bg: #0b0e14; --card: #131823; --border: #232b3b; --text: #e6edf3; --muted: #8b949e; --accent: #58a6ff; --red: #f85149; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); }
    .box { width: 100%; max-width: 380px; background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 26px; }
    h1 { margin: 0 0 6px 0; font-size: 20px; }
    p { margin: 0 0 18px 0; font-size: 13px; color: var(--muted); }
    label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 6px; }
    input { width: 100%; padding: 9px 11px; margin-bottom: 14px; border-radius: 6px; border: 1px solid var(--border); background: var(--bg); color: var(--text); font-size: 14px; }
    button { width: 100%; padding: 10px; border-radius: 6px; border: 1px solid var(--accent); background: rgba(88,166,255,.15); color: var(--text); font-size: 14px; font-weight: 600; cursor: pointer; }
    button:hover { background: rgba(88,166,255,.25); }
    .err { color: var(--red); font-size: 13px; margin-top: 12px; min-height: 18px; }
  </style>
</head>
<body>
  <form class="box" onsubmit="submitAuth(event)">
    <h1>FetchedBy</h1>
    <p>${subtitle}</p>
    <label for="email">Email</label>
    <input id="email" type="email" required autocomplete="email" placeholder="you@example.com" />
    <label for="password">Password (min 8 chars)</label>
    <input id="password" type="password" required minlength="8" autocomplete="${needsSetup ? 'new-password' : 'current-password'}" />
    <button type="submit">${title}</button>
    <div class="err" id="err"></div>
    <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);text-align:center;font-size:13px;">
      <a href="/docs" style="color:var(--accent);text-decoration:none;">Read the Public Docs &amp; Architecture →</a>
    </div>
  </form>
  <script>
    async function submitAuth(e) {
      e.preventDefault();
      document.getElementById('err').textContent = '';
      const email = document.getElementById('email').value;
      const password = document.getElementById('password').value;
      const res = await fetch('${endpoint}', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        document.getElementById('err').textContent = data.error || 'Authentication failed';
        return;
      }
      location.href = '/';
    }
  </script>
</body>
</html>`;
}

function renderDashboardHtml(user: UserRecord): string {
  const safeEmail = user.email.replace(/[<>&"']/g, '');
  const isOwner = user.role === 'owner';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>FetchedBy — Agent-Native Web Analytics</title>
  <style>
    :root { color-scheme: dark; --bg: #0b0e14; --card: #131823; --border: #232b3b; --text: #e6edf3; --muted: #8b949e; --accent: #58a6ff; --green: #3fb950; --amber: #d29922; --red: #f85149; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }
    header { display: flex; justify-content: space-between; align-items: center; padding: 18px 28px; border-bottom: 1px solid var(--border); }
    h1 { margin: 0; font-size: 18px; letter-spacing: -0.02em; }
    .sub { color: var(--muted); font-size: 13px; }
    .actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    select, button { background: var(--card); color: var(--text); border: 1px solid var(--border); padding: 7px 12px; border-radius: 6px; cursor: pointer; font-size: 13px; }
    select:hover, button:hover { border-color: var(--accent); }
    main { max-width: 1180px; margin: 0 auto; padding: 24px 28px; display: grid; gap: 18px; }
    .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(460px, 1fr)); gap: 18px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 16px 18px; }
    .card h2 { margin: 0 0 12px 0; font-size: 14px; color: var(--muted); font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
    .stat { font-size: 28px; font-weight: 700; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 500; }
    .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; border: 1px solid var(--border); }
    .pill.human { color: var(--green); border-color: rgba(63,185,80,.4); }
    .pill.ai_user_proxy, .pill.mcp_client { color: var(--accent); border-color: rgba(88,166,255,.4); }
    .pill.browser_agent, .pill.ai_search_indexer { color: var(--amber); border-color: rgba(210,153,34,.4); }
    .pill.unconfirmed_browser { color: var(--muted); }
    .pill.spoofed_or_scraper, .pill.ai_trainer { color: var(--red); border-color: rgba(248,81,73,.4); }
    .empty { color: var(--muted); font-size: 13px; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>FetchedBy</h1>
      <div class="sub">MIT-licensed unified telemetry for Humans, Browser Agents, AI Crawlers, and MCP Servers</div>
    </div>
    <div class="actions">
      <select id="site-select" onchange="onSiteChange()"></select>
      ${isOwner ? '<button onclick="addSite()">+ Add Site</button>' : ''}
      <button onclick="seedDemo()">Simulate Multi-Actor Traffic</button>
      <button onclick="load()">Refresh</button>
      <button onclick="location.href='/docs'">Docs</button>
      <a class="sub" id="credit" href="/credit" hidden></a>
      <span class="sub">${safeEmail} (${user.role})</span>
      <button onclick="newToken()">New API token</button>
      <button onclick="logout()">Logout</button>
    </div>
  </header>
  <main>
    <section class="card" id="tokenBox" hidden><h2>New API token</h2><pre style="white-space:pre-wrap;word-break:break-all;margin:0 0 8px"></pre><p class="sub" style="margin:0"></p></section>
    <div class="grid-3" id="summary-cards"></div>
    <div class="grid-2">
      <section class="card">
        <h2>Actor Breakdown</h2>
        <div id="actors"></div>
      </section>
      <section class="card">
        <h2>AI Readiness & Crawl Issues</h2>
        <div id="readiness"></div>
      </section>
    </div>
    <div class="grid-2">
      <section class="card">
        <h2>Top Pages (Human vs AI)</h2>
        <div id="pages"></div>
      </section>
      <section class="card">
        <h2>MCP Tool Telemetry</h2>
        <div id="mcp"></div>
      </section>
    </div>
    <section class="card">
      <h2>Recent Unified Event Stream</h2>
      <div id="recent"></div>
    </section>
  </main>
  <script src="/tracker.js" data-site="default" data-endpoint="/api/ingest"></script>
  <script>
    let currentSiteId = new URLSearchParams(location.search).get('siteId') || 'default';
    function esc(v) {
      return String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    }
    async function loadSites() {
      const data = await fetch('/api/sites').then(r => r.json());
      const select = document.getElementById('site-select');
      const sites = data.sites || [];
      if (!sites.some(s => s.siteId === currentSiteId) && sites.length) {
        currentSiteId = sites[0].siteId;
      }
      select.innerHTML = sites
        .map(s => '<option value="' + esc(s.siteId) + '"' + (s.siteId === currentSiteId ? ' selected' : '') + '>' + esc(s.name) + ' (' + esc(s.events24h ?? 0) + ')</option>')
        .join('');
    }
    function onSiteChange() {
      currentSiteId = document.getElementById('site-select').value;
      const url = new URL(location.href);
      url.searchParams.set('siteId', currentSiteId);
      history.replaceState(null, '', url.toString());
      load();
    }
    async function addSite() {
      const siteId = prompt('Site ID (letters, numbers, ., _, -):', 'blog');
      if (!siteId) return;
      const name = prompt('Display name:', siteId) || siteId;
      const domain = prompt('Domain (optional, e.g. blog.example.com):', '') || undefined;
      const res = await fetch('/api/sites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ siteId, name, domain }),
      });
      if (!res.ok) {
        const err = await res.json();
        alert(err.error || 'Failed to add site');
        return;
      }
      currentSiteId = siteId;
      await load();
    }
    async function newToken() {
      const box = document.getElementById('tokenBox');
      const r = await fetch('/api/tokens/rotate', { method: 'POST', credentials: 'same-origin' });
      const b = await r.json();
      box.hidden = false;
      box.querySelector('pre').textContent = r.ok ? b.token : b.error;
      box.querySelector('p').textContent = r.ok ? 'Copy it now: it will not be shown again. ' + b.note : '';
    }

    async function logout() {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
      location.href = '/login';
    }
    async function loadCredit() {
      const res = await fetch('/api/credit', { credentials: 'same-origin' }).catch(() => null);
      if (!res || !res.ok) return;
      const c = await res.json();
      const el = document.getElementById('credit');
      el.textContent = 'Credit $' + Number(c.balanceUsd).toFixed(2) + ' · top up';
      el.hidden = false;
    }
    async function load() {
      loadCredit();
      await loadSites();
      const q = 'siteId=' + encodeURIComponent(currentSiteId);
      const [ov, rec] = await Promise.all([
        fetch('/api/overview?' + q + '&windowHours=24', { credentials: 'same-origin' }).then(r => { if (r.status === 401) location.href = '/login'; return r.json(); }),
        fetch('/api/events?' + q + '&limit=15', { credentials: 'same-origin' }).then(r => r.json()),
      ]);
      document.getElementById('summary-cards').innerHTML = [
        ['Total Events (24h)', ov.totalEvents],
        ['Unique Actors (24h)', ov.uniqueActors],
        ['AI Readiness Alerts', ov.aiReadinessIssues.length],
        ['MCP Tools Active', ov.mcpTools.length],
      ].map(([label, val]) => '<div class="card"><h2>' + esc(label) + '</h2><div class="stat">' + esc(val) + '</div></div>').join('');

      document.getElementById('actors').innerHTML = ov.byActorType.length
        ? '<table><tr><th>Actor Type</th><th>Events</th><th>Unique</th><th>Bytes</th></tr>' +
          ov.byActorType.map(r => '<tr><td><span class="pill ' + esc(r.actorType) + '">' + esc(r.actorType) + '</span></td><td>' + r.events + '</td><td>' + r.uniqueActors + '</td><td>' + r.bytesOut + '</td></tr>').join('') + '</table>'
        : '<div class="empty">No events recorded yet.</div>';

      document.getElementById('readiness').innerHTML = ov.aiReadinessIssues.length
        ? '<table><tr><th>Path</th><th>Issue</th><th>Actors</th><th>Hits</th></tr>' +
          ov.aiReadinessIssues.map(r => '<tr><td>' + esc(r.path) + '</td><td>' + esc(r.issue) + '</td><td>' + esc(r.actors.join(', ')) + '</td><td>' + r.count + '</td></tr>').join('') + '</table>'
        : '<div class="empty">No AI crawl errors or empty JS shells detected.</div>';

      document.getElementById('pages').innerHTML = ov.topPages.length
        ? '<table><tr><th>Path</th><th>Human</th><th>AI Proxy</th><th>Indexer</th><th>Errors</th></tr>' +
          ov.topPages.map(r => '<tr><td>' + esc(r.path) + '</td><td>' + r.humanViews + '</td><td>' + r.aiProxyFetches + '</td><td>' + r.indexerHits + '</td><td>' + r.errors + '</td></tr>').join('') + '</table>'
        : '<div class="empty">No page traffic yet.</div>';

      document.getElementById('mcp').innerHTML = ov.mcpTools.length
        ? '<table><tr><th>Tool</th><th>Calls</th><th>Success</th><th>Avg ms</th></tr>' +
          ov.mcpTools.map(r => '<tr><td>' + esc(r.toolName) + '</td><td>' + r.calls + '</td><td>' + Math.round(r.successRate * 100) + '%</td><td>' + r.avgDurationMs + '</td></tr>').join('') + '</table>'
        : '<div class="empty">No MCP tool calls yet.</div>';

      document.getElementById('recent').innerHTML = rec.events.length
        ? '<table><tr><th>Time</th><th>Actor</th><th>Name</th><th>Surface</th><th>Event</th><th>Path</th><th>Merged</th></tr>' +
          rec.events.map(e => '<tr><td>' + esc(e.timestamp.slice(11, 19)) + '</td><td><span class="pill ' + esc(e.actorType) + '">' + esc(e.actorType) + '</span></td><td>' + esc(e.actorName) + '</td><td>' + esc(e.surface) + '</td><td>' + esc(e.eventName) + '</td><td>' + esc(e.path) + '</td><td>' + e.mergedCount + 'x</td></tr>').join('') + '</table>'
        : '<div class="empty">No recent events.</div>';
    }
    async function seedDemo() {
      const sample = [
        { siteId: currentSiteId, surface: 'http_edge', eventName: 'pageview', path: '/pricing', userAgent: 'ChatGPT-User/1.0', ip: '23.98.142.10', statusCode: 200, bytesOut: 14200 },
        { siteId: currentSiteId, surface: 'http_edge', eventName: 'pageview', path: '/docs/api', userAgent: 'PerplexityBot/1.0', statusCode: 200, bytesOut: 8900, behavior: { emptyShell: true } },
        { siteId: currentSiteId, surface: 'web_js', eventName: 'pageview', path: '/pricing', userAgent: 'Mozilla/5.0 Chrome/130.0', behavior: { pointerEntropy: 0.72, scrollEvents: 4 } },
        { siteId: currentSiteId, surface: 'web_js', eventName: 'pageview', path: '/signup', userAgent: 'Mozilla/5.0 HeadlessChrome/130.0', behavior: { webdriver: true, pointerEntropy: 0.01 } },
        { siteId: currentSiteId, surface: 'mcp_tool', eventName: 'mcp_call', mcpClientName: 'Claude Desktop', mcpToolName: 'search_docs', mcpSuccess: true, durationMs: 42 },
      ];
      await fetch('/api/ingest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sample) });
      load();
    }
    load();
  </script>
</body>
</html>`;
}

export async function handleAnalyticsRequest(
  store: AnalyticsStore,
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const pathname = url.pathname;
  const ingestHeaders = pathname === '/api/ingest' ? ingestCorsHeaders(req) : {};

  const moved = movedTo(req.method ?? 'GET', req.headers.host, pathname, url.search, paidContext(store).publicUrl, legacyHostsFromEnv());
  if (moved) {
    res.writeHead(301, { location: moved, 'cache-control': 'public, max-age=86400' });
    res.end();
    return;
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
      'access-control-allow-headers': CORS_ALLOW_HEADERS,
      ...ingestHeaders,
    });
    res.end();
    return;
  }

  if (req.method === 'GET' && pathname === '/tracker.js') {
    res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'public, max-age=300' });
    res.end(trackerScript);
    return;
  }

  if (req.method === 'GET' && pathname === '/favicon.ico') {
    res.writeHead(200, { 'content-type': 'image/x-icon', 'cache-control': 'public, max-age=86400' });
    res.end(faviconContent);
    return;
  }

  if (req.method === 'GET' && pathname === '/health') {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'GET') {
    const ctx = paidContext(store);
    const text = pathname === '/llms.txt' || pathname === '/llm.txt' ? llmsTxt(ctx) : pathname === '/robots.txt' ? robotsTxt(ctx) : null;
    if (text !== null) {
      recordOwnRequest(store, req, pathname, 200);
      return sendText(res, pathname === '/robots.txt' ? 'text/plain; charset=utf-8' : 'text/markdown; charset=utf-8', text);
    }
    const discovery = { '/openapi.json': openapi, '/.well-known/x402': wellKnownX402, '/agents.json': agentsJson, '/.well-known/agents.json': agentsJson }[pathname];
    if (discovery) {
      recordOwnRequest(store, req, pathname, 200);
      return sendJson(res, 200, discovery(ctx), { 'cache-control': 'no-cache' });
    }
  }

  if (req.method === 'POST' && pathname === '/api/ingest') {
    try {
      const raw = await readBody(req);
      const parsed = JSON.parse(raw) as IngestPayload | IngestPayload[];
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const reqUa = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined;
      const reqIp = extractClientIp(req);
      const headerKey = typeof req.headers['x-ingest-key'] === 'string' ? req.headers['x-ingest-key'] : undefined;
      const queryKey = url.searchParams.get('key') ?? undefined;
      const providedKey = headerKey ?? queryKey;

      const perSite = new Map<string, number>();
      for (const item of items) {
        const targetSite = item.siteId ?? 'default';
        if (!store.verifyIngestKey(targetSite, providedKey)) {
          sendJson(res, 401, { error: `Invalid or missing ingest key for site '${targetSite}'` }, ingestHeaders);
          return;
        }
        perSite.set(targetSite, (perSite.get(targetSite) ?? 0) + 1);
      }
      const quota = eventQuotaFor(store.db);
      for (const [targetSite, count] of perSite) {
        const retryAfter = ingestRateLimit.take(targetSite, count);
        if (retryAfter > 0) {
          sendJson(res, 429, { error: `Fair-use rate limit for site '${targetSite}'; retry in ${retryAfter}s` }, { 'retry-after': String(retryAfter), ...ingestHeaders });
          return;
        }
        // Checked after the rate limit, so a request turned away for speed doesn't use up the month
        const monthly = quota.take(targetSite, count);
        if (!monthly.allowed) {
          sendJson(res, 429, { error: `Site '${targetSite}' has used its ${monthly.limit.toLocaleString('en-US')} events for this month. Events resume on the 1st; for a higher limit, ${higherLimitContact(paidContext(store).contactEmail)}.` }, { 'retry-after': String(monthly.retryAfterSeconds), ...ingestHeaders });
          return;
        }
      }

      const stored = items.map((item) =>
        store.ingest({
          ...item,
          userAgent: item.userAgent ?? reqUa,
          ip: item.ip ?? reqIp,
        })
      );
      sendJson(res, 202, { accepted: stored.length, events: stored }, ingestHeaders);
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid ingest payload' });
    }
    return;
  }

  const auth = authenticateRequest(store, req);

  const mailer = reportMailer();
  if (mailer && (pathname.startsWith('/reports/') || (pathname.startsWith('/api/sites/') && pathname.endsWith('/reports')))) {
    const ctx = paidContext(store);
    const handled = await reportRoute({
      signup: { store, mailer, publicUrl: ctx.publicUrl },
      links: publicLinks(ctx),
      signedIn: Boolean(auth),
      canReadSite: (siteId) => Boolean(auth && store.canAccessSite(auth.user, siteId, 'viewer')),
      readBody: () => readBody(req),
    }, req, res, pathname, url);
    if (handled) return;
  }

  if (mailer && (pathname.startsWith('/account/') || pathname.startsWith('/api/account/'))) {
    const ctx = paidContext(store);
    const handled = await accountRoute({
      mail: { store, mailer, publicUrl: ctx.publicUrl },
      links: publicLinks(ctx),
      userId: auth && auth.user.id > 0 ? auth.user.id : null,
      readBody: () => readBody(req),
    }, req, res, pathname, url);
    if (handled) return;
  }

  if (pathname === '/mcp') {
    const ctx = paidContext(store);
    const reply: McpHttpReply = req.method !== 'POST'
      ? MCP_METHOD_NOT_ALLOWED
      : !auth
        ? mcpUnauthorized(ctx.publicUrl)
        : answerMcpPost(store, userAccess(store, auth.user, ctx.publicUrl, rotationFor(store, auth, req)), await readBody(req));
    res.writeHead(reply.status, { 'access-control-allow-origin': '*', 'access-control-expose-headers': CORS_EXPOSE_HEADERS, ...reply.headers });
    res.end(reply.body === undefined ? undefined : JSON.stringify(reply.body));
    return;
  }

  if (req.method === 'GET' && (pathname === '/docs' || pathname.startsWith('/docs/'))) {
    const slug = pathname === '/docs' || pathname === '/docs/' ? undefined : decodeURIComponent(pathname.slice('/docs/'.length));
    const rendered = renderDocsPageHtml(slug, Boolean(auth));
    const traceId = recordOwnRequest(store, req, pathname, rendered.status);
    res.writeHead(rendered.status, { 'content-type': 'text/html; charset=utf-8' });
    res.end(auth ? rendered.html : rendered.html.replace('</head>', `${selfTrackerTags(traceId, paidContext(store).publicUrl)}</head>`));
    return;
  }

  if (req.method === 'GET' && pathname === '/login') {
    if (auth) {
      redirect(res, '/');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(renderLoginHtml(store.countUsers() === 0));
    return;
  }

  if (req.method === 'GET' && pathname === '/api/auth/me') {
    sendJson(res, 200, {
      needsSetup: store.countUsers() === 0,
      authenticated: Boolean(auth),
      user: auth?.user ?? null,
    });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/auth/setup') {
    if (store.countUsers() > 0) {
      sendJson(res, 409, { error: 'Owner account already exists' });
      return;
    }
    try {
      const body = JSON.parse(await readBody(req)) as { email?: string; password?: string };
      const user = store.createUser(String(body.email ?? ''), String(body.password ?? ''), 'owner');
      const session = store.createSession(user.id);
      sendJson(res, 201, { user }, { 'set-cookie': buildSessionCookie(session.token, req) });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid setup payload' });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/auth/login') {
    try {
      const body = JSON.parse(await readBody(req)) as { email?: string; password?: string };
      const user = store.authenticateUser(String(body.email ?? ''), String(body.password ?? ''));
      if (!user) {
        sendJson(res, 401, { error: 'Invalid email or password' });
        return;
      }
      const session = store.createSession(user.id);
      sendJson(res, 200, { user }, { 'set-cookie': buildSessionCookie(session.token, req) });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid login payload' });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/auth/logout') {
    const token = getSessionCookieToken(req);
    if (token) store.deleteSession(token);
    sendJson(res, 200, { ok: true }, { 'set-cookie': clearSessionCookie(req) });
    return;
  }

  if (req.method === 'GET' && pathname === '/demo') {
    const ctx = paidContext(store);
    const traceId = recordOwnRequest(store, req, pathname, 200);
    const range = parseRange(url.searchParams.get('range'));
    const data = demoData(store, selfSiteId(), range);
    const tried = agentModeSessions(store.db, selfSiteId(), new Date(Date.now() - DEMO_RANGES[range].hours * 3_600_000).toISOString());
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(renderDemoPage(data, publicLinks(ctx), selfTrackerTags(traceId, ctx.publicUrl), tried));
    return;
  }

  const stripe = stripeConfigFromEnv();
  if (stripe && (pathname === '/buy' || pathname.startsWith('/buy/') || pathname === '/api/stripe/webhook')) {
    const ctx = paidContext(store);
    const handled = await cardRoute({
      ctx,
      stripe,
      links: publicLinks(ctx),
      headTags: () => selfTrackerTags(recordOwnRequest(store, req, pathname, 200), ctx.publicUrl),
      readBody: () => readBody(req),
      sessionCookie: (userId) => buildSessionCookie(store.createSession(userId).token, req),
    }, req, res, pathname, url);
    if (handled) return;
  }

  if (stripe && (pathname === '/credit' || pathname.startsWith('/credit/') || pathname === '/api/credit' || pathname.startsWith('/api/credit/'))) {
    const ctx = paidContext(store);
    const handled = await creditRoute({
      ctx,
      stripe,
      links: publicLinks(ctx),
      user: auth?.user ?? null,
      headTags: () => selfTrackerTags(recordOwnRequest(store, req, pathname, 200), ctx.publicUrl),
      readBody: () => readBody(req),
    }, req, res, pathname, url);
    if (handled) return;
  }

  if (pathname === '/try' || pathname === '/api/trial') {
    const ctx = paidContext(store);
    // Only a server that sells hosted sites hands out trials; a self-hosted install never does
    if (selling(ctx.config) || ctx.cardCheckout) {
      const handled = await trialRoute({
        ctx,
        limit: trialLimit,
        links: publicLinks(ctx),
        address: clientIp(req),
        mailer,
        headTags: () => selfTrackerTags(recordOwnRequest(store, req, pathname, 200), ctx.publicUrl),
        readBody: () => readBody(req),
        sessionCookie: (userId) => buildSessionCookie(store.createSession(userId).token, req),
      }, req, res, pathname);
      if (handled) return;
    }
  }

  if (req.method === 'GET' && pathname === '/agents') {
    const ctx = paidContext(store);
    const traceId = recordOwnRequest(store, req, pathname, 200);
    const tally = confessionsFor(store.db).tally(selfSiteId(), BENCHMARK_DAYS);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(renderAgentsPage(agentBenchmark(store, selfSiteId()), tally, confessionsFor(store.db).selfTests(selfSiteId()), publicLinks(ctx), selfTrackerTags(traceId, ctx.publicUrl)));
    return;
  }

  if (req.method === 'GET' && pathname === '/caught') {
    const ctx = paidContext(store);
    const traceId = recordOwnRequest(store, req, pathname, 200);
    const tally = confessionsFor(store.db).tally(selfSiteId(), BENCHMARK_DAYS);
    // no-store: each load carries its own trace id, so a cached copy would hand every visitor the same verdict
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(renderCaughtPage(traceId, tally, confessionsFor(store.db).selfTests(selfSiteId()), publicLinks(ctx), selfTrackerTags(traceId, ctx.publicUrl)));
    return;
  }

  if (req.method === 'GET' && pathname === '/api/caught/verdict') {
    const answer = answerVerdict(store, selfSiteId(), url.searchParams.get('trace'));
    sendJson(res, answer.status, answer.body, { 'cache-control': 'no-store' });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/caught/confess') {
    const answer = answerConfession(store, confessionsFor(store.db), selfSiteId(), await readBody(req));
    sendJson(res, answer.status, answer.body);
    return;
  }

  if (req.method === 'GET' && pathname === '/') {
    if (!auth) {
      const ctx = paidContext(store);
      const traceId = recordOwnRequest(store, req, pathname, 200);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
      res.end(renderLandingPage({
        week: demoData(store, selfSiteId(), '7d'),
        plans: ctx.plans,
        publicUrl: ctx.publicUrl,
        links: publicLinks(ctx),
        headTags: selfTrackerTags(traceId, ctx.publicUrl),
        cardCheckout: ctx.cardCheckout,
      }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(renderDashboardHtml(auth.user));
    return;
  }

  // All remaining /api/* routes require authentication
  if (!auth) {
    const isPaidRoute = (req.method === 'POST' && pathname === '/api/sites') ||
      ((req.method === 'POST' || req.method === 'GET') && RENEW_PATH.test(pathname));
    if (!isPaidRoute) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
  }

  if (auth && req.method === 'POST' && pathname === '/api/tokens/rotate') {
    const answer = answerRotate(store, auth, req, paidContext(store).publicUrl);
    sendJson(res, answer.status, answer.body, { 'cache-control': 'no-store' });
    return;
  }

  if (auth && req.method === 'GET' && pathname === '/api/tokens') {
    const answer = answerListTokens(store, auth);
    sendJson(res, answer.status, answer.body);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/sites') {
    sendJson(res, 200, { sites: store.listSitesForUser(auth.user) });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/sites') {
    if (auth && auth.user.role !== 'owner' && !selling(x402ConfigFromEnv()) && !stripeConfigFromEnv()) {
      sendJson(res, 403, { error: 'Owner role required to create or update sites' });
      return;
    }
    // Anyone but a global owner buys a site; owners create them free
    if (!auth || auth.user.role !== 'owner') {
      let rawBody: string;
      try {
        rawBody = await readBody(req);
      } catch (err) {
        sendJson(res, 413, { error: err instanceof Error ? err.message : 'Invalid body' });
        return;
      }
      const ctx = paidContext(store);
      // A signed-in account with credit pays from its balance; a request carrying an x402 payment always pays that way
      const credit: CreditAttempt = auth && !paymentHeader(req) ? creditSiteSignup(ctx, auth.user, rawBody) : { fallback: null };
      const result = 'reply' in credit ? credit.reply : withCreditNote(await paidSiteSignup(ctx, rawBody, paymentHeader(req)), credit.fallback);
      sendJson(res, result.status, result.body, result.headers);
      return;
    }

    try {
      const raw = await readBody(req);
      const input = JSON.parse(raw) as UpsertSiteInput;
      const site = store.upsertSite(input);
      sendJson(res, 201, { site });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid site payload' });
    }
    return;
  }

  const renewMatch = req.method === 'POST' || req.method === 'GET' ? RENEW_PATH.exec(pathname) : null;
  if (renewMatch) {
    const ctx = paidContext(store);
    const siteId = decodeURIComponent(renewMatch[1]).toLowerCase();
    const plan = url.searchParams.get('plan') ?? undefined;
    const credit: CreditAttempt = auth && req.method === 'POST' && !paymentHeader(req) ? creditRenewal(ctx, auth.user, siteId, plan) : { fallback: null };
    const result = 'reply' in credit ? credit.reply : withCreditNote(await renewSite(ctx, siteId, plan, paymentHeader(req)), credit.fallback);
    sendJson(res, result.status, result.body, result.headers);
    return;
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/sites/')) {
    if (auth.user.role !== 'owner') {
      sendJson(res, 403, { error: 'Owner role required to delete sites' });
      return;
    }
    const siteId = decodeURIComponent(pathname.slice('/api/sites/'.length));
    try {
      const deleted = store.deleteSite(siteId);
      sendJson(res, deleted ? 200 : 404, deleted ? { deleted: true, siteId } : { error: 'Site not found' });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Cannot delete site' });
    }
    return;
  }

  if (req.method === 'GET' && pathname === '/api/users') {
    if (auth.user.role !== 'owner') {
      sendJson(res, 403, { error: 'Owner role required' });
      return;
    }
    sendJson(res, 200, { users: store.listUsers() });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/users') {
    if (auth.user.role !== 'owner') {
      sendJson(res, 403, { error: 'Owner role required' });
      return;
    }
    try {
      const body = JSON.parse(await readBody(req)) as {
        email?: string;
        password?: string;
        role?: GlobalRole;
        memberships?: Array<{ siteId: string; role: SiteRole }>;
      };
      const userRole: GlobalRole = body.role === 'owner' ? 'owner' : 'member';
      const user = store.createUser(String(body.email ?? ''), String(body.password ?? ''), userRole);
      for (const m of body.memberships ?? []) {
        store.setSiteMembership(user.id, m.siteId, m.role);
      }
      sendJson(res, 201, { user });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid user payload' });
    }
    return;
  }

  if (req.method === 'GET' && pathname === '/api/overview') {
    const siteId = url.searchParams.get('siteId') ?? 'default';
    if (!store.canAccessSite(auth.user, siteId, 'viewer')) {
      sendJson(res, 403, { error: `Access denied for site '${siteId}'` });
      return;
    }
    const paid = await lapsedPlanGate(store, req, res, url, auth.user, siteId);
    if (!paid) return;
    const windowHours = Number(url.searchParams.get('windowHours') ?? '24') || 24;
    sendJson(res, 200, buildOverviewReport(store, siteId, windowHours), paid.headers);
    return;
  }

  if (req.method === 'GET' && pathname.startsWith('/api/metric/')) {
    const metricName = pathname.slice('/api/metric/'.length);
    const siteId = url.searchParams.get('siteId') ?? 'default';
    if (!store.canAccessSite(auth.user, siteId, 'viewer')) {
      sendJson(res, 403, { error: `Access denied for site '${siteId}'` });
      return;
    }
    if (!SEMANTIC_METRICS[metricName]) {
      sendJson(res, 404, { error: `Unknown metric: ${metricName}` });
      return;
    }
    const paid = await lapsedPlanGate(store, req, res, url, auth.user, siteId);
    if (!paid) return;
    const windowHours = Number(url.searchParams.get('windowHours') ?? '24') || 24;
    sendJson(res, 200, querySemanticMetric(store, metricName, siteId, windowHours), paid.headers);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/events') {
    const siteId = url.searchParams.get('siteId') ?? 'default';
    if (!store.canAccessSite(auth.user, siteId, 'viewer')) {
      sendJson(res, 403, { error: `Access denied for site '${siteId}'` });
      return;
    }
    const paid = await lapsedPlanGate(store, req, res, url, auth.user, siteId);
    if (!paid) return;
    const limit = Math.min(Number(url.searchParams.get('limit') ?? '50') || 50, 200);
    sendJson(res, 200, { siteId, events: store.listRecent(siteId, limit) }, paid.headers);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/sessions') {
    const siteId = url.searchParams.get('siteId') ?? 'default';
    if (!store.canAccessSite(auth.user, siteId, 'viewer')) {
      sendJson(res, 403, { error: `Access denied for site '${siteId}'` });
      return;
    }
    const paid = await lapsedPlanGate(store, req, res, url, auth.user, siteId);
    if (!paid) return;
    const limit = Math.min(Number(url.searchParams.get('limit') ?? '20') || 20, 100);
    sendJson(res, 200, { siteId, sessions: listSessionJourneys(store, siteId, limit) }, paid.headers);
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
}

export function createAnalyticsServer(store: AnalyticsStore): Server {
  return createServer((req, res) => {
    void handleAnalyticsRequest(store, req, res);
  });
}
