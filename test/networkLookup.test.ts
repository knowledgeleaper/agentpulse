import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { isDataCentre } from '../src/dataCentres.ts';
import { AnalyticsStore } from '../src/db.ts';
import { readDbipFiles } from '../src/dbipFiles.ts';
import { ipKey } from '../src/ipAddress.ts';
import { refreshIpDatabase } from '../src/ipDatabaseRefresh.ts';
import { lookupNetwork, useNetworkTables } from '../src/networkLookup.ts';

const COUNTRY_CSV = ['0.0.0.0,0.255.255.255,ZZ', '3.0.0.0,3.255.255.255,US', '81.2.69.0,81.2.69.255,GB', '2a02:c7c::,2a02:c7f:ffff:ffff:ffff:ffff:ffff:ffff,GB'].join('\n');
const ASN_CSV = ['3.0.0.0,3.255.255.255,16509,"Amazon.com, Inc."', '81.2.69.0,81.2.69.255,20712,"Andrews & Arnold Ltd"', '2a02:c7c::,2a02:c7f:ffff:ffff:ffff:ffff:ffff:ffff,5607,"Sky UK Limited"'].join('\n');

function fixture(month = '2026-12'): string {
  const dir = mkdtempSync(join(tmpdir(), 'ipdb-'));
  writeFileSync(join(dir, `dbip-country-lite-${month}.csv.gz`), gzipSync(COUNTRY_CSV));
  writeFileSync(join(dir, `dbip-asn-lite-${month}.csv.gz`), gzipSync(ASN_CSV));
  return dir;
}

test('addresses parse to sortable keys, including shortened and IPv4-mapped IPv6', () => {
  assert.deepEqual(ipKey('1.2.3.4'), { family: 4, key: 16909060 });
  assert.deepEqual(ipKey('::ffff:1.2.3.4'), { family: 4, key: 16909060 });
  assert.deepEqual(ipKey('2a02:c7c::1'), { family: 6, key: 0x2a020c7c00000000n });
  assert.equal(ipKey('not an ip'), null);
  assert.equal(ipKey('1.2.3.256'), null);
});

test('cloud networks count as data centres; privacy relays and home ISPs do not', () => {
  assert.equal(isDataCentre(16509, 'Amazon.com, Inc.'), true);
  assert.equal(isDataCentre(99999, 'Example Hosting Ltd'), true);
  assert.equal(isDataCentre(13335, 'Cloudflare, Inc.'), false);
  assert.equal(isDataCentre(5607, 'Sky UK Limited'), false);
});

test('each stored event gets country, network and the data-centre flag, never the address', async () => {
  const dir = fixture();
  useNetworkTables(await readDbipFiles(join(dir, 'dbip-country-lite-2026-12.csv.gz'), join(dir, 'dbip-asn-lite-2026-12.csv.gz')));
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    assert.deepEqual(lookupNetwork('2a02:c7d:1234::9'), { country: 'GB', asn: 5607, network: 'Sky UK Limited', dataCentre: false });
    assert.equal(lookupNetwork('0.1.2.3')?.country, null);

    store.ingest({ siteId: 's', surface: 'http_edge', eventName: 'pageview', path: '/', ip: '3.4.5.6', userAgent: 'curl/8' });
    store.ingest({ siteId: 's', surface: 'http_edge', eventName: 'pageview', path: '/b', ip: '81.2.69.10', userAgent: 'Mozilla/5.0' });
    const rows = store.db.prepare('SELECT path, country, asn, network, data_centre FROM events ORDER BY id').all() as Array<Record<string, unknown>>;
    assert.deepEqual(rows.map((r) => ({ ...r })), [
      { path: '/', country: 'US', asn: 16509, network: 'Amazon.com, Inc.', data_centre: 1 },
      { path: '/b', country: 'GB', asn: 20712, network: 'Andrews & Arnold Ltd', data_centre: 0 },
    ]);
    const stored = JSON.stringify(store.db.prepare('SELECT * FROM events').all());
    assert.doesNotMatch(stored, /3\.4\.5\.6|81\.2\.69\.10/);
  } finally {
    useNetworkTables(null);
    store.close();
  }
});

test('the refresh downloads this month, falls back to last month early on, and removes older files', async () => {
  const dir = fixture('2026-10');
  const original = globalThis.fetch;
  const asked: string[] = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(String(url));
    if (String(url).includes('2026-12')) return new Response('missing', { status: 404 });
    return new Response(gzipSync(String(url).includes('country') ? COUNTRY_CSV : ASN_CSV));
  }) as typeof fetch;
  try {
    assert.equal(await refreshIpDatabase(dir, new Date('2026-12-01T03:00:00Z')), '2026-11');
    assert.deepEqual(readdirSync(dir).sort(), ['dbip-asn-lite-2026-11.csv.gz', 'dbip-country-lite-2026-11.csv.gz']);
    assert.equal(lookupNetwork('3.4.5.6')?.dataCentre, true);
    assert.ok(asked.every((u) => u.startsWith('https://download.db-ip.com/free/')));
  } finally {
    globalThis.fetch = original;
    useNetworkTables(null);
  }
});

test('the live-data page names data centres and busy networks, and groups home networks seen once or twice', async () => {
  const dir = fixture();
  useNetworkTables(await readDbipFiles(join(dir, 'dbip-country-lite-2026-12.csv.gz'), join(dir, 'dbip-asn-lite-2026-12.csv.gz')));
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const { networkBreakdown } = await import('../src/networkBreakdown.ts');
    const view = (ip: string, ua: string, i: number) =>
      store.ingest({ siteId: 's', surface: 'http_edge', eventName: 'pageview', path: `/${ip}/${i}`, ip, userAgent: ua });
    view('3.4.5.6', 'GPTBot/1.1', 0);
    view('81.2.69.10', 'curl/8', 0);
    for (let i = 0; i < 3; i++) view('2a02:c7d::1', 'curl/8', i);
    const n = networkBreakdown(store.db, 's', '2000-01-01');
    assert.deepEqual(n.rows.map((r) => r.network), ['Sky UK Limited', 'Amazon.com, Inc.', 'Other networks']);
    assert.equal(n.rows[1].dataCentre, true);
    assert.equal(n.located, 5);
    assert.equal(n.fromDataCentres, 1);
  } finally {
    useNetworkTables(null);
    store.close();
  }
});
