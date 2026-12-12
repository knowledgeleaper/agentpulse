import assert from 'node:assert/strict';
import test from 'node:test';
import { AnalyticsStore } from '../src/db.ts';
import { call } from './httpHarness.ts';

test('the old domain sends pages to fetchedby.com but keeps answering tags, agents and API clients', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  const old = { host: 'useagentpulse.com' };
  try {
    const page = await call(store, 'GET', '/pricing?ref=hn', undefined, old);
    assert.equal(page.status, 301);
    assert.equal(page.headers.location, 'https://fetchedby.com/pricing?ref=hn');
    assert.equal((await call(store, 'GET', '/', undefined, { host: 'www.fetchedby.com' })).headers.location, 'https://fetchedby.com/');

    assert.equal((await call(store, 'GET', '/tracker.js', undefined, old)).status, 200);
    assert.equal((await call(store, 'GET', '/openapi.json', undefined, old)).status, 200);
    const ingest = await call(store, 'POST', '/api/ingest', { siteId: 'old-tag', surface: 'web_js', eventName: 'pageview', path: '/' }, old);
    assert.equal(ingest.status, 202);

    assert.equal((await call(store, 'GET', '/', undefined, { host: 'fetchedby.com' })).status, 200);
    assert.equal((await call(store, 'GET', '/docs/why-agentpulse', undefined, { host: 'fetchedby.com' })).headers.location, '/docs/why-fetchedby');
    assert.equal((await call(store, 'GET', '/docs/why-fetchedby')).status, 200);
  } finally {
    store.close();
  }
});
