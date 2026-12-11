import type { NetworkInfo } from './networkLookup.ts';
import type { BehavioralSignals } from './types.ts';

// What the server knows about the request beyond what the page reported
export interface RequestFacts { network: NetworkInfo | null; ranScript: boolean }

const NO_FACTS: RequestFacts = { network: null, ranScript: false };

// One way a browser can show it's under a program's control. Points add up; two make a browser agent.
export interface AutomationSign {
  name: string;
  points(ua: string, behavior: BehavioralSignals, facts: RequestFacts): number;
}

export const AGENT_THRESHOLD = 2;

// The open checks. The hosted service registers more at startup (see hostedSigns.ts); self-hosted installs run these alone.
const OPEN_SIGNS: AutomationSign[] = [
  { name: 'headless_ua', points: (ua) => (/HeadlessChrome|Playwright|Puppeteer|Selenium/i.test(ua) ? 3 : 0) },
  { name: 'navigator_webdriver', points: (_ua, b) => (b.webdriver ? 3 : 0) },
  { name: 'headless_signal', points: (_ua, b) => (b.headless ? 2 : 0) },
  { name: 'missing_viewport', points: (_ua, b) => (b.viewportMissing ? 1 : 0) },
];

const registered: AutomationSign[] = [];

export function registerAutomationSigns(signs: AutomationSign[]): void {
  registered.push(...signs);
}

export function scoreAutomation(ua: string, behavior: BehavioralSignals = {}, facts: RequestFacts = NO_FACTS): { isAgent: boolean; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];
  for (const sign of [...OPEN_SIGNS, ...registered]) {
    const points = sign.points(ua, behavior, facts);
    if (points <= 0) continue;
    score += points;
    reasons.push(sign.name);
  }
  return { isAgent: score >= AGENT_THRESHOLD, reasons };
}
