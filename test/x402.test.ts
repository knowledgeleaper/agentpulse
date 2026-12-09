import assert from 'node:assert/strict';
import { generateKeyPairSync, verify as verifySignature, createPublicKey } from 'node:crypto';
import test from 'node:test';
import { cdpJwt } from '../src/cdpJwt.ts';
import { AnalyticsStore } from '../src/db.ts';
import { call, facilitatorEnv, PAY_TO, paymentHeader, stubFacilitator, withEnv } from './httpHarness.ts';

test('unauthenticated POST /api/sites without payment gets an x402 v2 challenge', async () => {
  const restoreEnv = withEnv(facilitatorEnv);
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const r = await call(store, 'POST', '/api/sites', { siteId: 'agent-site' });
    assert.equal(r.status, 402);
    const decoded = JSON.parse(Buffer.from(r.headers['payment-required'], 'base64').toString('utf8'));
    assert.equal(decoded.x402Version, 2);
    assert.deepEqual(decoded.accepts[0], {
      scheme: 'exact', network: 'eip155:8453', amount: '5000000',
      asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', payTo: PAY_TO, maxTimeoutSeconds: 120,
      extra: { name: 'USD Coin', version: '2' },
    });
    assert.equal(decoded.extensions.bazaar.routeTemplate, '/api/sites');
    assert.ok(r.headers['access-control-expose-headers'].includes('payment-required'));
  } finally {
    store.close();
    restoreEnv();
  }
});

test('a paid request creates a site and a token scoped to that site only, and the payment cannot be replayed', async () => {
  const restoreEnv = withEnv(facilitatorEnv);
  const fac = stubFacilitator('ok');
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const header = paymentHeader('n1');
    const r = await call(store, 'POST', '/api/sites', { siteId: 'agent-site', name: 'Agent' }, { 'PAYMENT-SIGNATURE': header });
    assert.equal(r.status, 201);
    assert.equal(r.json.site.siteId, 'agent-site');
    assert.match(r.json.token, /^ap_agent_/);
    assert.equal(r.json.payment.settlement, 'settled');
    assert.deepEqual(JSON.parse(Buffer.from(r.headers['payment-response'], 'base64').toString('utf8')).transaction, '0xtx');
    assert.deepEqual(fac.calls.map((c) => c.url), ['https://x402.org/facilitator/verify', 'https://x402.org/facilitator/settle']);
    assert.equal(fac.calls[1].body.paymentPayload.extensions.bazaar.routeTemplate, '/api/sites');

    const auth = { authorization: `Bearer ${r.json.token}` };
    assert.equal((await call(store, 'GET', '/api/overview?siteId=agent-site', undefined, auth)).status, 200);
    assert.equal((await call(store, 'GET', '/api/overview?siteId=default', undefined, auth)).status, 403);
    const sites = await call(store, 'GET', '/api/sites', undefined, auth);
    assert.deepEqual(sites.json.sites.map((s: { siteId: string }) => s.siteId), ['agent-site']);

    const replay = await call(store, 'POST', '/api/sites', { siteId: 'other-site' }, { 'PAYMENT-SIGNATURE': header });
    assert.equal(replay.status, 402);
    assert.match(replay.json.error, /already been used/);
  } finally {
    fac.restore();
    store.close();
    restoreEnv();
  }
});

test('taken siteIds are refused before payment, and a failed settle leaves nothing behind', async () => {
  const restoreEnv = withEnv(facilitatorEnv);
  const fac = stubFacilitator('fail');
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const taken = await call(store, 'POST', '/api/sites', { siteId: 'default' }, { 'PAYMENT-SIGNATURE': paymentHeader('n2') });
    assert.equal(taken.status, 409);
    assert.equal(fac.calls.length, 0);

    const failed = await call(store, 'POST', '/api/sites', { siteId: 'broke' }, { 'PAYMENT-SIGNATURE': paymentHeader('n3') });
    assert.equal(failed.status, 402);
    assert.match(failed.json.error, /insufficient_funds/);
    assert.equal(store.getSite('broke'), null);
    assert.equal(store.countUsers(), 0);
  } finally {
    fac.restore();
    store.close();
    restoreEnv();
  }
});

test('a pending CDP settlement still delivers the site, flagged pending', async () => {
  const restoreEnv = withEnv(facilitatorEnv);
  const fac = stubFacilitator('pending');
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const r = await call(store, 'POST', '/api/sites', { siteId: 'slow' }, { 'PAYMENT-SIGNATURE': paymentHeader('n4') });
    assert.equal(r.status, 201);
    assert.equal(r.json.payment.settlement, 'pending');
  } finally {
    fac.restore();
    store.close();
    restoreEnv();
  }
});

test('without a pay-to wallet, paid sign-up stays off', async () => {
  const restoreEnv = withEnv({ X402_PAY_TO: undefined });
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    assert.equal((await call(store, 'POST', '/api/sites', { siteId: 'x' })).status, 401);
  } finally {
    store.close();
    restoreEnv();
  }
});

test('cdpJwt signs an EdDSA token CDP can verify', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const d = Buffer.from(privateKey.export({ format: 'jwk' }).d!, 'base64url');
  const x = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url');
  const jwt = await cdpJwt('key-id', Buffer.concat([d, x]).toString('base64'), 'POST', 'https://api.cdp.coinbase.com/platform/v2/x402/verify');
  const [h, p, sig] = jwt.split('.');
  const header = JSON.parse(Buffer.from(h, 'base64url').toString());
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
  assert.equal(header.alg, 'EdDSA');
  assert.equal(claims.uri, 'POST api.cdp.coinbase.com/platform/v2/x402/verify');
  assert.ok(verifySignature(null, Buffer.from(`${h}.${p}`), createPublicKey(publicKey.export({ format: 'pem', type: 'spki' })), Buffer.from(sig, 'base64url')));
});

test('an empty POST (how validators and scanners probe) gets the standard 402 offer, and a payment without a siteId is refused', async () => {
  const restoreEnv = withEnv(facilitatorEnv);
  const fac = stubFacilitator('ok');
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const probe = await call(store, 'POST', '/api/sites');
    assert.equal(probe.status, 402);
    assert.equal(probe.json.accepts[0].amount, '5000000');
    assert.equal(probe.json.extensions.bazaar.info.input.method, 'POST');
    const paidEmpty = await call(store, 'POST', '/api/sites', undefined, { 'PAYMENT-SIGNATURE': paymentHeader('empty') });
    assert.equal(paidEmpty.status, 400);
    assert.equal(fac.calls.length, 0);
  } finally {
    fac.restore();
    store.close();
    restoreEnv();
  }
});
