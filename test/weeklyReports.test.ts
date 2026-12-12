import assert from 'node:assert/strict';
import test from 'node:test';
import { AnalyticsStore } from '../src/db.ts';
import { useReportMailer } from '../src/reportMailer.ts';
import { reportWeekStart, sendDueReports } from '../src/reportSender.ts';
import { reportSubscriptionsFor } from '../src/reportSubscriptions.ts';
import { type MailMessage, SesMailer } from '../src/sesMail.ts';
import { call } from './httpHarness.ts';

const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

function withMail<T>(run: (sent: MailMessage[]) => Promise<T>): Promise<T> {
  const sent: MailMessage[] = [];
  const saved = process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  useReportMailer({ send: async (m) => { sent.push(m); } });
  return run(sent).finally(() => {
    useReportMailer(undefined);
    if (saved === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = saved;
  });
}

const linkIn = (text: string, path: string) => new URL(text.match(new RegExp(`https?://\\S+${path}\\?t=[\\w-]+`))![0]);

test('reports go out from 08:00 UTC each Monday', () => {
  assert.equal(reportWeekStart(new Date('2026-12-14T08:30:00Z')).toISOString(), '2026-12-14T08:00:00.000Z');
  assert.equal(reportWeekStart(new Date('2026-12-14T07:59:00Z')).toISOString(), '2026-12-07T08:00:00.000Z');
  assert.equal(reportWeekStart(new Date('2026-12-11T12:00:00Z')).toISOString(), '2026-12-07T08:00:00.000Z');
});

test('a trial can ask for the weekly report: confirm by email, get it on Monday, unsubscribe in one click', () => withMail(async (sent) => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    assert.match((await call(store, 'GET', '/try')).text, /name="reports"/);
    const started = await call(store, 'POST', '/try', 'siteId=weekly-shop&email=me%40example.com&reports=1', { ...FORM, 'cf-connecting-ip': '203.0.113.40' });
    assert.equal(started.status, 201);
    assert.match(started.text, /Check me@example.com/);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'me@example.com');

    const confirm = linkIn(sent[0].text, '/reports/confirm');
    assert.equal((await call(store, 'GET', `${confirm.pathname}${confirm.search}`)).status, 200);

    store.ingest({ siteId: 'weekly-shop', surface: 'http_edge', eventName: 'pageview', path: '/', userAgent: 'ChatGPT-User/1.0' });
    const monday = new Date(Date.now() + 8 * 86_400_000);
    assert.deepEqual(await sendDueReports({ store, mailer: { send: async (m) => { sent.push(m); } }, publicUrl: 'https://ap.test' }, monday), { sent: 1, failed: 0 });
    const report = sent[1];
    assert.match(report.subject, /weekly-shop/);
    assert.match(report.html, /Across the agentic web this week/);
    assert.match(report.headers?.['List-Unsubscribe'] ?? '', /\/reports\/unsubscribe\?t=/);
    assert.deepEqual(await sendDueReports({ store, mailer: { send: async () => {} }, publicUrl: 'https://ap.test' }, monday), { sent: 0, failed: 0 });

    const unsubscribe = linkIn(report.text, '/reports/unsubscribe');
    const path = `${unsubscribe.pathname}${unsubscribe.search}`;
    assert.equal((await call(store, 'GET', path)).status, 200);
    assert.equal(reportSubscriptionsFor(store.db).dueSince(new Date(Date.now() + 99 * 86_400_000).toISOString()).length, 1);
    assert.equal((await call(store, 'POST', path, 'List-Unsubscribe=One-Click', FORM)).status, 200);
    assert.equal(reportSubscriptionsFor(store.db).dueSince(new Date(Date.now() + 99 * 86_400_000).toISOString()).length, 0);
  } finally {
    store.close();
  }
}));

test('asking for the report by API needs a token for that site', () => withMail(async (sent) => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const trial = await call(store, 'POST', '/api/trial', { siteId: 'api-site' }, { 'cf-connecting-ip': '203.0.113.41' });
    const { token } = JSON.parse(trial.text) as { token: string };
    assert.equal((await call(store, 'POST', '/api/sites/api-site/reports', { email: 'a@example.com' })).status, 401);
    const asked = await call(store, 'POST', '/api/sites/api-site/reports', { email: 'a@example.com' }, { authorization: `Bearer ${token}` });
    assert.equal(asked.status, 202);
    assert.equal(sent.length, 1);
    const again = await call(store, 'POST', '/api/sites/api-site/reports', { email: 'a@example.com' }, { authorization: `Bearer ${token}` });
    assert.equal(again.status, 202);
    assert.equal(sent.length, 1);
  } finally {
    store.close();
  }
}));

test('the buy page offers a week by card, the report, and says plans do not renew', () => withMail(async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const page = (await call(store, 'GET', '/buy')).text;
    assert.match(page, /value="weekly"[^>]*> \$2 for a week/);
    assert.match(page, /name="reports"/);
    assert.match(page, /<strong>Plans do not renew automatically\.<\/strong>/);
    assert.match((await call(store, 'GET', '/')).text, /<strong>No plan renews automatically\.<\/strong>/);
  } finally {
    store.close();
  }
}));

test('SES mail is a signed POST to the region endpoint', async () => {
  let seen: { url: string; init: RequestInit } | undefined;
  const fake = (async (url: string, init: RequestInit) => {
    seen = { url, init };
    return new Response('{"MessageId":"x"}', { status: 200 });
  }) as unknown as typeof fetch;
  const mailer = new SesMailer({ region: 'eu-west-1', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret', from: 'AgentPulse <r@example.com>' }, fake);
  await mailer.send({ to: 'me@example.com', subject: 'Hi', html: '<p>Hi</p>', text: 'Hi', headers: { 'List-Unsubscribe': '<https://x>' } });
  assert.equal(seen?.url, 'https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails');
  const headers = seen?.init.headers as Record<string, string>;
  assert.match(headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/eu-west-1\/ses\/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$/);
  const body = JSON.parse(String(seen?.init.body));
  assert.deepEqual(body.Destination.ToAddresses, ['me@example.com']);
  assert.deepEqual(body.Content.Simple.Headers, [{ Name: 'List-Unsubscribe', Value: '<https://x>' }]);
});
