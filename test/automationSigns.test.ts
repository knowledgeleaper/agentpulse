import assert from 'node:assert/strict';
import test from 'node:test';
import { registerAutomationSigns, scoreAutomation } from '../src/automationSigns.ts';

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

test('the open checks catch automation flags and headless browsers, and extra checks can be registered', () => {
  assert.equal(scoreAutomation(CHROME, {}).isAgent, false);
  assert.equal(scoreAutomation(CHROME, { webdriver: true }).isAgent, true);
  assert.equal(scoreAutomation('Mozilla/5.0 HeadlessChrome/131.0', {}).isAgent, true);
  assert.equal(scoreAutomation(CHROME, { viewportMissing: true }).isAgent, false);

  registerAutomationSigns([{ name: 'test_sign', points: (_ua, b) => (b.clicks === 99 ? 2 : 0) }]);
  assert.deepEqual(scoreAutomation(CHROME, { clicks: 99 }), { isAgent: true, reasons: ['test_sign'] });
});
