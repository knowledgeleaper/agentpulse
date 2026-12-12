import assert from 'node:assert/strict';
import test from 'node:test';
import { AnalyticsStore } from '../src/db.ts';
import { agentModeSessions } from '../src/modeToggles.ts';
import { call } from './httpHarness.ts';

test('public pages carry the agent-mode toggle, applied before paint', async () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    for (const path of ['/', '/demo', '/agents']) {
      const page = await call(store, 'GET', path);
      assert.match(page.text, /class="mode-toggle"/, path);
      assert.ok(page.text.indexOf("setAttribute('data-mode','agent')") < page.text.indexOf('<body>'), `${path}: the saved mode is applied in <head>`);
    }
    assert.match((await call(store, 'GET', '/demo')).text, /Nobody has switched this site to agent mode/);
  } finally {
    store.close();
  }
});

test('the counter counts people\'s sessions that switched to agent mode, once each', () => {
  const store = new AnalyticsStore(':memory:', 'salt');
  try {
    const insert = store.db.prepare(`INSERT INTO events (timestamp, site_id, trace_id, session_id, actor_id, actor_type, actor_name, surface, event_name, path, confidence, props_json)
      VALUES (?, 'default', ?, ?, 'a', ?, 'Browser', 'web_js', 'mode_toggle', '/', 1, ?)`);
    const now = new Date().toISOString();
    insert.run(now, 't1', 's1', 'human', '{"to":"agent"}');
    insert.run(now, 't2', 's1', 'human', '{"to":"agent"}');
    insert.run(now, 't3', 's1', 'human', '{"to":"human"}');
    insert.run(now, 't4', 's2', 'human', '{"to":"agent"}');
    insert.run(now, 't5', 's3', 'browser_agent', '{"to":"agent"}');
    assert.equal(agentModeSessions(store.db, 'default', new Date(Date.now() - 3_600_000).toISOString()), 2);
  } finally {
    store.close();
  }
});
