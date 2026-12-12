// The x402 Bazaar listing for paid site creation (https://github.com/coinbase/x402/blob/main/specs/extensions/bazaar.md).
// A paid call that settles through CDP's facilitator with this extension catalogues the endpoint in the Bazaar.
export const SITE_SIGNUP_ROUTE = '/api/sites';

export const SITE_SIGNUP_DESCRIPTION =
  'Create an FetchedBy analytics site: agent-native web analytics that separates humans, browser agents, AI ' +
  'fetchers, crawlers and MCP clients. Up to 100,000 events a month: $2/week, $5/30 days or $50/365 days. Returns the site and a ' +
  'Bearer API token scoped to it for /api/overview, /api/metric/* and /api/events. Guide: https://fetchedby.com/llms.txt';

const EXAMPLE = {
  site: { siteId: 'my-docs', name: 'My Docs', domain: 'docs.example.com', hasIngestKey: false },
  token: 'ap_agent_9xQe...',
  plan: { id: 'monthly', paidUntil: '2027-01-07T00:00:00.000Z', renew: 'https://fetchedby.com/api/sites/my-docs/renew' },
  tracker: '<script src="https://fetchedby.com/tracker.js" data-site="my-docs" data-endpoint="https://fetchedby.com/api/ingest" defer></script>',
};

const SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  properties: {
    input: {
      type: 'object',
      properties: {
        type: { type: 'string', const: 'http' },
        method: { type: 'string', enum: ['POST'] },
        bodyType: { type: 'string', enum: ['json'] },
        body: {
          type: 'object',
          properties: {
            siteId: { type: 'string', description: 'Letters, numbers, ".", "_" or "-"; must not exist yet' },
            name: { type: 'string', description: 'Display name (default: siteId)' },
            domain: { type: 'string', description: 'The site\'s hostname, e.g. docs.example.com' },
            plan: { type: 'string', enum: ['weekly', 'monthly', 'annual'], description: 'weekly (7 days), monthly (30 days, default) or annual (365 days)' },
          },
          required: ['siteId'],
        },
        headers: { type: 'object', additionalProperties: { type: 'string' } },
      },
      required: ['type', 'method'],
      additionalProperties: false,
    },
    output: {
      type: 'object',
      properties: { type: { type: 'string' }, example: { type: 'object' } },
      required: ['type'],
    },
  },
  required: ['input'],
};

export function siteSignupBazaar(body: { siteId: string; name?: string; domain?: string | null; plan?: string }) {
  return {
    info: {
      input: { type: 'http', method: 'POST', bodyType: 'json', body },
      output: { type: 'json', example: EXAMPLE },
    },
    schema: SCHEMA,
    routeTemplate: SITE_SIGNUP_ROUTE,
  };
}

export const SITE_RENEWAL_ROUTE = '/api/sites/:siteId/renew';

const RENEWAL_EXAMPLE = { siteId: 'my-docs', plan: 'monthly', paidUntil: '2027-02-06T00:00:00.000Z', settlement: 'settled' };

const RENEWAL_SCHEMA = {
  ...SCHEMA,
  properties: {
    ...SCHEMA.properties,
    input: {
      type: 'object',
      properties: {
        type: { type: 'string', const: 'http' },
        method: { type: 'string', enum: ['POST'] },
        pathParams: {
          type: 'object',
          properties: { siteId: { type: 'string', description: 'A site bought on FetchedBy' } },
          required: ['siteId'],
        },
        queryParams: {
          type: 'object',
          properties: { plan: { type: 'string', enum: ['weekly', 'monthly', 'annual'], description: 'Default monthly' } },
        },
        headers: { type: 'object', additionalProperties: { type: 'string' } },
      },
      required: ['type', 'method'],
      additionalProperties: false,
    },
  },
};

export function siteRenewalBazaar(siteId: string, plan: string) {
  return {
    info: {
      input: { type: 'http', method: 'POST', pathParams: { siteId }, queryParams: { plan } },
      output: { type: 'json', example: RENEWAL_EXAMPLE },
    },
    schema: RENEWAL_SCHEMA,
    routeTemplate: SITE_RENEWAL_ROUTE,
  };
}
