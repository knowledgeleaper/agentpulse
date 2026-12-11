import assert from 'node:assert/strict';
import test from 'node:test';
import { AnalyticsStore } from '../src/db.ts';
import { clearDemoCache } from '../src/demoData.ts';
import { call } from './httpHarness.ts';

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEADERS = { 'user-agent': CHROME, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };

test('the live data counts people, agents and unconfirmed browsers separately', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  clearDemoCache();
  try {
    const page = await call(store, 'GET', '/', undefined, HEADERS);
    const traceId = /name="agentpulse-trace" content="([^"]+)"/.exec(page.text)![1];
    await call(store, 'POST', '/api/ingest', { siteId: 'useagentpulse', traceId, surface: 'web_js', eventName: 'pageview', path: '/', userAgent: CHROME });
    await call(store, 'GET', '/docs', undefined, HEADERS);
    await call(store, 'GET', '/llms.txt', undefined, { 'user-agent': 'GPTBot/1.1' });

    const demo = await call(store, 'GET', '/demo?range=24h', undefined, { authorization: 'Bearer operator' });
    assert.match(demo.text, /<span>People<\/span><strong>1<\/strong>/);
    assert.match(demo.text, /<span>Unconfirmed browsers<\/span><strong>1<\/strong>/);
    assert.match(demo.text, /<span>Agents and bots<\/span><strong>1<\/strong>/);
    assert.match(demo.text, /Unconfirmed browsers<\/span><\/div>/);
  } finally {
    store.close();
  }
});
