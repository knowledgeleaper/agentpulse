import assert from 'node:assert/strict';
import test from 'node:test';
import { AnalyticsStore } from '../src/db.ts';
import { SITE_ID_PATTERN } from '../src/siteIds.ts';
import { suggestSiteId } from '../src/siteIdSuggestions.ts';
import { call } from './httpHarness.ts';

function selling<T>(run: () => Promise<T>): Promise<T> {
  const saved = process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  return run().finally(() => {
    if (saved === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = saved;
  });
}

test('a suggested site ID is three different nouns and skips names already taken', () => {
  const first = suggestSiteId(() => false);
  assert.match(first, SITE_ID_PATTERN);
  assert.equal(new Set(first.split('-')).size, 3);
  const seen: string[] = [];
  const next = suggestSiteId((id) => { seen.push(id); return seen.length < 3; });
  assert.equal(next, seen[2]);
});

test('site IDs are stored lowercase, so a capitalised copy of a taken name is refused', () => selling(async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const page = await call(store, 'GET', '/try');
    assert.match(page.text, /id="site-id"[^>]*value="[a-z]+-[a-z]+-[a-z]+"/);
    assert.match(page.text, /Suggest another/);

    const created = await call(store, 'POST', '/api/trial', { siteId: 'My-Site' }, { 'cf-connecting-ip': '203.0.113.20' });
    assert.equal(created.status, 201);
    assert.ok(store.getSite('my-site'));

    const copy = await call(store, 'POST', '/api/trial', { siteId: 'MY-SITE' }, { 'cf-connecting-ip': '203.0.113.21' });
    assert.equal(copy.status, 400);
    assert.match(copy.text, /How about/);

    const unnamed = await call(store, 'POST', '/api/trial', {}, { 'cf-connecting-ip': '203.0.113.22' });
    assert.equal(unnamed.status, 201);
    assert.match((JSON.parse(unnamed.text) as { site: { siteId: string } }).site.siteId, /^[a-z]+-[a-z]+-[a-z]+$/);
  } finally {
    store.close();
  }
}));
