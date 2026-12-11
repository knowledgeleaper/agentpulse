import { signedOperator } from './signedAgents.ts';
import type { BehavioralSignals, ClassificationResult, IngestPayload } from './types.ts';

interface BotSignature {
  pattern: RegExp;
  actorType: ClassificationResult['actorType'];
  actorName: string;
  verifiedIpPrefixes?: string[];
}

// Well-known AI user-proxies, search indexers, training crawlers, and generic bots.
// Verified IP prefixes can be extended via config or ASN feeds in production.
const BOT_SIGNATURES: BotSignature[] = [
  {
    pattern: /ChatGPT-User/i,
    actorType: 'ai_user_proxy',
    actorName: 'ChatGPT-User',
    verifiedIpPrefixes: ['23.98.142.', '40.84.180.', '172.182.'],
  },
  {
    pattern: /Claude-User/i,
    actorType: 'ai_user_proxy',
    actorName: 'Claude-User',
  },
  {
    pattern: /Perplexity-User/i,
    actorType: 'ai_user_proxy',
    actorName: 'Perplexity-User',
  },
  {
    pattern: /GrokBot|xAI-Grok|Grok-DeepSearch/i,
    actorType: 'ai_user_proxy',
    actorName: 'Grok',
  },
  {
    pattern: /Meta-ExternalFetcher/i,
    actorType: 'ai_user_proxy',
    actorName: 'Meta-ExternalFetcher',
  },
  {
    pattern: /MistralAI-User/i,
    actorType: 'ai_user_proxy',
    actorName: 'MistralAI-User',
  },
  {
    pattern: /xAI-SearchBot/i,
    actorType: 'ai_search_indexer',
    actorName: 'xAI-SearchBot',
  },
  {
    pattern: /OAI-SearchBot/i,
    actorType: 'ai_search_indexer',
    actorName: 'OAI-SearchBot',
  },
  {
    pattern: /PerplexityBot/i,
    actorType: 'ai_search_indexer',
    actorName: 'PerplexityBot',
  },
  {
    pattern: /Claude-SearchBot/i,
    actorType: 'ai_search_indexer',
    actorName: 'Claude-SearchBot',
  },
  {
    pattern: /GPTBot/i,
    actorType: 'ai_trainer',
    actorName: 'GPTBot',
  },
  {
    pattern: /ClaudeBot|anthropic-ai/i,
    actorType: 'ai_trainer',
    actorName: 'ClaudeBot',
  },
  {
    pattern: /Google-Extended|CCBot|Bytespider|Meta-ExternalAgent/i,
    actorType: 'ai_trainer',
    actorName: 'AI-Trainer-Crawler',
  },
  {
    pattern: /Googlebot|Bingbot|Applebot|DuckDuckBot/i,
    actorType: 'generic_bot',
    actorName: 'SearchCrawler',
  },
  {
    pattern: /facebookexternalhit|Slackbot|Twitterbot|Discordbot|TelegramBot|WhatsApp|LinkedInBot|redditbot|Embedly|Iframely|SkypeUriPreview|Mastodon|Bluesky|Cardyb|vkShare|Pinterestbot/i,
    actorType: 'generic_bot',
    actorName: 'Link-Preview',
  },
  {
    pattern: /Feedly|NewsBlur|Inoreader|Feedbin|FreshRSS|Miniflux|Tiny Tiny RSS|NetNewsWire|Reeder/i,
    actorType: 'generic_bot',
    actorName: 'Feed-Reader',
  },
  {
    pattern: /UptimeRobot|Pingdom|StatusCake|BetterStack|Better Uptime|Site24x7|updown\.io|Uptime-Kuma/i,
    actorType: 'generic_bot',
    actorName: 'Uptime-Monitor',
  },
  {
    pattern: /ia_archiver|archive\.org_bot|Wayback|ArchiveTeam/i,
    actorType: 'generic_bot',
    actorName: 'Archiver',
  },
  {
    pattern: /AhrefsBot|SemrushBot|MJ12bot|DotBot|PetalBot|YandexBot|Baiduspider|SeznamBot|DataForSeoBot|BLEXBot|serpstatbot/i,
    actorType: 'generic_bot',
    actorName: 'SEO-Crawler',
  },
  {
    pattern: /curl\/|python-requests|httpx|node-fetch|Go-http-client|wget|axios|okhttp|aiohttp|undici|libwww-perl|Apache-HttpClient|Java\/|Ruby|GuzzleHttp|Dart\//i,
    actorType: 'generic_bot',
    actorName: 'CLI-HTTP-Client',
  },
];

function isPrivateOrLocalIp(ip: string): boolean {
  return (
    ip === '127.0.0.1' ||
    ip === '::1' ||
    ip.startsWith('10.') ||
    ip.startsWith('192.168.') ||
    ip.startsWith('172.16.')
  );
}

// Names an unrecognised client by its user agent's first product token, e.g. "Go-http-client/2.0" -> "Go-http-client"
export function clientToken(ua: string): string {
  const token = ua.trim().split(/[\s/;(]/)[0]?.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40);
  return token || 'No-User-Agent';
}

function detectBrowserName(ua: string): string {
  if (/Edg\//i.test(ua)) return 'Edge';
  if (/Firefox\//i.test(ua)) return 'Firefox';
  if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) return 'Chrome';
  if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) return 'Safari';
  return 'Browser';
}

