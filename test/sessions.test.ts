import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { AnalyticsStore } from '../src/db.ts';
import { querySemanticMetric } from '../src/metrics.ts';
import { listSessionJourneys } from '../src/sessionJourneys.ts';
import { call, withEnv } from './httpHarness.ts';

const TRACKER = readFileSync(new URL('../src/tracker.js', import.meta.url), 'utf8');

function at(minutesAgo: number) {
  return new Date(Date.now() - minutesAgo * 60_000).toISOString();
}

function seed(store: AnalyticsStore) {
  const human = { siteId: 's', surface: 'web_js' as const, userAgent: 'Mozilla/5.0 Chrome/130.0', behavior: { pointerEntropy: 0.7 } };
  store.ingest({ ...human, sessionId: 'a', eventName: 'pageview', path: '/', timestamp: at(10) });
  store.ingest({ ...human, sessionId: 'a', eventName: 'pageview', path: '/pricing', timestamp: at(8) });
  store.ingest({ ...human, sessionId: 'a', eventName: 'page_exit', path: '/pricing', durationMs: 120_000, timestamp: at(6) });
  store.ingest({ ...human, sessionId: 'b', eventName: 'pageview', path: '/docs', timestamp: at(5) });
}

test('session_summary reports sessions, pages per session, bounce rate, duration and entry/exit pages', () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    seed(store);
    const { data } = querySemanticMetric(store, 'session_summary', 's', 24) as { data: any };
    assert.equal(data.sessions, 2);
    const human = data.byActorType.find((r: { actorType: string }) => r.actorType === 'human');
    assert.equal(human.pagesPerSession, 1.5);
    assert.equal(human.bounceRate, 0.5);
    assert.equal(human.avgDurationSec, 120);
    assert.deepEqual(data.entryPages.map((p: { path: string }) => p.path).sort(), ['/', '/docs']);
    assert.deepEqual(data.exitPages.map((p: { path: string }) => p.path).sort(), ['/docs', '/pricing']);
  } finally {
    store.close();
  }
});

test('session journeys list pages in order with time on page, newest session first', () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    seed(store);
    const [latest, earlier] = listSessionJourneys(store, 's', 10);
    assert.equal(latest.sessionId, 'b');
    assert.equal(earlier.sessionId, 'a');
    assert.equal(earlier.actorType, 'human');
    assert.equal(earlier.durationSec, 240);
    assert.deepEqual(earlier.steps.map((s) => `${s.eventName} ${s.path}`), ['pageview /', 'pageview /pricing', 'page_exit /pricing']);
  } finally {
    store.close();
  }
});

test('GET /api/sessions needs a token that can read the site', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  const restoreEnv = withEnv({ AGENTPULSE_API_TOKEN: 'test-owner-token' });
  try {
    seed(store);
    assert.equal((await call(store, 'GET', '/api/sessions?siteId=s')).status, 401);
    const r = await call(store, 'GET', '/api/sessions?siteId=s', undefined, { authorization: 'Bearer test-owner-token' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.sessions.map((x: { sessionId: string }) => x.sessionId), ['b', 'a']);
  } finally {
    store.close();
    restoreEnv();
  }
});

function fakeBrowser(storage: Map<string, string>, attrs: Record<string, string> = {}) {
  const sent: any[] = [];
  const listeners: Record<string, Array<() => void>> = {};
  const timers: Array<() => void> = [];
  const location = { pathname: '/', search: '' };
  const history = { pushState(_s: unknown, _t: string, path: string) { location.pathname = path; } };
  const on = (type: string, fn: () => void) => { (listeners[type] ??= []).push(fn); };
  const context: Record<string, any> = {
    document: {
      currentScript: { getAttribute: (k: string) => ({ 'data-site': 'site-1', 'data-endpoint': 'https://ap.test/api/ingest', ...attrs })[k] ?? null },
      querySelector: () => null, referrer: '', visibilityState: 'visible', addEventListener: on,
    },
    location, history,
    navigator: { webdriver: false, sendBeacon: (_url: string, blob: Blob) => { sent.push(blob); return true; } },
    localStorage: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) },
    innerWidth: 1200, innerHeight: 800, crypto: globalThis.crypto, Blob, JSON, Date, Math, Number, Boolean,
    setTimeout: (fn: () => void) => timers.push(fn),
  };
  context.window = context;
  context.addEventListener = on;
  runInNewContext(TRACKER, context);
  return {
    location, history, fire: (type: string) => listeners[type]?.forEach((fn) => fn()), runTimers: () => timers.splice(0).forEach((fn) => fn()),
    events: async () => Promise.all(sent.map(async (b: Blob) => ({ type: b.type, ...JSON.parse(await b.text()) }))),
  };
}

test('the tracker keeps one session across pages and route changes, and records time on page on exit', async () => {
  const storage = new Map<string, string>();
  const page = fakeBrowser(storage);
  page.runTimers();
  page.history.pushState({}, '', '/pricing');
  page.fire('pagehide');
  const events = await page.events();
  assert.deepEqual(events.map((e) => `${e.eventName} ${e.path}`), ['pageview /', 'page_exit /', 'pageview /pricing', 'page_exit /pricing']);
  assert.equal(new Set(events.map((e) => e.sessionId)).size, 1);
  assert.equal(events[0].type, 'text/plain');

  const nextPage = fakeBrowser(storage);
  nextPage.runTimers();
  assert.equal((await nextPage.events())[0].sessionId, events[0].sessionId);

  const stored = JSON.parse(storage.get('agentpulse_session:site-1')!);
  storage.set('agentpulse_session:site-1', JSON.stringify({ ...stored, last: Date.now() - 31 * 60_000 }));
  const afterIdle = fakeBrowser(storage);
  afterIdle.runTimers();
  assert.notEqual((await afterIdle.events())[0].sessionId, events[0].sessionId);
});

test('data-sessions="off" sends no session id and stores nothing', async () => {
  const storage = new Map<string, string>();
  const page = fakeBrowser(storage, { 'data-sessions': 'off' });
  page.runTimers();
  assert.equal((await page.events())[0].sessionId, undefined);
  assert.equal(storage.size, 0);
});
