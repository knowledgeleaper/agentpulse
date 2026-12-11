// /.well-known/x402 in x402scan's format ({version: 1, resources}) with the IETF draft manifest's fields alongside
// (draft-hawkins-x402-dns-discovery), and Wildcard's agents.json 0.1.0 as flows over /openapi.json.
import { SITE_SIGNUP_DESCRIPTION } from './bazaar.ts';
import type { DiscoveryContext } from './openapi.ts';
import { pricingSummary } from './plans.ts';

const guidance = (ctx: DiscoveryContext) => [
  `1. Buy a site: POST /api/sites {"siteId":"my-site","plan":"weekly"|"monthly"|"annual"} answers 402 (x402 v2, USDC on Base: ` +
    `${pricingSummary(ctx.plans)}). Pay and repeat it with PAYMENT-SIGNATURE; the 201 has a Bearer token scoped to the site.`,
  '2. Install: put the returned <script> tracker in the site\'s <head>, and/or POST events to /api/ingest (edge logs, MCP tool calls). Up to 100,000 events a month per site.',
  '3. Read: GET /api/overview, /api/metric/{name}, /api/events with ?siteId= and the Bearer token.',
  '4. Renew: POST /api/sites/{siteId}/renew?plan=. After a lapse, reads answer 402 and paying it renews; ingest never stops.',
];

export function wellKnownX402(ctx: DiscoveryContext) {
  return {
    version: 1,
    resources: [`${ctx.publicUrl}/api/sites`],
    instructions: guidance(ctx),
    x402Version: 2,
    kind: 'resource-server',
    name: 'AgentPulse',
    description: SITE_SIGNUP_DESCRIPTION,
    routeTemplates: ['/api/sites', '/api/sites/:siteId/renew'],
    accepts: [{ scheme: 'exact', network: 'eip155:8453', asset: 'USDC' }],
    docs: `${ctx.publicUrl}/llms.txt`,
    openapi: `${ctx.publicUrl}/openapi.json`,
    ...(ctx.contactEmail ? { contact: ctx.contactEmail } : {}),
  };
}

export function agentsJson(ctx: DiscoveryContext) {
  const action = (operationId: string) => ({ id: `${operationId}_action`, sourceId: 'agentpulse', operationId });
  const flow = (id: string, title: string, description: string, operations: string[]) => ({
    id, title, description, actions: operations.map(action), links: [],
    fields: { parameters: [], requestBody: {}, responses: { success: { type: 'object' } } },
  });
  return {
    agentsJson: '0.1.0',
    info: { title: 'AgentPulse', version: '0.1.0', description: SITE_SIGNUP_DESCRIPTION },
    sources: [{ id: 'agentpulse', path: `${ctx.publicUrl}/openapi.json`, description: 'The API, with x402 payment on site creation and renewal' }],
    mcp: { url: `${ctx.publicUrl}/mcp`, transport: 'streamable-http', auth: 'Bearer token from POST /api/sites' },
    overrides: [],
    flows: [
      flow('buy_site', `Buy an analytics site ($${ctx.plans.weekly.usd}/week, $${ctx.plans.monthly.usd}/month or $${ctx.plans.annual.usd}/year)`,
        'Answers HTTP 402 first with x402 v2 requirements (USDC on Base); pay and repeat it with PAYMENT-SIGNATURE. Returns a site-scoped Bearer token and the tracker snippet.',
        ['create_site']),
      flow('send_events', 'Send events', 'Edge HTTP logs, server-side events and MCP tool calls for a site. Up to 100,000 a month per site, never charged per event.', ['ingest']),
      flow('read_traffic', 'Who visited: humans vs agents', 'The overview by actor type, then any semantic metric, session journeys, then raw events.', ['overview', 'metric', 'sessions', 'events']),
      flow('renew_site', 'Renew a site', 'Extend the plan; answers 402 first. Early renewals stack.', ['renew_site']),
    ],
  };
}

export const robotsTxt = (ctx: DiscoveryContext) =>
  `User-agent: *\nAllow: /\nDisallow: /api/\n\n# For agents: ${ctx.publicUrl}/llms.txt\n# OpenAPI: ${ctx.publicUrl}/openapi.json\n`;
