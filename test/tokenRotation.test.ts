import assert from 'node:assert/strict';
import test from 'node:test';
import { AnalyticsStore } from '../src/db.ts';
import { call } from './httpHarness.ts';

const paidUntil = new Date(Date.now() + 30 * 86_400_000).toISOString();
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

test('rotating a token replaces only the one used, and the old one stops working at once', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const { user, token } = store.provisionAgentSite({ siteId: 'shop' }, '0xabc', { plan: 'monthly', paidUntil });
    const spare = store.issueApiToken(user.id);
    assert.equal((await call(store, 'GET', '/api/overview?siteId=shop', undefined, bearer(token))).status, 200);

    const listed = await call(store, 'GET', '/api/tokens', undefined, bearer(token));
    assert.equal(listed.json.tokens.length, 2);
    assert.ok(listed.json.tokens.some((t: { hint: string; lastUsedAt: string | null }) => t.hint === token.slice(-4) && t.lastUsedAt));
    assert.doesNotMatch(listed.text, new RegExp(token));

    const rotated = await call(store, 'POST', '/api/tokens/rotate', undefined, bearer(token));
    assert.equal(rotated.status, 201);
    assert.equal(rotated.json.revoked, 1);
    const fresh = rotated.json.token as string;
    assert.notEqual(fresh, token);
    assert.equal((await call(store, 'GET', '/api/overview?siteId=shop', undefined, bearer(token))).status, 401);
    assert.equal((await call(store, 'GET', '/api/overview?siteId=shop', undefined, bearer(fresh))).status, 200);
    assert.equal((await call(store, 'GET', '/api/overview?siteId=shop', undefined, bearer(spare))).status, 200);
  } finally {
    store.close();
  }
});

test('signed in, a new token replaces every token the user has', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const { user, token } = store.provisionAgentSite({ siteId: 'blog' }, '0xabc', { plan: 'monthly', paidUntil });
    const spare = store.issueApiToken(user.id);
    store.setUserCredentials(user.id, 'owner@example.com', 'a-long-password');
    const login = await call(store, 'POST', '/api/auth/login', { email: 'owner@example.com', password: 'a-long-password' });
    const cookie = login.headers['set-cookie'].split(';')[0];
    const rotated = await call(store, 'POST', '/api/tokens/rotate', undefined, { cookie });
    assert.equal(rotated.status, 201);
    assert.equal(rotated.json.revoked, 2);
    for (const old of [token, spare]) assert.equal(store.getUserByApiToken(old), null);
    assert.ok(store.getUserByApiToken(rotated.json.token));
    assert.match((await call(store, 'GET', '/', undefined, { cookie })).text, /New API token/);
  } finally {
    store.close();
  }
});

test('an agent can rotate its own token over MCP', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const { token } = store.provisionAgentSite({ siteId: 'docs' }, '0xabc', { plan: 'monthly', paidUntil });
    const rpc = (t: string, name: string) =>
      call(store, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }, bearer(t));
    const reply = await rpc(token, 'rotate_token');
    const fresh = JSON.parse(reply.json.result.content[0].text).token as string;
    assert.match(fresh, /^ap_agent_/);
    assert.equal((await rpc(token, 'list_sites')).status, 401);
    assert.equal((await rpc(fresh, 'list_sites')).status, 200);
  } finally {
    store.close();
  }
});

test('the homepage says no account is needed', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    assert.match((await call(store, 'GET', '/')).text, /No Google account, no login/);
  } finally {
    store.close();
  }
});
