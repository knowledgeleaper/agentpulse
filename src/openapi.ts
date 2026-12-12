// OpenAPI 3.1 for agents and x402scan, which reads x-payment-info on paid operations first
// (https://www.x402scan.com/discovery/spec.md); free operations say security: [] so scanners don't probe them for a 402.
import { SITE_SIGNUP_DESCRIPTION } from './bazaar.ts';
import { SEMANTIC_METRICS } from './metrics.ts';
import { type Plan, PLAN_IDS, type PlanId, pricingSummary } from './plans.ts';

export interface DiscoveryContext { publicUrl: string; plans: Record<PlanId, Plan>; contactEmail?: string; repoUrl?: string }

const x402Price = (plan: Plan) => ({
  price: { mode: 'fixed', currency: 'USD', amount: plan.usd.toFixed(6) },
  protocols: [{ x402: { version: 2, network: 'eip155:8453', asset: 'USDC' } }],
});

const siteIdParam = { name: 'siteId', in: 'query', required: true, schema: { type: 'string' } };
const windowParam = { name: 'windowHours', in: 'query', schema: { type: 'integer', default: 24 } };
const planParam = {
  name: 'plan', in: 'query', schema: { type: 'string', enum: [...PLAN_IDS], default: 'monthly' },
  description: 'Only used when the site has lapsed: reads then answer 402, and paying it renews with this plan (see /api/sites/{siteId}/renew)',
};
// x402scan probes every operation not marked security: [] for a 402. These reads are Bearer-gated, not sold over x402,
// so they are marked [] to be skipped, and the token requirement is stated in the description and the 401 response.
const BEARER_READ: never[] = [];
const BEARER_NOTE = 'Requires Authorization: Bearer <token>, the ap_agent_ token returned when the site was bought (POST /api/sites). Not sold per call over x402.';
const unauthorized = { description: 'Missing or invalid Bearer token' };
const json = (description: string, schema: object = { type: 'object' }) => ({ description, content: { 'application/json': { schema } } });

