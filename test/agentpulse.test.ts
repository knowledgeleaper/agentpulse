import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import test from 'node:test';
import { classifyActor } from '../src/classifier.ts';
import { AnalyticsStore } from '../src/db.ts';
import { loadDocPages, renderMarkdownToHtml } from '../src/docs.ts';
import { buildEdgeEvent, detectEmptyShell } from '../src/edge.ts';
import { handleMcpRequest } from '../src/mcp.ts';
import { buildOverviewReport, querySemanticMetric } from '../src/metrics.ts';
import { handleAnalyticsRequest } from '../src/server.ts';

test('classifies humans, browser agents, verified AI proxies, spoofed scrapers, and MCP clients', () => {
  const human = classifyActor({
    surface: 'web_js',
    eventName: 'pageview',
    userAgent: 'Mozilla/5.0 Chrome/130.0',
    behavior: { webdriver: false, pointerEntropy: 0.65, scrollEvents: 3 },
  });
  assert.equal(human.actorType, 'human');

  const browserAgent = classifyActor({
    surface: 'web_js',
    eventName: 'pageview',
    userAgent: 'Mozilla/5.0 Chrome/130.0',
    behavior: { webdriver: true, pointerEntropy: 0.01 },
  });
  assert.equal(browserAgent.actorType, 'browser_agent');

  const verifiedProxy = classifyActor({
    surface: 'http_edge',
    eventName: 'pageview',
    userAgent: 'ChatGPT-User/1.0',
    ip: '23.98.142.12',
  });
  assert.equal(verifiedProxy.actorType, 'ai_user_proxy');

  const spoofedProxy = classifyActor({
    surface: 'http_edge',
    eventName: 'pageview',
    userAgent: 'ChatGPT-User/1.0',
    ip: '198.51.100.44',
  });
  assert.equal(spoofedProxy.actorType, 'spoofed_or_scraper');

  const llmsTxt = classifyActor({
    surface: 'http_edge',
    eventName: 'pageview',
    path: '/llms.txt',
    userAgent: 'CustomAgent/0.1',
  });
  assert.equal(llmsTxt.actorType, 'ai_user_proxy');

  const mcp = classifyActor({
    surface: 'mcp_tool',
    eventName: 'mcp_call',
    mcpClientName: 'Claude Code',
  });
  assert.equal(mcp.actorType, 'mcp_client');
  assert.equal(mcp.actorName, 'Claude Code');
});

test('deduplicates Edge HTTP fetch and Browser JS pageview sharing the same traceId', () => {
  const store = new AnalyticsStore(':memory:', 'test-salt');
  try {
    const edge = buildEdgeEvent({
      method: 'GET',
      path: '/pricing',
      userAgent: 'Mozilla/5.0 Chrome/130.0',
      ip: '203.0.113.9',
      statusCode: 200,
      bytesOut: 12000,
    });
    const first = store.ingest(edge.payload);
    const second = store.ingest({
      traceId: edge.traceId,
      surface: 'web_js',
      eventName: 'pageview',
      path: '/pricing',
      userAgent: 'Mozilla/5.0 Chrome/130.0',
      ip: '203.0.113.9',
      durationMs: 420,
      behavior: { pointerEntropy: 0.81, scrollEvents: 2 },
    });

    assert.equal(first.id, second.id);
    assert.equal(second.mergedCount, 2);
    assert.equal(second.surface, 'web_js');
    assert.equal(second.statusCode, 200);
    assert.equal(second.bytesOut, 12000);
    assert.equal(store.listRecent('default', 10).length, 1);
  } finally {
    store.close();
  }
});

