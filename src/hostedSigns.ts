import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { type AutomationSign, registerAutomationSigns } from './automationSigns.ts';

// The hosted service's extra checks live in a private module mounted next to src/. Without it, the open checks run alone.
const DEFAULT_PATH = new URL('../private/signs.ts', import.meta.url);

export async function loadHostedSigns(path = process.env.AGENTPULSE_HOSTED_SIGNS): Promise<number> {
  const url = path ? pathToFileURL(path) : DEFAULT_PATH;
  if (!existsSync(url)) return 0;
  const module = (await import(url.href)) as { signs?: AutomationSign[] };
  const signs = module.signs ?? [];
  registerAutomationSigns(signs);
  return signs.length;
}