export function openapi(ctx: DiscoveryContext) {
  const { monthly } = ctx.plans;
  const priceNote = `${pricingSummary(ctx.plans)}; up to 100,000 events a month per site; free 14-day trial at POST /api/trial`;
  return {
    openapi: '3.1.0',
    info: {
      title: 'FetchedBy',
      version: '0.1.0',
      description: `${SITE_SIGNUP_DESCRIPTION} Pricing: ${priceNote}. Agents pay with x402 (USDC on Base). Guide: ${ctx.publicUrl}/llms.txt`,
      ...(ctx.repoUrl ? { license: { name: 'MIT', url: ctx.repoUrl } } : {}),
      contact: { name: 'FetchedBy', url: ctx.publicUrl, ...(ctx.contactEmail ? { email: ctx.contactEmail } : {}) },
      'x-logo': { url: `${ctx.publicUrl}/favicon.ico` },
    },
    servers: [{ url: ctx.publicUrl }],
    components: {
      securitySchemes: {
        bearer: { type: 'http', scheme: 'bearer', description: 'The ap_agent_ token returned when a site is bought' },
        x402: { type: 'apiKey', in: 'header', name: 'PAYMENT-SIGNATURE', description: 'An x402 v2 PaymentPayload, base64' },
      },
    },
    paths: {
      '/api/sites': {
        post: {
          operationId: 'create_site',
          summary: `Create a site and get a site-scoped Bearer token (paid, x402: ${priceNote})`,
          security: [{ x402: [] }, { bearer: [] }],
          'x-payment-info': x402Price(monthly),
          requestBody: {
            required: true,
            content: { 'application/json': { schema: {
              type: 'object', required: ['siteId'],
              properties: {
                siteId: { type: 'string', pattern: '^[a-zA-Z0-9._-]{1,64}$', description: 'Stored in lowercase' },
                name: { type: 'string' },
                domain: { type: 'string' },
                plan: { type: 'string', enum: [...PLAN_IDS], default: 'monthly', description: pricingSummary(ctx.plans) },
              },
            } } },
          },
          responses: {
            201: json('The site, a Bearer token for it, the plan with paidUntil, and the tracker snippet'),
            402: { description: 'Payment Required: x402 v2 requirements in the PAYMENT-REQUIRED header and the body' },
            409: { description: 'That siteId is taken; nothing is charged. The body suggests a free one' },
          },
        },
        get: { operationId: 'list_sites', summary: 'Sites this token can read', security: [{ bearer: [] }], responses: { 200: json('{ sites: [...] }') } },
      },
      '/api/sites/{siteId}/renew': {
        post: {
          operationId: 'renew_site',
          summary: `Extend a site's plan (paid, x402); early renewals stack on the time left`,
          security: [{ x402: [] }],
          'x-payment-info': x402Price(monthly),
          parameters: [{ name: 'siteId', in: 'path', required: true, schema: { type: 'string' }, example: 'my-site' }, { ...planParam, description: 'The plan to buy' }],
          responses: { 200: json('{ siteId, plan, paidUntil }'), 402: { description: 'x402 v2 requirements' }, 404: { description: 'No paid plan on that site' } },
        },
      },
      '/api/overview': {
        get: { operationId: 'overview', summary: 'Traffic by actor type (humans, browser agents, AI fetchers, crawlers, MCP), top pages, AI readiness', security: BEARER_READ, description: BEARER_NOTE,
          parameters: [siteIdParam, windowParam, planParam], responses: { 200: json('The overview report'), 401: unauthorized } },
      },
      '/api/metric/{name}': {
        get: { operationId: 'metric', summary: 'A versioned semantic metric', security: BEARER_READ, description: BEARER_NOTE,
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string', enum: Object.keys(SEMANTIC_METRICS) } }, siteIdParam, windowParam, planParam],
          responses: { 200: json('{ metric, description, windowHours, data }'), 401: unauthorized } },
      },
      '/api/events': {
        get: { operationId: 'events', summary: 'Most recent classified events', security: BEARER_READ, description: BEARER_NOTE,
          parameters: [siteIdParam, { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 200, default: 50 } }, planParam],
          responses: { 200: json('{ siteId, events: [...] }'), 401: unauthorized } },
      },
      '/api/sessions': {
        get: { operationId: 'sessions', summary: 'Recent browser sessions with each journey: pages in order, time on page, human or agent', security: BEARER_READ, description: BEARER_NOTE,
          parameters: [siteIdParam, { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100, default: 20 } }, planParam],
          responses: { 200: json('{ siteId, sessions: [{ sessionId, actorType, started, durationSec, pageviews, steps }] }'), 401: unauthorized } },
      },
      '/api/tokens/rotate': {
        post: { operationId: 'rotateToken', summary: 'Replace the calling token with a new one (shown once); the old token stops working at once', security: BEARER_READ, description: BEARER_NOTE,
          responses: { 201: json('{ token, revoked, note, mcp: { url, header } }'), 401: unauthorized } },
      },
      '/api/tokens': {
        get: { operationId: 'listTokens', summary: 'Your API tokens by last four characters, with created and last-used times', security: BEARER_READ, description: BEARER_NOTE,
          responses: { 200: json('{ tokens: [{ hint, createdAt, lastUsedAt }] }'), 401: unauthorized } },
      },
      '/api/account/email': {
        get: { operationId: 'getRecoveryEmail', summary: "The account's recovery email and whether it is confirmed", security: BEARER_READ, description: BEARER_NOTE,
          responses: { 200: json('{ email, confirmed }'), 401: unauthorized } },
        put: { operationId: 'setRecoveryEmail', summary: 'Set a recovery email for lost tokens and plan reminders; it counts once the owner clicks the emailed confirmation link', security: BEARER_READ, description: BEARER_NOTE,
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email' } } } } } },
          responses: { 202: json('{ message }'), 400: { description: 'Not an email address' }, 401: unauthorized } },
        delete: { operationId: 'removeRecoveryEmail', summary: 'Remove the recovery email', security: BEARER_READ, description: BEARER_NOTE,
          responses: { 200: json('{ removed }'), 401: unauthorized } },
      },
      '/api/account/recover': {
        post: { operationId: 'recoverAccount', summary: 'Email a one-time link (valid an hour) that switches off the old tokens and shows a new one. Same answer whether or not the email is known.', security: [],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email' } } } } } },
          responses: { 202: json('{ message }'), 400: { description: 'Not an email address' } } },
      },
      '/api/ingest': {
        post: { operationId: 'ingest', summary: 'Send events (browser, edge, MCP tool calls); one object or an array. Never charged, even after a plan lapses.', security: [],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['surface', 'eventName'],
            properties: { siteId: { type: 'string' }, surface: { type: 'string', enum: ['web_js', 'http_edge', 'mcp_tool', 'api'] }, eventName: { type: 'string' },
              path: { type: 'string' }, userAgent: { type: 'string' }, statusCode: { type: 'integer' }, mcpClientName: { type: 'string' }, mcpToolName: { type: 'string' },
              mcpSuccess: { type: 'boolean' }, durationMs: { type: 'number' }, props: { type: 'object' } } } } } },
          responses: { 202: json('{ accepted }'), 429: { description: 'Fair-use rate limit for this site; retry after Retry-After seconds' } } },
      },
    },
  };
}
