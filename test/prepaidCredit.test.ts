import assert from 'node:assert/strict';
import test from 'node:test';
import { AnalyticsStore } from '../src/db.ts';
import type { CheckoutSession } from '../src/stripeClient.ts';
import { call, facilitatorEnv } from './httpHarness.ts';
import { withStripe } from './stripeStub.ts';

const FORM = { 'content-type': 'application/x-www-form-urlencoded' };
const sessionIn = (location: string) => location.split('/').pop()!;

test('prepaid credit: buy by card, the agent spends it on sites and renewals, within a daily cap', async () => {
  const sessions = new Map<string, CheckoutSession>();
  const stripe = withStripe(sessions);
  Object.assign(process.env, facilitatorEnv);
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const page = await call(store, 'GET', '/credit');
    assert.equal(page.status, 200);
    assert.match(page.text, /<strong>Nothing renews or tops up automatically\.<\/strong>/);
    assert.equal((await call(store, 'POST', '/credit', 'usd=7', FORM)).status, 400);

    const started = await call(store, 'POST', '/credit', 'usd=10', FORM);
    assert.equal(started.status, 303);
    const first = sessionIn(started.headers.location);
    assert.equal(sessions.get(first)?.amount_total, 1000);
    assert.equal((await call(store, 'GET', `/credit/done?session_id=${first}`)).status, 202);
    stripe.pay(first);
    const done = await call(store, 'GET', `/credit/done?session_id=${first}`);
    assert.match(done.text, /\$10\.00/);
    const token = done.text.match(/<pre><code>(ap_[^<]+)<\/code><\/pre>/)![1];
    assert.doesNotMatch((await call(store, 'GET', `/credit/done?session_id=${first}`)).text, /ap_/);
    const bearer = { authorization: `Bearer ${token}` };

    const site = await call(store, 'POST', '/api/sites', { siteId: 'credit-site', plan: 'monthly' }, bearer);
    assert.equal(site.status, 201);
    assert.equal(site.json.credit.balanceUsd, 5);
    assert.equal(store.getSubscription('credit-site')?.plan, 'monthly');

    const renewed = await call(store, 'POST', '/api/sites/credit-site/renew?plan=weekly', undefined, bearer);
    assert.equal(renewed.status, 200);
    assert.equal(renewed.json.credit.balanceUsd, 3);

    const tooDear = await call(store, 'POST', '/api/sites', { siteId: 'big-site', plan: 'annual' }, bearer);
    assert.equal(tooDear.status, 402);
    assert.equal(tooDear.json.credit.reason, 'insufficient');
    assert.equal(store.getSite('big-site'), null);

    assert.equal((await call(store, 'PUT', '/api/credit/limit', { dailyCapUsd: 8 }, bearer)).status, 200);
    const capped = await call(store, 'POST', '/api/sites', { siteId: 'third-site', plan: 'weekly' }, bearer);
    assert.equal(capped.status, 402);
    assert.equal(capped.json.credit.reason, 'daily_cap');

    const topUp = await call(store, 'POST', '/api/credit/topup', { usd: 25 }, bearer);
    assert.equal(topUp.status, 201);
    const second = sessionIn(topUp.json.url);
    stripe.pay(second);
    const added = await call(store, 'GET', `/credit/done?session_id=${second}`);
    assert.match(added.text, /\$28\.00/);
    assert.doesNotMatch(added.text, /ap_/);

    const balance = await call(store, 'GET', '/api/credit', undefined, bearer);
    assert.equal(balance.json.balanceUsd, 28);
    assert.equal(balance.json.dailyCapUsd, 8);
    assert.deepEqual(balance.json.recent.map((e: { kind: string }) => e.kind), ['topup', 'renewal', 'site', 'topup']);

    const mcp = await call(store, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_credit', arguments: {} } }, bearer);
    assert.match(mcp.text, /balanceUsd/);
  } finally {
    store.close();
    stripe.restore();
  }
});

test("credit only renews the account's own sites; anyone else is offered the x402 renewal", async () => {
  const sessions = new Map<string, CheckoutSession>();
  const stripe = withStripe(sessions);
  Object.assign(process.env, facilitatorEnv);
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const trial = await call(store, 'POST', '/api/trial', { siteId: 'someone-else' }, { 'cf-connecting-ip': '203.0.113.60' });
    assert.equal(trial.status, 201);
    const started = await call(store, 'POST', '/credit', 'usd=10', FORM);
    const id = sessionIn(started.headers.location);
    stripe.pay(id);
    const token = (await call(store, 'GET', `/credit/done?session_id=${id}`)).text.match(/<pre><code>(ap_[^<]+)<\/code><\/pre>/)![1];
    const renew = await call(store, 'POST', '/api/sites/someone-else/renew?plan=weekly', undefined, { authorization: `Bearer ${token}` });
    assert.equal(renew.status, 402);
    assert.equal(renew.json.credit, undefined);
  } finally {
    store.close();
    stripe.restore();
  }
});
