import assert from 'node:assert/strict';
import test from 'node:test';
import { AnalyticsStore } from '../src/db.ts';
import { call } from './httpHarness.ts';

const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36';
const BROWSER_HEADERS = { 'user-agent': CHROME, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
const traceOf = (html: string) => /name="agentpulse-trace" content="([^"]+)"/.exec(html)?.[1] ?? '';

test('the bot test shows a visit its verdict without saying which check decided it', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const page = await call(store, 'GET', '/caught', undefined, { 'user-agent': 'HeadlessChrome/130.0' });
    assert.equal(page.status, 200);
    const trace = traceOf(page.text);
    assert.ok(trace);
    assert.match(page.text, new RegExp(`<code>${trace}</code>`));
    const verdict = await call(store, 'GET', `/api/caught/verdict?trace=${trace}`);
    assert.equal(verdict.status, 200);
    assert.equal(verdict.json.actorType, 'browser_agent');
    assert.equal(verdict.json.reasons, undefined);
    assert.doesNotMatch(verdict.text, /headless/i);
    assert.equal((await call(store, 'GET', '/api/caught/verdict?trace=00000000-0000-0000-0000-000000000000')).status, 404);
  } finally {
    store.close();
  }
});

test('a bot counted as a person can confess once, and shows on the benchmark as one that got past', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const trace = traceOf((await call(store, 'GET', '/caught', undefined, BROWSER_HEADERS)).text);
    await call(store, 'POST', '/api/ingest', { siteId: 'useagentpulse', traceId: trace, surface: 'web_js', eventName: 'pageview', path: '/caught', userAgent: CHROME });

    const confessed = await call(store, 'POST', '/api/caught/confess', { traceId: trace, tool: 'Browserbase' });
    assert.equal(confessed.status, 201);
    assert.equal(confessed.json.gotPast, true);
    assert.equal((await call(store, 'POST', '/api/caught/confess', { traceId: trace, tool: 'Kernel' })).status, 409);

    // A made-up tool name is published as Other, never as typed
    const other = traceOf((await call(store, 'GET', '/caught', undefined, { 'user-agent': 'curl/8.0' })).text);
    const odd = await call(store, 'POST', '/api/caught/confess', { traceId: other, tool: '<script>alert(1)</script>' });
    assert.equal(odd.json.tool, 'Other');
    assert.equal(odd.json.gotPast, false);
    assert.equal((await call(store, 'POST', '/api/caught/confess', { traceId: 'nope', tool: 'Other' })).status, 404);

    const agents = await call(store, 'GET', '/agents');
    assert.match(agents.text, /<td>Browserbase<\/td><td class="num">1<\/td><td class="num">1<\/td><td class="num">0<\/td>/);
    assert.match(agents.text, /<td>Other<\/td><td class="num">1<\/td><td class="num">0<\/td><td class="num">1<\/td>/);
    assert.doesNotMatch(agents.text, /alert\(1\)/);
  } finally {
    store.close();
  }
});

test('an operator visiting the bot test is not recorded and gets no trace id', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const page = await call(store, 'GET', '/caught', undefined, { ...BROWSER_HEADERS, authorization: 'Bearer anything' });
    assert.equal(traceOf(page.text), '');
    assert.match(page.text, /not recorded/);
  } finally {
    store.close();
  }
});

test('our own attempts are recorded from the command line and shown apart from visitors\' confessions', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const trace = traceOf((await call(store, 'GET', '/caught', undefined, BROWSER_HEADERS)).text);
    const { recordSelfTest } = await import('../src/selfTestConfession.ts');
    assert.match(recordSelfTest(store, trace, 'Custom HTTP client', 'curl dressed as Chrome'), /got past/);
    assert.throws(() => recordSelfTest(store, trace, 'Other', 'again'), /already/);

    const page = await call(store, 'GET', '/agents');
    assert.match(page.text, /Our own attempts[\s\S]*curl dressed as Chrome[\s\S]*Got past[\s\S]*never ran the page script/);
    assert.doesNotMatch(page.text, /<td>Custom HTTP client<\/td><td class="num">/);
    assert.equal((await call(store, 'POST', '/api/caught/confess', { traceId: trace, tool: 'Other' })).status, 409);
  } finally {
    store.close();
  }
});
