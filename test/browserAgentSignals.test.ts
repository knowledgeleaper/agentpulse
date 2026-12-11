import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyActor } from '../src/classifier.ts';
import { AnalyticsStore } from '../src/db.ts';
import { clearDemoCache } from '../src/demoData.ts';
import type { BehavioralSignals } from '../src/types.ts';
import { call } from './httpHarness.ts';

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEADERS = { 'user-agent': CHROME, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
const inPage = (behavior: BehavioralSignals) => classifyActor({ surface: 'web_js', eventName: 'pageview', userAgent: CHROME, behavior });

test('the giveaways measured on headless and disguised Playwright each count, and a plain browser passes', () => {
  assert.equal(inPage({ webdriver: false }).actorType, 'human');
  assert.equal(inPage({ softwareGl: true }).actorType, 'browser_agent');
  assert.equal(inPage({ uaMismatch: true }).actorType, 'browser_agent');
  assert.equal(inPage({ headless: true }).actorType, 'browser_agent');
  // One weak sign alone isn't enough; two are
  assert.equal(inPage({ noPlugins: true }).actorType, 'human');
  assert.equal(inPage({ noPlugins: true, impossibleWindow: true }).actorType, 'browser_agent');
  // A few pointer samples say nothing; many in straight lines do
  assert.equal(inPage({ pointerEntropy: 0, pointerSamples: 4 }).actorType, 'human');
  assert.equal(inPage({ pointerEntropy: 0, pointerSamples: 40 }).actorType, 'browser_agent');
  assert.equal(inPage({ clicks: 1, teleportClicks: 1 }).actorType, 'human');
  assert.equal(inPage({ clicks: 2, teleportClicks: 2 }).actorType, 'browser_agent');
});

test('a view counted as a person is recounted as an agent when its exit report gives automation away, never the other way', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const trace = (html: string) => /name="agentpulse-trace" content="([^"]+)"/.exec(html)![1];
    const views = () => store.db.prepare("SELECT trace_id AS t, actor_type AS a FROM events WHERE event_name = 'pageview'").all() as Array<{ t: string; a: string }>;
    const send = (traceId: string, eventName: string, behavior: BehavioralSignals) =>
      call(store, 'POST', '/api/ingest', { siteId: 'useagentpulse', traceId, surface: 'web_js', eventName, path: '/', userAgent: CHROME, behavior });

    const bot = trace((await call(store, 'GET', '/', undefined, HEADERS)).text);
    await send(bot, 'pageview', {});
    assert.equal(views().find((v) => v.t === bot)!.a, 'human');
    await send(bot, 'page_exit', { clicks: 3, teleportClicks: 3, pointerSamples: 2 });
    assert.equal(views().find((v) => v.t === bot)!.a, 'browser_agent');

    const person = trace((await call(store, 'GET', '/', undefined, HEADERS)).text);
    await send(person, 'pageview', {});
    await send(person, 'page_exit', { clicks: 1, teleportClicks: 0, pointerSamples: 80, pointerEntropy: 0.5 });
    assert.equal(views().find((v) => v.t === person)!.a, 'human');
  } finally {
    store.close();
  }
});

test('the live data counts people, agents and unconfirmed browsers separately', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  clearDemoCache();
  try {
    const page = await call(store, 'GET', '/', undefined, HEADERS);
    const traceId = /name="agentpulse-trace" content="([^"]+)"/.exec(page.text)![1];
    await call(store, 'POST', '/api/ingest', { siteId: 'useagentpulse', traceId, surface: 'web_js', eventName: 'pageview', path: '/', userAgent: CHROME });
    await call(store, 'GET', '/docs', undefined, HEADERS);
    await call(store, 'GET', '/llms.txt', undefined, { 'user-agent': 'GPTBot/1.1' });

    const demo = await call(store, 'GET', '/demo?range=24h', undefined, { authorization: 'Bearer operator' });
    assert.match(demo.text, /<span>People<\/span><strong>1<\/strong>/);
    assert.match(demo.text, /<span>Unconfirmed browsers<\/span><strong>1<\/strong>/);
    assert.match(demo.text, /<span>Agents and bots<\/span><strong>1<\/strong>/);
    assert.match(demo.text, /Unconfirmed browsers<\/span><\/div>/);
  } finally {
    store.close();
  }
});
