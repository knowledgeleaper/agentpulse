import assert from 'node:assert/strict';
import test from 'node:test';
import { AnalyticsStore } from '../src/db.ts';
import { sendExpiryReminders } from '../src/expiryReminders.ts';
import { useReportMailer } from '../src/reportMailer.ts';
import type { MailMessage } from '../src/sesMail.ts';
import { call } from './httpHarness.ts';
import { withStripe } from './stripeStub.ts';

const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

async function withMail(run: (sent: MailMessage[], stripe: ReturnType<typeof withStripe>, store: AnalyticsStore) => Promise<void>): Promise<void> {
  const sent: MailMessage[] = [];
  const stripe = withStripe(new Map());
  delete process.env.AGENTPULSE_NOTIFY_EMAIL;
  useReportMailer({ send: async (m) => { sent.push(m); } });
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    await run(sent, stripe, store);
  } finally {
    store.close();
    useReportMailer(undefined);
    stripe.restore();
  }
}

const linkIn = (m: MailMessage, path: string) => new URL(m.text.match(new RegExp(`https?://\\S+${path}\\?t=[\\w-]+`))![0]);
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

test('a card buyer gets a new token through the email they paid with, once per link', () => withMail(async (sent, stripe, store) => {
  const started = await call(store, 'POST', '/buy', 'kind=signup&siteId=shop&plan=weekly', FORM);
  const id = started.headers.location.split('/').pop()!;
  stripe.pay(id);
  await call(store, 'GET', `/buy/done?session_id=${id}`);

  const unknown = await call(store, 'POST', '/api/account/recover', { email: 'stranger@example.com' });
  const known = await call(store, 'POST', '/api/account/recover', { email: 'buyer@example.com' });
  assert.equal(unknown.status, 202);
  assert.equal(known.text, unknown.text, 'the answer must not reveal which emails have accounts');
  const mails = sent.filter((m) => m.subject === 'Your FetchedBy recovery link');
  assert.equal(mails.length, 1);
  assert.match(mails[0].text, /sites: shop/);

  const link = linkIn(mails[0], '/account/recover/new');
  assert.equal((await call(store, 'GET', link.pathname + link.search)).status, 200);
  const issued = await call(store, 'POST', link.pathname + link.search);
  assert.equal(issued.status, 200);
  const token = issued.text.match(/ap_agent_[\w-]+/)![0];
  const me = await call(store, 'GET', '/api/account/email', undefined, bearer(token));
  assert.deepEqual(JSON.parse(me.text), { email: 'buyer@example.com', confirmed: true });
  assert.equal((await call(store, 'POST', link.pathname + link.search)).status, 404);

  await call(store, 'POST', '/api/account/recover', { email: 'buyer@example.com' });
  assert.equal(sent.filter((m) => m.subject === 'Your FetchedBy recovery link').length, 1, 'one recovery mail per quarter hour');
}));

test('an agent sets a recovery email, which only works once confirmed', () => withMail(async (sent, _stripe, store) => {
  const trial = await call(store, 'POST', '/api/trial', { siteId: 'bot-site' }, { 'cf-connecting-ip': '203.0.113.20' });
  const token = (JSON.parse(trial.text) as { token: string }).token;
  assert.equal((await call(store, 'PUT', '/api/account/email', { email: 'owner@example.com' })).status, 401);
  assert.equal((await call(store, 'PUT', '/api/account/email', { email: 'nope' }, bearer(token))).status, 400);
  assert.equal((await call(store, 'PUT', '/api/account/email', { email: 'owner@example.com' }, bearer(token))).status, 202);

  await call(store, 'POST', '/api/account/recover', { email: 'owner@example.com' });
  assert.equal(sent.filter((m) => m.subject === 'Your FetchedBy recovery link').length, 0);

  const confirm = linkIn(sent.find((m) => m.subject === 'Confirm your FetchedBy recovery email')!, '/account/confirm-email');
  assert.equal((await call(store, 'GET', confirm.pathname + confirm.search)).status, 200);
  await call(store, 'POST', '/api/account/recover', { email: 'owner@example.com' });
  assert.equal(sent.filter((m) => m.subject === 'Your FetchedBy recovery link').length, 1);
}));

test('on the trial form, confirming the weekly report also confirms the recovery email', () => withMail(async (sent, _stripe, store) => {
  const made = await call(store, 'POST', '/try', 'siteId=form-site&email=owner%40example.com&reports=1', { ...FORM, 'cf-connecting-ip': '203.0.113.21' });
  assert.equal(made.status, 201);
  assert.equal(sent.filter((m) => m.subject === 'Confirm your FetchedBy recovery email').length, 0, 'one confirmation email, not two');
  const report = linkIn(sent.find((m) => /weekly/i.test(m.subject))!, '/reports/confirm');
  await call(store, 'GET', report.pathname + report.search);
  await call(store, 'POST', '/account/recover', 'email=owner%40example.com', FORM);
  assert.equal(sent.filter((m) => m.subject === 'Your FetchedBy recovery link').length, 1);
}));

test('a reminder goes out once, three days before a plan ends, and again after a renewal', () => withMail(async (sent, _stripe, store) => {
  const made = await call(store, 'POST', '/try', 'siteId=ending&email=owner%40example.com&reports=1', { ...FORM, 'cf-connecting-ip': '203.0.113.22' });
  assert.equal(made.status, 201);
  const report = linkIn(sent.find((m) => /weekly/i.test(m.subject))!, '/reports/confirm');
  await call(store, 'GET', report.pathname + report.search);
  const ends = Date.parse(store.getSubscription('ending')!.paidUntil);
  const ctx = { store, mailer: { send: async (m: MailMessage) => { sent.push(m); } }, publicUrl: 'https://fb.test' };

  assert.deepEqual(await sendExpiryReminders(ctx, new Date(ends - 4 * 86_400_000)), { sent: 0, failed: 0 });
  assert.deepEqual(await sendExpiryReminders(ctx, new Date(ends - 2 * 86_400_000)), { sent: 1, failed: 0 });
  assert.deepEqual(await sendExpiryReminders(ctx, new Date(ends - 1 * 86_400_000)), { sent: 0, failed: 0 });
  const reminder = sent.find((m) => /free trial ends/.test(m.subject))!;
  assert.equal(reminder.to, 'owner@example.com');
  assert.match(reminder.text, /\/buy\/renew\?site=ending/);

  const renewed = new Date(ends + 30 * 86_400_000).toISOString();
  store.setPaidUntil('ending', 'monthly', renewed);
  assert.deepEqual(await sendExpiryReminders(ctx, new Date(Date.parse(renewed) - 2 * 86_400_000)), { sent: 1, failed: 0 });
}));
