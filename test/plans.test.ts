import assert from 'node:assert/strict';
import test from 'node:test';
import { AnalyticsStore } from '../src/db.ts';
import { IngestRateLimit } from '../src/ingestRateLimit.ts';
import { extendedUntil } from '../src/plans.ts';
import { call, facilitatorEnv, paymentHeader, stubFacilitator, withEnv } from './httpHarness.ts';

const DAY = 86_400_000;

async function buySite(store: AnalyticsStore, siteId: string, plan?: string) {
  const r = await call(store, 'POST', '/api/sites', { siteId, plan }, { 'PAYMENT-SIGNATURE': paymentHeader(`buy-${siteId}`) });
  assert.equal(r.status, 201);
  return r.json as { token: string; plan: { id: string; paidUntil: string } };
}

test('weekly quotes $1.33, annual $50 for 365 days; monthly is the default at $5 for 30 days', async () => {
  const restoreEnv = withEnv(facilitatorEnv);
  const fac = stubFacilitator('ok');
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const quote = await call(store, 'POST', '/api/sites', { siteId: 'yearly', plan: 'annual' });
    assert.equal(quote.json.accepts[0].amount, '50000000');
    assert.equal((await call(store, 'POST', '/api/sites', { siteId: 'bad', plan: 'daily' })).status, 400);
    assert.equal((await call(store, 'POST', '/api/sites', { siteId: 'trial', plan: 'weekly' })).json.accepts[0].amount, '1330000');

    const annual = await buySite(store, 'yearly', 'annual');
    assert.ok(Math.abs(Date.parse(annual.plan.paidUntil) - (Date.now() + 365 * DAY)) < 60_000);
    const monthly = await buySite(store, 'monthly-site');
    assert.equal(monthly.plan.id, 'monthly');
    assert.ok(Math.abs(Date.parse(monthly.plan.paidUntil) - (Date.now() + 30 * DAY)) < 60_000);
  } finally {
    fac.restore();
    store.close();
    restoreEnv();
  }
});

test('a lapsed site keeps collecting events, answers reads with 402, and paying that 402 renews it', async () => {
  const restoreEnv = withEnv(facilitatorEnv);
  const fac = stubFacilitator('ok');
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const { token } = await buySite(store, 'lapsing');
    const auth = { authorization: `Bearer ${token}` };
    store.setPaidUntil('lapsing', 'monthly', new Date(Date.now() - DAY).toISOString());

    const ingest = await call(store, 'POST', '/api/ingest', { siteId: 'lapsing', surface: 'api', eventName: 'ping' });
    assert.equal(ingest.status, 202);

    const blocked = await call(store, 'GET', '/api/overview?siteId=lapsing', undefined, auth);
    assert.equal(blocked.status, 402);
    assert.match(blocked.json.error, /still being collected/);
    assert.equal(blocked.json.accepts[0].amount, '5000000');
    assert.equal((await call(store, 'GET', '/api/events?siteId=lapsing&plan=annual', undefined, auth)).json.accepts[0].amount, '50000000');

    const renewed = await call(store, 'GET', '/api/events?siteId=lapsing', undefined, { ...auth, 'PAYMENT-SIGNATURE': paymentHeader('renew-1') });
    assert.equal(renewed.status, 200);
    assert.equal(renewed.json.events.length, 1);
    assert.ok(renewed.headers['payment-response']);
    assert.ok(Date.parse(store.getSubscription('lapsing')!.paidUntil) > Date.now() + 29 * DAY);
    assert.equal((await call(store, 'GET', '/api/overview?siteId=lapsing', undefined, auth)).status, 200);
  } finally {
    fac.restore();
    store.close();
    restoreEnv();
  }
});

test('renewing early stacks on the time left, and a failed settle restores the old date', async () => {
  const restoreEnv = withEnv(facilitatorEnv);
  const ok = stubFacilitator('ok');
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const { plan } = await buySite(store, 'stacker');
    const r = await call(store, 'POST', '/api/sites/stacker/renew?plan=annual', undefined, { 'PAYMENT-SIGNATURE': paymentHeader('early') });
    assert.equal(r.status, 200);
    assert.equal(r.json.paidUntil, extendedUntil(plan.paidUntil, 365));
    ok.restore();

    const fail = stubFacilitator('fail');
    try {
      const before = store.getSubscription('stacker')!.paidUntil;
      const failed = await call(store, 'POST', '/api/sites/stacker/renew', undefined, { 'PAYMENT-SIGNATURE': paymentHeader('broke') });
      assert.equal(failed.status, 402);
      assert.equal(store.getSubscription('stacker')!.paidUntil, before);
    } finally {
      fail.restore();
    }
    assert.equal((await call(store, 'POST', '/api/sites/default/renew', undefined, { 'PAYMENT-SIGNATURE': paymentHeader('no-plan') })).status, 404);
  } finally {
    store.close();
    restoreEnv();
  }
});

