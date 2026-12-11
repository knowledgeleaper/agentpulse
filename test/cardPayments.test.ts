import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { AnalyticsStore } from '../src/db.ts';
import type { CheckoutSession } from '../src/stripeClient.ts';
import { verifyWebhook } from '../src/stripeClient.ts';
import { call } from './httpHarness.ts';

const SECRET = 'whsec_test_secret';
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

function withStripe(sessions: Map<string, CheckoutSession>) {
  const calls: Array<{ method: string; path: string; body: URLSearchParams }> = [];
  const original = globalThis.fetch;
  const env = { ...process.env };
  process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  process.env.STRIPE_API_BASE = 'https://stripe.test';
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const path = String(input).replace('https://stripe.test/v1', '');
    const body = new URLSearchParams(String(init?.body ?? ''));
    calls.push({ method: init?.method ?? 'GET', path, body });
    if (path === '/checkout/sessions') {
      const id = `cs_test_${String(sessions.size).padStart(12, '0')}`;
      const metadata = Object.fromEntries([...body].filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]));
      sessions.set(id, {
        id, url: `https://checkout.stripe.test/${id}`, status: 'open', payment_status: 'unpaid',
        amount_total: Number(body.get('line_items[0][price_data][unit_amount]')), currency: 'usd',
        payment_intent: `pi_${id}`, metadata, customer_details: { email: 'buyer@example.com' },
      });
      return Response.json(sessions.get(id));
    }
    const found = sessions.get(path.replace('/checkout/sessions/', ''));
    if (found) return Response.json(found);
    if (path === '/refunds') return Response.json({ id: 're_1' });
    return Response.json({ error: { message: 'not found' } }, { status: 404 });
  }) as typeof fetch;
  return {
    calls,
    pay: (id: string) => Object.assign(sessions.get(id)!, { status: 'complete', payment_status: 'paid' }),
    restore: () => {
      globalThis.fetch = original;
      process.env = env;
    },
  };
}

const signed = (body: string, t = Math.floor(Date.now() / 1000)) =>
  `t=${t},v1=${createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex')}`;

test('webhook signatures must match the secret and be recent', () => {
  const body = '{"a":1}';
  assert.equal(verifyWebhook(SECRET, body, signed(body)), true);
  assert.equal(verifyWebhook(SECRET, '{"a":2}', signed(body)), false);
  assert.equal(verifyWebhook(SECRET, body, signed(body, Math.floor(Date.now() / 1000) - 600)), false);
  assert.equal(verifyWebhook(SECRET, body, undefined), false);
});