function scoreBrowserAgentSignals(ua: string, behavior?: BehavioralSignals): {
  isAgent: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];
  let score = 0;

  if (/HeadlessChrome|Playwright|Puppeteer|Selenium/i.test(ua)) {
    score += 3;
    reasons.push('headless_ua');
  }
  if (behavior?.webdriver) {
    score += 3;
    reasons.push('navigator_webdriver');
  }
  if (behavior?.headless) {
    score += 2;
    reasons.push('headless_signal');
  }
  if (behavior?.viewportMissing) {
    score += 1;
    reasons.push('missing_viewport');
  }
  // Too few samples says nothing about how the mouse moves
  const enoughPointer = behavior?.pointerSamples === undefined || behavior.pointerSamples >= 10;
  if (typeof behavior?.pointerEntropy === 'number' && behavior.pointerEntropy < 0.08 && enoughPointer) {
    score += 2;
    reasons.push('low_pointer_entropy');
  }
  if (behavior?.softwareGl) {
    score += 2;
    reasons.push('software_renderer');
  }
  if (behavior?.uaMismatch) {
    score += 2;
    reasons.push('rewritten_user_agent');
  }
  if (behavior?.impossibleWindow) {
    score += 1;
    reasons.push('impossible_window');
  }
  if (behavior?.noPlugins) {
    score += 1;
    reasons.push('no_plugins');
  }
  const teleports = behavior?.teleportClicks ?? 0;
  if (teleports > 0) {
    score += teleports >= 2 ? 2 : 1;
    reasons.push('teleport_clicks');
  }

  return { isAgent: score >= 2, reasons };
}

/**
 * Classifies an incoming event into a unified actor taxonomy across HTTP, JS, and MCP surfaces.
 */
export function classifyActor(payload: IngestPayload): ClassificationResult {
  const reasons: string[] = [];

  // 1. Direct MCP telemetry surface
  if (payload.surface === 'mcp_tool') {
    const clientName = payload.mcpClientName?.trim() || 'MCP-Client';
    reasons.push('mcp_handshake');
    return {
      actorType: 'mcp_client',
      actorName: clientName,
      confidence: 0.99,
      reasons,
    };
  }

  // A signed request names its operator more reliably than any User-Agent, so it is checked first
  const signer = payload.behavior?.signatureAgent;
  if (signer) {
    return {
      actorType: 'browser_agent',
      actorName: signedOperator(signer),
      confidence: 0.9,
      reasons: [`signature_agent:${signer}`],
    };
  }

  const ua = payload.userAgent ?? '';
  const ip = payload.ip ?? '';

  // 2. Match known AI / crawler User-Agent signatures
  for (const sig of BOT_SIGNATURES) {
    if (sig.pattern.test(ua)) {
      reasons.push(`ua:${sig.actorName}`);

      // Basic IP prefix verification when configured (skip check for local dev traffic)
      if (sig.verifiedIpPrefixes && ip && !isPrivateOrLocalIp(ip)) {
        const prefixMatch = sig.verifiedIpPrefixes.some((prefix) => ip.startsWith(prefix));
        if (!prefixMatch) {
          reasons.push('ip_prefix_mismatch');
          return {
            actorType: 'spoofed_or_scraper',
            actorName: `Spoofed-${sig.actorName}`,
            confidence: 0.85,
            reasons,
          };
        }
        reasons.push('ip_prefix_verified');
      }

      return {
        actorType: sig.actorType,
        actorName: sig.actorName,
        confidence: 0.95,
        reasons,
      };
    }
  }

  // 3. Check for browser-use / computer-use agents executing JS
  const agentCheck = scoreBrowserAgentSignals(ua, payload.behavior);
  if (agentCheck.isAgent) {
    return {
      actorType: 'browser_agent',
      actorName: `BrowserAgent(${detectBrowserName(ua)})`,
      confidence: 0.88,
      reasons: agentCheck.reasons,
    };
  }

  // 4. Edge-only requests asking specifically for agent formats (e.g. /llms.txt or text/markdown)
  const path = payload.path ?? '';
  const accept = payload.acceptHeader ?? '';
  // A regular browser asking for HTML is a person opening the file, not an agent reading it
  const browserReadingIt = ua.includes('Mozilla/') && accept.includes('text/html');
  if (
    payload.surface === 'http_edge' &&
    !browserReadingIt &&
    (path === '/llms.txt' || path === '/llms-full.txt' || path.endsWith('.md') || accept.includes('text/markdown'))
  ) {
    reasons.push('agent_readable_surface');
    return {
      actorType: 'ai_user_proxy',
      actorName: 'Unidentified-Agent-Fetcher',
      confidence: 0.78,
      reasons,
    };
  }

  // 5. Default browser human
  if (payload.surface === 'web_js') {
    reasons.push('js_executed_no_automation_flags');
    return {
      actorType: 'human',
      actorName: detectBrowserName(ua),
      confidence: 0.9,
      reasons,
    };
  }

  // Real browsers have sent Sec-Fetch-* on every request since 2023; a browser UA without them is a program posing as one
  const secFetch = payload.behavior?.secFetch;
  if (payload.surface === 'http_edge' && ua.includes('Mozilla/') && secFetch && !secFetch.mode) {
    reasons.push('browser_ua_without_fetch_metadata');
    return { actorType: 'generic_bot', actorName: 'Browser-Impersonator', confidence: 0.8, reasons };
  }

  // 6. A browser User-Agent at the server only. Anything can send one, so it isn't a person until the page script reports in
  if (ua.includes('Mozilla/')) {
    reasons.push('http_browser_ua_pending_js');
    return {
      actorType: 'unconfirmed_browser',
      actorName: detectBrowserName(ua),
      confidence: 0.5,
      reasons,
    };
  }

  reasons.push('unrecognized_non_browser');
  return {
    actorType: 'generic_bot',
    actorName: clientToken(ua),
    confidence: 0.7,
    reasons,
  };
}
