import assert from 'node:assert/strict';
import test from 'node:test';
import { clearBenchmarkCache } from '../src/agentBenchmark.ts';
import { classifyActor } from '../src/classifier.ts';
import { AnalyticsStore } from '../src/db.ts';
import { signatureAgentHost, signedOperator } from '../src/signedAgents.ts';
import { call } from './httpHarness.ts';

const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36';

test('reads the Signature-Agent host in its dictionary, string and bare forms', () => {
  assert.equal(signatureAgentHost('sig1="https://www.browserbase.com"'), 'www.browserbase.com');
  assert.equal(signatureAgentHost('"https://chatgpt.com"'), 'chatgpt.com');
  assert.equal(signatureAgentHost('kernel.sh'), 'kernel.sh');
  assert.equal(signatureAgentHost(''), null);
  assert.equal(signedOperator('www.browserbase.com'), 'Browserbase');
  assert.equal(signedOperator('evilbrowserbase.com'), 'Signed agent (other)');
});

test('a signed request is named by its operator even with a Chrome User-Agent', () => {
  const result = classifyActor({ surface: 'http_edge', eventName: 'pageview', userAgent: CHROME, behavior: { signatureAgent: 'kernel.sh' } });
  assert.equal(result.actorType, 'browser_agent');
  assert.equal(result.actorName, 'Kernel');
  assert.equal(classifyActor({ surface: 'http_edge', eventName: 'pageview', userAgent: 'Mozilla/5.0 (compatible; GrokBot/1.0)' }).actorName, 'Grok');
  assert.equal(classifyActor({ surface: 'http_edge', eventName: 'pageview', userAgent: 'Mozilla/5.0 (compatible; xAI-SearchBot/1.0; +https://x.ai)' }).actorName, 'xAI-SearchBot');
});

test('the benchmark page lists the roster, counts signed agents, and keeps their name when the page script reports in', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  clearBenchmarkCache();
  try {
    const page = await call(store, 'GET', '/', undefined, {
      'user-agent': CHROME, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'signature-agent': 'sig1="https://www.browserbase.com"',
    });
    const traceId = /name="agentpulse-trace" content="([^"]+)"/.exec(page.text)?.[1];
    await call(store, 'POST', '/api/ingest', { siteId: 'useagentpulse', traceId, surface: 'web_js', eventName: 'pageview', path: '/', userAgent: CHROME, behavior: { pointerEntropy: 0.6 } });
    await call(store, 'GET', '/robots.txt', undefined, { 'user-agent': 'GrokBot/1.0' });

    const row = store.db.prepare("SELECT actor_name AS name, surface FROM events WHERE path = '/'").get() as { name: string; surface: string };
    assert.deepEqual({ ...row }, { name: 'Browserbase', surface: 'web_js' });

    const agents = await call(store, 'GET', '/agents');
    assert.equal(agents.status, 200);
    assert.match(agents.text, /Muse[\s\S]*Can't be told apart from Chrome/);
    assert.match(agents.text, /Browserbase<\/strong>[\s\S]*?<td class="num">1<\/td>[\s\S]*?100%/);
    assert.match(agents.text, /Grok<\/strong>[\s\S]*?Yes <span class="muted">\(1\)/);
    assert.match(agents.text, /Kernel<\/strong>[\s\S]*?Not seen yet/);
  } finally {
    store.close();
  }
});
