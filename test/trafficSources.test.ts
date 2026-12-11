import assert from 'node:assert/strict';
import test from 'node:test';
import { AnalyticsStore } from '../src/db.ts';
import { clearDemoCache } from '../src/demoData.ts';
import { querySemanticMetric } from '../src/metrics.ts';
import { sourceLabel, sourceTag } from '../src/trafficSources.ts';
import { call } from './httpHarness.ts';

const chrome = 'Mozilla/5.0 Chrome/130.0';

test('sources are named from the referrer or a ref / utm_source tag', () => {
  assert.equal(sourceTag('/?ref=HN'), 'hn');
  assert.equal(sourceTag('/docs?utm_source=newsletter&utm_medium=email'), 'newsletter');
  assert.equal(sourceTag('/docs'), undefined);
  assert.equal(sourceLabel('hn', undefined, true), 'Hacker News');
  assert.equal(sourceLabel(null, 'news.ycombinator.com', true), 'Hacker News');
  assert.equal(sourceLabel(null, 'old.reddit.com', true), 'Reddit');
  assert.equal(sourceLabel(null, undefined, true), 'Direct or unknown');
  assert.equal(sourceLabel(null, 'cheap-pills.example', true), 'Other sites');
  assert.equal(sourceLabel(null, 'cheap-pills.example', false), 'cheap-pills.example');
});

test('a visit from Hacker News is counted once, keeps its session, and shows on the demo', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const page = await call(store, 'GET', '/?ref=hn', undefined, { 'user-agent': chrome, referer: 'https://news.ycombinator.com/', host: 'useagentpulse.com' });
    const traceId = /name="agentpulse-trace" content="([^"]+)"/.exec(page.text)![1];
    await call(store, 'POST', '/api/ingest', {
      siteId: 'useagentpulse', traceId, sessionId: 'sess-1', surface: 'web_js', eventName: 'pageview',
      path: '/?ref=hn', referrer: 'https://news.ycombinator.com/', behavior: { pointerEntropy: 0.6 },
    });
    // Clicking through to the docs is navigation, not a new arrival
    await call(store, 'GET', '/docs', undefined, { 'user-agent': chrome, referer: 'https://useagentpulse.com/?ref=hn', host: 'useagentpulse.com' });
    await call(store, 'GET', '/llms.txt', undefined, { 'user-agent': 'ChatGPT-User/1.0', referer: 'https://spam.example/' });

    const rows = store.db.prepare("SELECT path, session_id AS sessionId, referrer FROM events WHERE site_id = 'useagentpulse' ORDER BY id").all() as Array<{ path: string; sessionId: string | null; referrer: string | null }>;
    assert.equal(rows.length, 3);
    assert.deepEqual({ ...rows[0] }, { path: '/', sessionId: 'sess-1', referrer: 'https://news.ycombinator.com/' });
    assert.equal(rows[1].referrer, null);

    const sources = querySemanticMetric(store, 'traffic_sources', 'useagentpulse', 24).data as Array<{ source: string; people: number; agents: number }>;
    assert.deepEqual(sources.find((s) => s.source === 'Hacker News'), { source: 'Hacker News', people: 1, agents: 0, unconfirmed: 0 });
    assert.ok(sources.find((s) => s.source === 'spam.example'));

    clearDemoCache();
    const demo = await call(store, 'GET', '/demo?range=24h', undefined, { authorization: 'Bearer operator' });
    assert.match(demo.text, /<td>Hacker News<\/td>/);
    assert.match(demo.text, /<td>Other sites<\/td>/);
    assert.doesNotMatch(demo.text, /spam\.example/);
  } finally {
    store.close();
  }
});