test('buying by card: checkout at the plan price, site on payment, token shown once, then a dashboard account', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  const stripe = withStripe(new Map());
  try {
    const home = await call(store, 'GET', '/');
    assert.match(home.text, /<a class="button" href="\/try">/);
    assert.match(home.text, /<a href="\/buy">buy now<\/a>/);
    assert.match(home.text, /<a href="\/buy">Pricing<\/a>/);
    const refused = await call(store, 'POST', '/buy', 'kind=signup&siteId=my%20site&plan=monthly', FORM);
    assert.equal(refused.status, 400);
    assert.equal((await call(store, 'POST', '/buy', 'kind=signup&siteId=shop&plan=weekly', FORM)).status, 400);

    const started = await call(store, 'POST', '/buy', 'kind=signup&siteId=shop&name=Shop&plan=annual', FORM);
    assert.equal(started.status, 303);
    const id = started.headers.location.split('/').pop()!;
    const created = stripe.calls.find((c) => c.path === '/checkout/sessions')!;
    assert.equal(created.body.get('line_items[0][price_data][unit_amount]'), '5000');
    assert.equal(created.body.get('mode'), 'payment');

    // Not paid yet: nothing is created
    assert.equal((await call(store, 'GET', `/buy/done?session_id=${id}`)).status, 202);
    assert.equal(store.getSite('shop'), null);

    stripe.pay(id);
    const event = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id } } });
    assert.equal((await call(store, 'POST', '/api/stripe/webhook', event, { 'stripe-signature': 't=1,v1=00' })).status, 400);
    const full = JSON.stringify({ type: 'checkout.session.completed', data: { object: (await (await fetch(`https://stripe.test/v1/checkout/sessions/${id}`)).json()) } });
    assert.equal((await call(store, 'POST', '/api/stripe/webhook', full, { 'stripe-signature': signed(full) })).status, 200);
    assert.equal((await call(store, 'POST', '/api/stripe/webhook', full, { 'stripe-signature': signed(full) })).status, 200);
    assert.equal(store.getSubscription('shop')?.plan, 'annual');
    assert.equal((store.db.prepare("SELECT COUNT(*) AS n FROM payments WHERE site_id = 'shop'").get() as { n: number }).n, 1);

    const first = await call(store, 'GET', `/buy/done?session_id=${id}`);
    const token = /<pre><code>([A-Za-z0-9_-]{20,})<\/code><\/pre>/.exec(first.text)?.[1];
    assert.ok(token);
    assert.ok(store.getUserByApiToken(token!));
    const second = await call(store, 'GET', `/buy/done?session_id=${id}`);
    assert.doesNotMatch(second.text, new RegExp(token!));

    assert.equal((await call(store, 'POST', '/buy/done', `session_id=${id}&email=buyer%40example.com&password=short`, FORM)).status, 400);
    const claimed = await call(store, 'POST', '/buy/done', `session_id=${id}&email=buyer%40example.com&password=a-long-password`, FORM);
    assert.equal(claimed.status, 303);
    assert.match(claimed.headers['set-cookie'], /=/);
    const user = store.authenticateUser('buyer@example.com', 'a-long-password');
    assert.ok(user);
    assert.ok(store.canAccessSite(user!, 'shop'));
    assert.equal((await call(store, 'POST', '/buy/done', `session_id=${id}&email=other%40example.com&password=another-password`, FORM)).status, 400);
  } finally {
    stripe.restore();
    store.close();
  }
});

test('a card renewal adds time, and a site name taken mid-payment is refunded', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  const stripe = withStripe(new Map());
  try {
    const first = (await call(store, 'POST', '/buy', 'kind=signup&siteId=blog&plan=monthly', FORM)).headers.location.split('/').pop()!;
    const rival = (await call(store, 'POST', '/buy', 'kind=signup&siteId=blog&plan=monthly', FORM)).headers.location.split('/').pop()!;
    stripe.pay(first);
    stripe.pay(rival);
    await call(store, 'GET', `/buy/done?session_id=${first}`);
    const lost = await call(store, 'GET', `/buy/done?session_id=${rival}`);
    assert.match(lost.text, /refunded/);
    assert.ok(stripe.calls.some((c) => c.path === '/refunds' && c.body.get('payment_intent') === `pi_${rival}`));

    const before = Date.parse(store.getSubscription('blog')!.paidUntil);
    assert.equal((await call(store, 'POST', '/buy', 'kind=renewal&siteId=nosuch&plan=monthly', FORM)).status, 400);
    const renewal = (await call(store, 'POST', '/buy', 'kind=renewal&siteId=blog&plan=monthly', FORM)).headers.location.split('/').pop()!;
    stripe.pay(renewal);
    assert.match((await call(store, 'GET', `/buy/done?session_id=${renewal}`)).text, /Renewed/);
    assert.equal(Math.round((Date.parse(store.getSubscription('blog')!.paidUntil) - before) / 86_400_000), 30);
  } finally {
    stripe.restore();
    store.close();
  }
});

test('without Stripe keys there is no card checkout', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  const saved = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  try {
    assert.notEqual((await call(store, 'GET', '/buy')).status, 200);
    assert.doesNotMatch((await call(store, 'GET', '/')).text, /href="\/buy"/);
  } finally {
    if (saved) process.env.STRIPE_SECRET_KEY = saved;
    store.close();
  }
});