test('the fair-use limiter admits bursts, refills over time, and says how long to wait', () => {
  const limit = new IngestRateLimit(10, 20);
  assert.equal(limit.take('s', 20, 0), 0);
  assert.equal(limit.take('s', 5, 0), 1);
  assert.equal(limit.take('s', 5, 500), 0);
  assert.equal(limit.take('other', 20, 500), 0);
});

test('agents can discover the API: llms.txt, openapi.json, /.well-known/x402, agents.json, robots.txt', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const llms = await call(store, 'GET', '/llms.txt');
    assert.equal(llms.status, 200);
    assert.match(llms.text, /\$5 USDC per 30 days/);
    assert.match(llms.text, /100,000 events a month/);
    const spec = (await call(store, 'GET', '/openapi.json')).json;
    assert.equal(spec.paths['/api/sites'].post['x-payment-info'].price.amount, '5.000000');
    assert.deepEqual(spec.paths['/api/ingest'].post.security, []);
    const wellKnown = (await call(store, 'GET', '/.well-known/x402')).json;
    assert.deepEqual(wellKnown.resources, ['https://useagentpulse.com/api/sites']);
    assert.equal((await call(store, 'GET', '/agents.json')).json.agentsJson, '0.1.0');
    assert.match((await call(store, 'GET', '/robots.txt')).text, /llms\.txt/);
  } finally {
    store.close();
  }
});

test('cross-site trackers can send: ingest echoes the origin with credentials and accepts text/plain JSON', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const preflight = await call(store, 'OPTIONS', '/api/ingest', undefined, { origin: 'https://customer.example' });
    assert.equal(preflight.headers['access-control-allow-origin'], 'https://customer.example');
    assert.equal(preflight.headers['access-control-allow-credentials'], 'true');
    const sent = await call(store, 'POST', '/api/ingest', { siteId: 'beacon', surface: 'web_js', eventName: 'pageview' },
      { origin: 'https://customer.example', 'content-type': 'text/plain' });
    assert.equal(sent.status, 202);
    assert.equal(sent.headers['access-control-allow-origin'], 'https://customer.example');
  } finally {
    store.close();
  }
});

test('serves /favicon.ico, and openapi.json carries info.contact.email when one is configured', async () => {
  const restoreEnv = withEnv({ AGENTPULSE_CONTACT_EMAIL: 'support@example.com' });
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const icon = await call(store, 'GET', '/favicon.ico');
    assert.equal(icon.status, 200);
    assert.equal(icon.headers['content-type'], 'image/x-icon');
    const spec = (await call(store, 'GET', '/openapi.json')).json;
    assert.equal(spec.info.contact.email, 'support@example.com');
    restoreEnv();
    const withoutEmail = (await call(store, 'GET', '/openapi.json')).json;
    assert.equal(withoutEmail.info.contact.email, undefined);
  } finally {
    store.close();
    restoreEnv();
  }
});

test('x402scan probes: renew answers 402 for placeholder siteIds on GET and POST, and read endpoints are not declared as paid', async () => {
  const restoreEnv = withEnv(facilitatorEnv);
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    for (const method of ['GET', 'POST']) {
      const probe = await call(store, method, '/api/sites/%7BsiteId%7D/renew');
      assert.equal(probe.status, 402, method);
      assert.ok(probe.headers['payment-required']);
      assert.equal(probe.json.extensions.bazaar.routeTemplate, '/api/sites/:siteId/renew');
    }
    const spec = (await call(store, 'GET', '/openapi.json')).json;
    for (const [path, op] of [['/api/overview', 'get'], ['/api/metric/{name}', 'get'], ['/api/events', 'get'], ['/api/sessions', 'get']]) {
      assert.equal(spec.paths[path][op].responses['402'], undefined, path);
      assert.equal(spec.paths[path][op]['x-payment-info'], undefined, path);
      assert.deepEqual(spec.paths[path][op].security, [], path);
      assert.match(spec.paths[path][op].description, /Bearer/, path);
    }
    assert.ok(spec.paths['/api/sites/{siteId}/renew'].post['x-payment-info']);
    assert.ok(spec.paths['/api/sites/{siteId}/renew'].post.responses['402']);
  } finally {
    store.close();
    restoreEnv();
  }
});
