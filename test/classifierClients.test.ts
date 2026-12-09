import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyActor, clientToken } from '../src/classifier.ts';
import { buildEdgeEvent } from '../src/edge.ts';

const chrome = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const edge = (userAgent: string, secFetch?: { mode?: string; dest?: string }) =>
  classifyActor(buildEdgeEvent({ method: 'GET', path: '/', statusCode: 200, userAgent, secFetch }).payload);

test('a browser user agent without fetch metadata is an impostor; with it, a pending person', () => {
  assert.deepEqual([edge(chrome, {}).actorType, edge(chrome, {}).actorName], ['generic_bot', 'Browser-Impersonator']);
  assert.equal(edge(chrome, { mode: 'navigate', dest: 'document' }).actorType, 'human');
  // Edge integrations that don't pass the headers keep the old behaviour
  assert.equal(edge(chrome).actorType, 'human');
});

test('link previews, feed readers, monitors and HTTP libraries are named', () => {
  assert.equal(edge('facebookexternalhit/1.1').actorName, 'Link-Preview');
  assert.equal(edge('Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)').actorName, 'Link-Preview');
  assert.equal(edge('Feedly/1.0 (+http://www.feedly.com/fetcher.html)').actorName, 'Feed-Reader');
  assert.equal(edge('Mozilla/5.0+(compatible; UptimeRobot/2.0)').actorName, 'Uptime-Monitor');
  assert.equal(edge('axios/1.7.2').actorName, 'CLI-HTTP-Client');
});

test('an unrecognised client is named by its first product token', () => {
  assert.equal(edge('HNScraper/0.3 (+https://example.com)').actorName, 'HNScraper');
  assert.equal(edge('').actorName, 'No-User-Agent');
  assert.equal(clientToken('<script>alert(1)</script>'), 'scriptalert');
});
