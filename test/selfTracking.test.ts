import assert from 'node:assert/strict';
import test from 'node:test';
import { AnalyticsStore } from '../src/db.ts';
import { clearDemoCache } from '../src/demoData.ts';
import { call } from './httpHarness.ts';

const ownVisits = (store: AnalyticsStore) =>
  (store.db.prepare("SELECT path, actor_type AS actorType, surface FROM events WHERE site_id = 'useagentpulse' ORDER BY id").all() as Array<{ path: string; actorType: string; surface: string }>);

test('the public site records its own page and discovery requests, and nothing that would feed on itself', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    await call(store, 'GET', '/', undefined, { 'user-agent': 'Mozilla/5.0 Chrome/130.0' });
    await call(store, 'GET', '/llms.txt', undefined, { 'user-agent': 'ChatGPT-User/1.0' });
    await call(store, 'GET', '/openapi.json', undefined, { 'user-agent': 'GPTBot/1.1' });
    await call(store, 'GET', '/docs', undefined, { 'user-agent': 'ClaudeBot/1.0' });
    await call(store, 'GET', '/demo', undefined, { 'user-agent': 'Mozilla/5.0 Chrome/130.0' });
    const before = ownVisits(store).length;
    assert.equal(before, 5);
    assert.deepEqual(ownVisits(store).map((e) => e.path), ['/', '/llms.txt', '/openapi.json', '/docs', '/demo']);

    // None of these is a visit: the tracker, its beacons, the API, health checks and assets
    await call(store, 'GET', '/tracker.js');
    await call(store, 'GET', '/favicon.ico');
    await call(store, 'GET', '/health');
    await call(store, 'POST', '/api/sites');
    await call(store, 'GET', '/api/overview?siteId=useagentpulse');
    await call(store, 'POST', '/api/ingest', { siteId: 'elsewhere', surface: 'web_js', eventName: 'pageview' });
    assert.equal(ownVisits(store).length, before);

    // The operator's own visits aren't counted
    await call(store, 'GET', '/demo', undefined, { authorization: 'Bearer anything', 'user-agent': 'Mozilla/5.0 Chrome/130.0' });
    assert.equal(ownVisits(store).length, before);
  } finally {
    store.close();
  }
});

test('pages carry a trace id so the browser pageview merges with the server record instead of counting twice', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const page = await call(store, 'GET', '/', undefined, { 'user-agent': 'Mozilla/5.0 Chrome/130.0' });
    const traceId = /name="agentpulse-trace" content="([^"]+)"/.exec(page.text)?.[1];
    assert.ok(traceId);
    assert.match(page.text, /data-site="useagentpulse"/);
    await call(store, 'POST', '/api/ingest', { siteId: 'useagentpulse', traceId, surface: 'web_js', eventName: 'pageview', path: '/', behavior: { pointerEntropy: 0.6 } });
    const visits = ownVisits(store);
    assert.equal(visits.length, 1);
    assert.equal(visits[0].surface, 'web_js');
  } finally {
    store.close();
  }
});

test('the demo page shows the share of visits from agents and bots, with every chart also as a table', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    clearDemoCache();
    const empty = await call(store, 'GET', '/demo?range=24h', undefined, { authorization: 'Bearer operator' });
    assert.match(empty.text, /No visits recorded/);

    for (const ua of ['GPTBot/1.1', 'ChatGPT-User/1.0', 'ChatGPT-User/1.0']) {
      await call(store, 'GET', '/llms.txt', undefined, { 'user-agent': ua });
    }
    // A person clicking the llms.txt link in a browser is a person
    await call(store, 'GET', '/llms.txt', undefined, { 'user-agent': 'Mozilla/5.0 Chrome/130.0', accept: 'text/html,application/xhtml+xml', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' });
    clearDemoCache();
    const demo = await call(store, 'GET', '/demo?range=24h', undefined, { authorization: 'Bearer operator' });
    assert.equal(demo.status, 200);
    assert.match(demo.text, /<p class="hero">75%<\/p>/);
    assert.match(demo.text, /ChatGPT-User/);
    assert.equal((demo.text.match(/as a table<\/summary>/g) ?? []).length, 3);
    assert.doesNotMatch(demo.text, /127\.0\.0\.1/);
  } finally {
    store.close();
  }
});

test('llms.txt fetched without a browser Accept header is still an agent', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    await call(store, 'GET', '/llms.txt', undefined, { 'user-agent': 'Mozilla/5.0 (compatible; SomeAgent)', accept: '*/*' });
    assert.equal(ownVisits(store)[0].actorType, 'ai_user_proxy');
  } finally {
    store.close();
  }
});

test('nothing public claims open source until a repo URL is configured', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  const saved = process.env.AGENTPULSE_REPO_URL;
  try {
    delete process.env.AGENTPULSE_REPO_URL;
    for (const path of ['/', '/llms.txt', '/openapi.json', '/docs/intro', '/docs/why-agentpulse']) {
      const page = await call(store, 'GET', path, undefined, { authorization: 'Bearer operator' });
      assert.doesNotMatch(page.text, /\bMIT\b|open.source|self-host/i, path);
    }
    process.env.AGENTPULSE_REPO_URL = 'https://github.com/example/agentpulse';
    const landing = await call(store, 'GET', '/', undefined, { authorization: 'Bearer operator' });
    assert.match(landing.text, /MIT licensed/);
    assert.match(landing.text, /self-host it/);
  } finally {
    if (saved === undefined) delete process.env.AGENTPULSE_REPO_URL; else process.env.AGENTPULSE_REPO_URL = saved;
    store.close();
  }
});
