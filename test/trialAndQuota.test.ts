import assert from 'node:assert/strict';
import test from 'node:test';
import { AnalyticsStore } from '../src/db.ts';
import { eventQuotaFor } from '../src/eventQuota.ts';
import { TrialLimit } from '../src/trialLimit.ts';
import { call } from './httpHarness.ts';

const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

function selling<T>(run: () => Promise<T>): Promise<T> {
  const saved = process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  return run().finally(() => {
    if (saved === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = saved;
  });
}

test('a free trial gives a site and token for 14 days with no payment, once per network a day', () => selling(async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    assert.equal((await call(store, 'GET', '/try')).status, 200);

    const agent = await call(store, 'POST', '/api/trial', { siteId: 'trial-one' }, { 'cf-connecting-ip': '203.0.113.5' });
    assert.equal(agent.status, 201);
    const granted = JSON.parse(agent.text) as { token: string; plan: { id: string; paidUntil: string } };
    assert.equal(granted.plan.id, 'trial');
    const days = (Date.parse(granted.plan.paidUntil) - Date.now()) / 86_400_000;
    assert.ok(days > 13.9 && days <= 14);
    assert.equal(store.getSubscription('trial-one')?.plan, 'trial');

    const again = await call(store, 'POST', '/api/trial', { siteId: 'trial-two' }, { 'cf-connecting-ip': '203.0.113.5' });
    assert.equal(again.status, 429);
    assert.equal(store.getSite('trial-two'), null);

    const taken = await call(store, 'POST', '/api/trial', { siteId: 'trial-one' }, { 'cf-connecting-ip': '198.51.100.7' });
    assert.equal(taken.status, 400);

    const person = await call(store, 'POST', '/try', 'siteId=trial-form&email=me%40example.com&password=long-enough-pw', { ...FORM, 'cf-connecting-ip': '198.51.100.8' });
    assert.equal(person.status, 201);
    assert.match(person.text, /Your trial has started/);
    assert.match(person.headers['set-cookie'] ?? '', /=/);
    assert.ok(store.emailInUse('me@example.com'));
  } finally {
    store.close();
  }
}));

test('a self-hosted server that sells nothing offers no trials', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  const saved = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  try {
    assert.notEqual((await call(store, 'POST', '/api/trial', { siteId: 'nope' })).status, 201);
    assert.equal(store.getSite('nope'), null);
  } finally {
    if (saved !== undefined) process.env.STRIPE_SECRET_KEY = saved;
    store.close();
  }
});

test('the daily trial limit counts every network together', () => {
  const limit = new TrialLimit(2);
  limit.record('a');
  limit.record('b');
  assert.match(limit.refusal('c') ?? '', /Too many trials/);
  assert.equal(limit.refusal('c', Date.now() + 86_400_001), null);
});

test('hosted sites stop taking events at their monthly limit; the operator\'s own sites never do', () => selling(async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    await call(store, 'POST', '/api/trial', { siteId: 'capped' }, { 'cf-connecting-ip': '192.0.2.1' });
    eventQuotaFor(store.db).setLimit('capped', 3);
    const send = (siteId: string, n: number) =>
      call(store, 'POST', '/api/ingest', Array.from({ length: n }, (_, i) => ({ siteId, surface: 'http_edge', eventName: 'pageview', path: `/${i}` })));

    assert.equal((await send('capped', 3)).status, 202);
    const over = await send('capped', 1);
    assert.equal(over.status, 429);
    assert.match(over.text, /3 events for this month/);
    assert.ok(Number(over.headers['retry-after']) > 0);

    assert.equal((await send('default', 5)).status, 202);
  } finally {
    store.close();
  }
}));
