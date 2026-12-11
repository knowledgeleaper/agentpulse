import type { IncomingMessage } from 'node:http';
import { getBearerToken, getSessionCookieToken } from './auth.ts';
import type { AnalyticsStore } from './db.ts';
import { buildEdgeEvent } from './edge.ts';
import { trackerVersion } from './trackerScript.ts';
import { sourceTag } from './trafficSources.ts';

// AgentPulse measures its own public site. Only content requests are recorded: the beacons the tracker sends
// (/api/ingest), the tracker itself, the API, health checks and the operator's own visits are not, so measuring
// can't feed on itself.
const TRACKED_PATHS = new Set([
  '/', '/demo', '/agents', '/caught', '/buy', '/llms.txt', '/llm.txt', '/openapi.json', '/.well-known/x402', '/agents.json', '/.well-known/agents.json', '/robots.txt',
]);

export const selfSiteId = () => process.env.AGENTPULSE_SELF_SITE?.trim() || 'useagentpulse';

export const isTrackedPath = (path: string) => TRACKED_PATHS.has(path) || path === '/docs' || path.startsWith('/docs/');

const isOperator = (req: IncomingMessage) => Boolean(getSessionCookieToken(req) || getBearerToken(req));

export function clientIp(req: IncomingMessage): string {
  const forwarded = req.headers['cf-connecting-ip'] ?? req.headers['x-forwarded-for'];
  const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  return value ? value.split(',')[0].trim() : req.socket.remoteAddress ?? '';
}

const header = (req: IncomingMessage, name: string) => {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

function externalReferrer(req: IncomingMessage): string | undefined {
  const referrer = header(req, 'referer');
  if (!referrer) return undefined;
  try {
    return new URL(referrer).host === header(req, 'host') ? undefined : referrer;
  } catch {
    return undefined;
  }
}

// Returns the traceId to put in the page so the browser pageview merges with this edge record, or undefined if not recorded
export function recordOwnRequest(store: AnalyticsStore, req: IncomingMessage, path: string, statusCode: number): string | undefined {
  if (req.method !== 'GET' || !isTrackedPath(path) || isOperator(req)) return undefined;
  try {
    const { traceId, payload } = buildEdgeEvent({
      siteId: selfSiteId(),
      method: 'GET',
      path,
      userAgent: header(req, 'user-agent'),
      ip: clientIp(req),
      referrer: externalReferrer(req),
      secFetch: { mode: header(req, 'sec-fetch-mode'), dest: header(req, 'sec-fetch-dest') },
      acceptHeader: header(req, 'accept'),
      signatureAgent: header(req, 'signature-agent'),
      statusCode,
    });
    const tag = sourceTag(req.url);
    store.ingest(tag ? { ...payload, props: { ...payload.props, source_tag: tag } } : payload);
    return traceId;
  } catch (err) {
    console.error(JSON.stringify({ self_tracking_failed: err instanceof Error ? err.message : String(err) }));
    return undefined;
  }
}

export function selfTrackerTags(traceId: string | undefined, publicUrl: string): string {
  const trace = traceId ? `<meta name="agentpulse-trace" content="${traceId}">` : '';
  return `${trace}<script defer src="/tracker.js?v=${trackerVersion}" data-site="${selfSiteId()}" data-endpoint="${publicUrl}/api/ingest"></script>`;
}