test('detects empty JS shells, computes semantic metrics, and links AI fetch to human visit', () => {
  const store = new AnalyticsStore(':memory:', 'test-salt');
  try {
    const emptyHtml = '<!doctype html><html><body><div id="root"></div><script src="/app.js"></script></body></html>';
    assert.equal(detectEmptyShell(emptyHtml), true);

    const t0 = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const t1 = new Date(Date.now() - 5 * 60 * 1000).toISOString();

    const edgeAi = buildEdgeEvent({
      method: 'GET',
      path: '/docs/api',
      userAgent: 'PerplexityBot/1.0',
      statusCode: 200,
      bytesOut: 950,
      htmlBodySample: emptyHtml,
    });
    store.ingest({ ...edgeAi.payload, timestamp: t0 });

    store.ingest({
      timestamp: t0,
      surface: 'http_edge',
      eventName: 'pageview',
      path: '/pricing',
      userAgent: 'ChatGPT-User/1.0',
      ip: '23.98.142.8',
      statusCode: 200,
      bytesOut: 14000,
    });

    store.ingest({
      timestamp: t1,
      surface: 'web_js',
      eventName: 'pageview',
      path: '/pricing',
      userAgent: 'Mozilla/5.0 Chrome/130.0',
      behavior: { pointerEntropy: 0.7 },
    });

    store.ingest({
      surface: 'mcp_tool',
      eventName: 'mcp_call',
      mcpClientName: 'Cursor',
      mcpToolName: 'search_docs',
      mcpSuccess: true,
      durationMs: 35,
    });

    const overview = buildOverviewReport(store, 'default', 24);
    assert.equal(overview.aiReadinessIssues.length, 1);
    assert.equal(overview.aiReadinessIssues[0].issue, 'empty_js_shell');
    assert.equal(overview.mcpTools[0].toolName, 'search_docs');
    assert.equal(overview.agentToHumanCorrelations.length, 1);
    assert.equal(overview.agentToHumanCorrelations[0].subsequentDirectHumanVisits, 1);

    const mcpMetric = querySemanticMetric(store, 'mcp_tool_success_rate', 'default', 24);
    assert.equal(mcpMetric.metric, 'mcp_tool_success_rate');
  } finally {
    store.close();
  }
});

test('handles MCP JSON-RPC initialize, tools/list, and tools/call', () => {
  const store = new AnalyticsStore(':memory:', 'test-salt');
  try {
    store.ingest({
      surface: 'mcp_tool',
      eventName: 'mcp_call',
      mcpClientName: 'Claude Desktop',
      mcpToolName: 'get_pricing',
      mcpSuccess: true,
      durationMs: 25,
    });

    const init = handleMcpRequest(store, { jsonrpc: '2.0', id: 1, method: 'initialize' });
    assert.ok(init && 'result' in init);

    const list = handleMcpRequest(store, { jsonrpc: '2.0', id: 2, method: 'tools/list' }) as {
      result: { tools: Array<{ name: string }> };
    };
    assert.ok(list.result.tools.some((t) => t.name === 'query_metric'));

    const call = handleMcpRequest(store, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'query_metric', arguments: { metric: 'mcp_tool_success_rate' } },
    }) as { result: { content: Array<{ text: string }> } };
    const parsed = JSON.parse(call.result.content[0].text) as { data: Array<{ toolName: string }> };
    assert.equal(parsed.data[0].toolName, 'get_pricing');
  } finally {
    store.close();
  }
});

async function dispatchMockRequest(
  store: AnalyticsStore,
  method: string,
  url: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {}
): Promise<{ status: number; body: string; headers: Record<string, string> }> {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []) as unknown as IncomingMessage;
  req.method = method;
  req.url = url;
  req.headers = { 'content-type': 'application/json', 'user-agent': 'TestRunner/1.0', ...extraHeaders };
  (req as unknown as { socket: { remoteAddress: string } }).socket = { remoteAddress: '127.0.0.1' };

  let status = 200;
  let headers: Record<string, string> = {};
  const chunks: Buffer[] = [];
  const res = {
    writeHead(code: number, hdrs: Record<string, string> = {}) {
      status = code;
      for (const [k, v] of Object.entries(hdrs)) {
        headers[k.toLowerCase()] = v;
      }
      return this;
    },
    end(chunk?: string | Buffer) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    },
  } as unknown as ServerResponse;

  await handleAnalyticsRequest(store, req, res);
  return { status, body: Buffer.concat(chunks).toString('utf8'), headers };
}

