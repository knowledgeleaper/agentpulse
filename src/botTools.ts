// A fixed list, so what's published is a known name and never whatever text a visitor typed
export const BOT_TOOLS = [
  'Playwright', 'Puppeteer', 'Selenium', 'Playwright or Puppeteer with a stealth plugin', 'undetected-chromedriver',
  'Browserbase', 'Kernel', 'Steel', 'Anchor Browser', 'Browser Use', 'ChatGPT agent', 'Claude (computer use or Chrome)',
  'Gemini / Project Mariner', 'Perplexity Comet', 'Muse', 'Custom HTTP client', 'Other',
] as const;

export type BotTool = (typeof BOT_TOOLS)[number];

export const toBotTool = (value: unknown): BotTool =>
  (BOT_TOOLS as readonly string[]).includes(String(value)) ? (value as BotTool) : 'Other';
