import assert from 'node:assert/strict';
import test from 'node:test';
import { AnalyticsStore } from '../src/db.ts';
import { call } from './httpHarness.ts';

const future = () => new Date(Date.now() + 7 * 86_400_000).toISOString();
const rpc = (id: number, method: string, params?: Record<string, unknown>) => ({ jsonrpc: '2.0', id, method, params });

function twoAgentSites(store: AnalyticsStore) {
  const mine = store.provisionAgentSite({ siteId: 'mine', name: 'Mine' }, '0xaaa', { plan: 'weekly', paidUntil: future() });
  store.provisionAgentSite({ siteId: 'theirs', name: 'Theirs' }, '0xbbb', { plan: 'weekly', paidUntil: future() });
  store.ingest({ siteId: 'mine', surface: 'http_edge', eventName: 'pageview', path: '/', userAgent: 'GPTBot/1.1' });
  store.ingest({ siteId: 'theirs', surface: 'http_edge', eventName: 'pageview', path: '/', userAgent: 'GPTBot/1.1' });
  return { authorization: `Bearer ${mine.token}` };
}

const toolText = (reply: { json: any }) => JSON.parse(reply.json.result.content[0].text);

test('remote MCP needs a token and answers initialize and tools/list', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const anonymous = await call(store, 'POST', '/mcp', rpc(1, 'initialize'));
    assert.equal(anonymous.status, 401);
    assert.match(anonymous.headers['www-authenticate'] ?? '', /Bearer/);
    assert.equal((await call(store, 'GET', '/mcp')).status, 405);

    const auth = twoAgentSites(store);
    const init = await call(store, 'POST', '/mcp', rpc(1, 'initialize', { protocolVersion: '2025-06-18' }), auth);
    assert.equal(init.status, 200);
    assert.equal(init.json.result.protocolVersion, '2025-06-18');
    assert.equal((await call(store, 'POST', '/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, auth)).status, 202);

    const tools = await call(store, 'POST', '/mcp', rpc(2, 'tools/list'), auth);
    assert.ok(tools.json.result.tools.some((t: { name: string }) => t.name === 'query_metric'));
    assert.equal((await call(store, 'POST', '/mcp', '{not json', auth)).status, 400);
  } finally {
    store.close();
  }
});

test('a token reads only its own sites, and its only site is the default', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const auth = twoAgentSites(store);
    const sites = toolText(await call(store, 'POST', '/mcp', rpc(1, 'tools/call', { name: 'list_sites', arguments: {} }), auth));
    assert.deepEqual(sites.map((s: { siteId: string }) => s.siteId), ['mine']);

    const overview = toolText(await call(store, 'POST', '/mcp', rpc(2, 'tools/call', { name: 'get_overview', arguments: {} }), auth));
    assert.equal(overview.siteId, 'mine');

    const denied = await call(store, 'POST', '/mcp', rpc(3, 'tools/call', { name: 'list_recent_events', arguments: { siteId: 'theirs' } }), auth);
    assert.equal(denied.json.result.isError, true);
    assert.match(denied.json.result.content[0].text, /No access to site 'theirs'/);
  } finally {
    store.close();
  }
});

test('a lapsed plan is reported as a tool error that says how to renew', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const auth = twoAgentSites(store);
    store.setPaidUntil('mine', 'weekly', new Date(Date.now() - 1000).toISOString());
    const reply = await call(store, 'POST', '/mcp', rpc(1, 'tools/call', { name: 'get_overview', arguments: { siteId: 'mine' } }), auth);
    assert.equal(reply.json.result.isError, true);
    assert.match(reply.json.result.content[0].text, /lapsed.*\/api\/sites\/mine\/renew/);
  } finally {
    store.close();
  }
});