function extractCookiePair(setCookieHeader: string | undefined): string {
  assert.ok(setCookieHeader, 'expected set-cookie header');
  return setCookieHeader.split(';')[0];
}

test('HTTP handler enforces auth, ingests events, and serves overview, semantic metrics, tracker, and dashboard', async () => {
  const store = new AnalyticsStore(':memory:', 'test-salt');
  try {
    // Public ingestion + tracker work without session
    const ingestRes = await dispatchMockRequest(store, 'POST', '/api/ingest', {
      surface: 'http_edge',
      eventName: 'pageview',
      path: '/docs',
      userAgent: 'Claude-User/1.0',
      statusCode: 403,
      bytesOut: 512,
    });
    assert.equal(ingestRes.status, 202);

    const trackerRes = await dispatchMockRequest(store, 'GET', '/tracker.js');
    assert.equal(trackerRes.status, 200);
    assert.ok(trackerRes.body.includes('agentpulse'));

    // Unauthenticated dashboard redirects to /login and API returns 401
    const landing = await dispatchMockRequest(store, 'GET', '/');
    assert.equal(landing.status, 200);
    assert.ok(landing.body.includes('tell people from AI agents'));

    const unauthMetric = await dispatchMockRequest(store, 'GET', '/api/metric/ai_fetch_error_rate');
    assert.equal(unauthMetric.status, 401);

    // First-time setup creates owner and returns session cookie
    const setupRes = await dispatchMockRequest(store, 'POST', '/api/auth/setup', {
      email: 'owner@example.com',
      password: 'super-secret-password',
    });
    assert.equal(setupRes.status, 201);
    const cookie = extractCookiePair(setupRes.headers['set-cookie']);

    // Second setup attempt is rejected
    const secondSetup = await dispatchMockRequest(store, 'POST', '/api/auth/setup', {
      email: 'other@example.com',
      password: 'super-secret-password',
    });
    assert.equal(secondSetup.status, 409);

    // Authenticated requests succeed
    const metricRes = await dispatchMockRequest(
      store,
      'GET',
      '/api/metric/ai_fetch_error_rate',
      undefined,
      { cookie }
    );
    assert.equal(metricRes.status, 200);
    const metricJson = JSON.parse(metricRes.body) as { data: { errorRate: number } };
    assert.equal(metricJson.data.errorRate, 1);

    const htmlRes = await dispatchMockRequest(store, 'GET', '/', undefined, { cookie });
    assert.equal(htmlRes.status, 200);
    assert.ok(htmlRes.body.includes('AgentPulse'));
  } finally {
    store.close();
  }
});

