import assert from 'node:assert/strict';
import test from 'node:test';
import { notifyAdmin } from '../src/adminNotifier.ts';
import { AnalyticsStore } from '../src/db.ts';
import { useReportMailer } from '../src/reportMailer.ts';
import type { MailMessage } from '../src/sesMail.ts';
import { call } from './httpHarness.ts';
import { withStripe } from './stripeStub.ts';

const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

async function watching(run: (notices: () => MailMessage[]) => Promise<void>): Promise<void> {
  const sent: MailMessage[] = [];
  const saved = process.env.AGENTPULSE_NOTIFY_EMAIL;
  process.env.AGENTPULSE_NOTIFY_EMAIL = 'ops@example.com';
  useReportMailer({ send: async (m) => { sent.push(m); } });
  try {
    await run(() => sent.filter((m) => m.to === 'ops@example.com'));
  } finally {
    useReportMailer(undefined);
    if (saved === undefined) delete process.env.AGENTPULSE_NOTIFY_EMAIL;
    else process.env.AGENTPULSE_NOTIFY_EMAIL = saved;
  }
}

test('the operator hears about a free trial from the form and from the API', () => watching(async (notices) => {
  const stripe = withStripe(new Map());
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    assert.equal((await call(store, 'POST', '/try', 'siteId=from-form&email=owner%40example.com&reports=1', { ...FORM, 'cf-connecting-ip': '203.0.113.7' })).status, 201);
    assert.equal((await call(store, 'POST', '/api/trial', { siteId: 'from-api' }, { 'cf-connecting-ip': '203.0.113.8' })).status, 201);
    const [form, api] = notices();
    assert.equal(form.subject, 'New free trial: from-form');
    assert.match(form.text, /Email: owner@example.com/);
    assert.match(form.text, /Weekly report: Asked for/);
    assert.equal(api.subject, 'New free trial: from-api');
    assert.match(api.text, /POST \/api\/trial/);
    assert.equal(notices().length, 2);
  } finally {
    store.close();
    stripe.restore();
  }
}));

test('a card purchase is announced once, however many times Stripe reports it', () => watching(async (notices) => {
  const stripe = withStripe(new Map());
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const started = await call(store, 'POST', '/buy', 'kind=signup&siteId=shop&plan=weekly', FORM);
    const id = started.headers.location.split('/').pop()!;
    stripe.pay(id);
    await call(store, 'GET', `/buy/done?session_id=${id}`);
    await call(store, 'GET', `/buy/done?session_id=${id}`);
    assert.equal(notices().length, 1);
    assert.equal(notices()[0].subject, 'New paid site: shop ($2)');
    assert.match(notices()[0].text, /Paid with: Card, through Stripe/);
    assert.match(notices()[0].text, /Email: buyer@example.com/);
  } finally {
    store.close();
    stripe.restore();
  }
}));

test('no notify address, or a failing mailer, never gets in the way', async () => {
  delete process.env.AGENTPULSE_NOTIFY_EMAIL;
  const sent: MailMessage[] = [];
  useReportMailer({ send: async (m) => { sent.push(m); } });
  await notifyAdmin('https://fb.test', { kind: 'trial', via: 'free', siteId: 'quiet' });
  assert.equal(sent.length, 0);

  process.env.AGENTPULSE_NOTIFY_EMAIL = 'ops@example.com';
  useReportMailer({ send: async () => { throw new Error('SES down'); } });
  await notifyAdmin('https://fb.test', { kind: 'credit', via: 'card', usd: 10 });
  useReportMailer(undefined);
  delete process.env.AGENTPULSE_NOTIFY_EMAIL;
});