test('supports multiple websites via sites table, ingest key verification, HTTP endpoints, and MCP list_sites', async () => {
  const store = new AnalyticsStore(':memory:', 'test-salt');
  try {
    const setupRes = await dispatchMockRequest(store, 'POST', '/api/auth/setup', {
      email: 'owner@example.com',
      password: 'super-secret-password',
    });
    const cookie = extractCookiePair(setupRes.headers['set-cookie']);

    // Default site exists automatically
    const initialSites = store.listSites();
    assert.equal(initialSites.length, 1);
    assert.equal(initialSites[0].siteId, 'default');

    // Register a protected site via HTTP POST /api/sites
    const createRes = await dispatchMockRequest(
      store,
      'POST',
      '/api/sites',
      {
        siteId: 'docs-site',
        name: 'Docs Portal',
        domain: 'docs.example.com',
        ingestKey: 'secret-123',
      },
      { cookie }
    );
    assert.equal(createRes.status, 201);

    // Missing or wrong ingest key is rejected with 401
    const unauthRes = await dispatchMockRequest(store, 'POST', '/api/ingest', {
      siteId: 'docs-site',
      surface: 'web_js',
      eventName: 'pageview',
      path: '/intro',
    });
    assert.equal(unauthRes.status, 401);

    // Valid x-ingest-key is accepted
    const authRes = await dispatchMockRequest(
      store,
      'POST',
      '/api/ingest',
      {
        siteId: 'docs-site',
        surface: 'web_js',
        eventName: 'pageview',
        path: '/intro',
      },
      { 'x-ingest-key': 'secret-123' }
    );
    assert.equal(authRes.status, 202);

    // Unknown siteId auto-registers on ingest for zero-config multi-site usage
    const autoRes = await dispatchMockRequest(store, 'POST', '/api/ingest', {
      siteId: 'marketing-blog',
      surface: 'http_edge',
      eventName: 'pageview',
      path: '/launch-post',
      userAgent: 'Perplexity-User/1.0',
      statusCode: 200,
    });
    assert.equal(autoRes.status, 202);

    // GET /api/sites lists all 3 sites with 24h event counts
    const sitesRes = await dispatchMockRequest(store, 'GET', '/api/sites', undefined, { cookie });
    assert.equal(sitesRes.status, 200);
    const sitesJson = JSON.parse(sitesRes.body) as { sites: Array<{ siteId: string; events24h: number; hasIngestKey: boolean }> };
    assert.equal(sitesJson.sites.length, 3);
    const docs = sitesJson.sites.find((s) => s.siteId === 'docs-site');
    const blog = sitesJson.sites.find((s) => s.siteId === 'marketing-blog');
    assert.equal(docs?.events24h, 1);
    assert.equal(docs?.hasIngestKey, true);
    assert.equal(blog?.events24h, 1);
    assert.equal(blog?.hasIngestKey, false);

    // MCP list_sites exposes registered sites to AI agents
    const mcpSites = handleMcpRequest(store, {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'list_sites', arguments: {} },
    }) as { result: { content: Array<{ text: string }> } };
    const parsedSites = JSON.parse(mcpSites.result.content[0].text) as Array<{ siteId: string }>;
    assert.ok(parsedSites.some((s) => s.siteId === 'docs-site'));

    // Cannot delete default, can delete custom site
    assert.throws(() => store.deleteSite('default'));
    const delRes = await dispatchMockRequest(store, 'DELETE', '/api/sites/marketing-blog', undefined, { cookie });
    assert.equal(delRes.status, 200);
  } finally {
    store.close();
  }
});

test('enforces per-site RBAC for members, logout revocation, and Bearer API token auth', async () => {
  const store = new AnalyticsStore(':memory:', 'test-salt');
  process.env.AGENTPULSE_API_TOKEN = 'ci-token-xyz';
  try {
    // Owner setup + create site 'client-a'
    const setupRes = await dispatchMockRequest(store, 'POST', '/api/auth/setup', {
      email: 'owner@example.com',
      password: 'owner-password-1',
    });
    const ownerCookie = extractCookiePair(setupRes.headers['set-cookie']);

    await dispatchMockRequest(
      store,
      'POST',
      '/api/sites',
      { siteId: 'client-a', name: 'Client A' },
      { cookie: ownerCookie }
    );

    // Owner creates a member user with viewer access ONLY to 'client-a'
    const createMember = await dispatchMockRequest(
      store,
      'POST',
      '/api/users',
      {
        email: 'viewer@clienta.com',
        password: 'viewer-password-1',
        role: 'member',
        memberships: [{ siteId: 'client-a', role: 'viewer' }],
      },
      { cookie: ownerCookie }
    );
    assert.equal(createMember.status, 201);

    // Member logs in
    const loginRes = await dispatchMockRequest(store, 'POST', '/api/auth/login', {
      email: 'viewer@clienta.com',
      password: 'viewer-password-1',
    });
    assert.equal(loginRes.status, 200);
    const memberCookie = extractCookiePair(loginRes.headers['set-cookie']);

    // Member sees only 'client-a' in /api/sites
    const memberSites = await dispatchMockRequest(store, 'GET', '/api/sites', undefined, { cookie: memberCookie });
    const parsedMemberSites = JSON.parse(memberSites.body) as { sites: Array<{ siteId: string }> };
    assert.deepEqual(parsedMemberSites.sites.map((s) => s.siteId), ['client-a']);

    // Member can read client-a overview, gets 403 on default, gets 403 creating sites/users
    const allowedOverview = await dispatchMockRequest(
      store,
      'GET',
      '/api/overview?siteId=client-a',
      undefined,
      { cookie: memberCookie }
    );
    assert.equal(allowedOverview.status, 200);

    const deniedOverview = await dispatchMockRequest(
      store,
      'GET',
      '/api/overview?siteId=default',
      undefined,
      { cookie: memberCookie }
    );
    assert.equal(deniedOverview.status, 403);

    const deniedCreateSite = await dispatchMockRequest(
      store,
      'POST',
      '/api/sites',
      { siteId: 'nope' },
      { cookie: memberCookie }
    );
    assert.equal(deniedCreateSite.status, 403);

    // Logout revokes session
    const logoutRes = await dispatchMockRequest(store, 'POST', '/api/auth/logout', undefined, { cookie: memberCookie });
    assert.equal(logoutRes.status, 200);
    const afterLogout = await dispatchMockRequest(store, 'GET', '/api/sites', undefined, { cookie: memberCookie });
    assert.equal(afterLogout.status, 401);

    // Bearer API token grants owner access for headless/CI queries
    const bearerRes = await dispatchMockRequest(store, 'GET', '/api/sites', undefined, {
      authorization: 'Bearer ci-token-xyz',
    });
    assert.equal(bearerRes.status, 200);
  } finally {
    delete process.env.AGENTPULSE_API_TOKEN;
    store.close();
  }
});

test('serves public Docusaurus-style docs with Mermaid diagrams and escapes raw HTML in markdown', async () => {
  const pages = loadDocPages();
  assert.deepEqual(
    pages.map((p) => p.slug),
    ['intro', 'why-agentpulse', 'how-it-works', 'bot-test', 'setup-tracking', 'plans-and-billing', 'mcp-and-api', 'deployment']
  );
  const titled = renderMarkdownToHtml('```mermaid title="How a visit is counted"\nflowchart LR\n  A --> B\n```');
  assert.ok(titled.html.includes('<figcaption class="code-head"><span>How a visit is counted</span></figcaption>'));

  const xss = renderMarkdownToHtml('Hello <script>alert(1)</script> **world**');
  assert.ok(!xss.html.includes('<script>alert(1)</script>'));
  assert.ok(xss.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(xss.html.includes('<strong>world</strong>'));

  const store = new AnalyticsStore(':memory:', 'test-salt');
  try {
    // Publicly accessible without session cookie
    const indexRes = await dispatchMockRequest(store, 'GET', '/docs');
    assert.equal(indexRes.status, 200);
    assert.ok(indexRes.body.includes('<pre class="mermaid">'));
    assert.ok(indexRes.body.includes('mermaid.initialize'));
    assert.ok(indexRes.body.includes('Sign In'));

    const whyRes = await dispatchMockRequest(store, 'GET', '/docs/why-agentpulse');
    assert.equal(whyRes.status, 200);
    assert.ok(whyRes.body.includes('Why AgentPulse Is Better'));
    assert.ok(whyRes.body.includes('sequenceDiagram'));

    const missingRes = await dispatchMockRequest(store, 'GET', '/docs/does-not-exist');
    assert.equal(missingRes.status, 404);
  } finally {
    store.close();
  }
});
