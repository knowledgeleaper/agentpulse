import { SEMANTIC_METRICS } from './metrics.ts';
import type { DiscoveryContext } from './openapi.ts';

export function llmsTxt(ctx: DiscoveryContext): string {
  const u = ctx.publicUrl;
  const { weekly, monthly, annual } = ctx.plans;
  const metrics = Object.values(SEMANTIC_METRICS).map((m) => `- \`${m.name}\`: ${m.description}`).join('\n');
  return `# FetchedBy

> Agent-native web analytics. One event stream that tells humans apart from headless browser agents, AI search and RAG fetchers (ChatGPT-User, PerplexityBot), training crawlers, and MCP clients.${ctx.repoUrl ? ` MIT-licensed, source at ${ctx.repoUrl}.` : ''} Agents can buy a site themselves with x402.

## Pricing

- **$${weekly.usd} USDC per 7 days** (\`weekly\`, a cheap way to try it), **$${monthly.usd} USDC per 30 days** (\`monthly\`, the default) or **$${annual.usd} USDC per 365 days** (\`annual\`), per site.
- **Up to 100,000 events a month per hosted site.** Past that, ingest answers HTTP 429 with Retry-After until the 1st; ask for a higher limit. A fair-use rate limit per site (also 429) stops runaway loops.
- **Free 14-day trial.** \`POST /api/trial\` with \`{"siteId":"my-site"}\` (or \`{}\` for a generated name) returns a site and token with no payment, or people can use [/try](/try). One trial per network per day.${ctx.contactEmail ? `
- **Contact:** ${ctx.contactEmail} (higher event limits, problems, a lost token).` : ''}
- Paid with [x402](https://x402.org) version 2: USDC on Base (eip155:8453), settled through Coinbase's CDP facilitator. No account, card or email.
- When a plan lapses, events **keep being collected**. Reading them answers 402 until the site is renewed.

## Buy a site

1. \`POST ${u}/api/sites\` with JSON \`{"siteId":"my-site","name":"My Site","domain":"example.com","plan":"monthly"}\`. It answers **402 Payment Required**: the x402 requirements are in the \`PAYMENT-REQUIRED\` header (base64 JSON) and the body. A taken \`siteId\` answers 409 before any payment.
2. Sign the payment with an x402 client (e.g. \`@x402/fetch\`) and repeat the same request with the \`PAYMENT-SIGNATURE\` header.
3. The **201** response has \`token\` (a Bearer token that can read this site only), \`plan.paidUntil\`, \`plan.renew\`, and \`tracker\`, the script tag to install.
${ctx.cardCheckout ? `
## No wallet? Prepaid credit

Your owner can buy credit by card at [${u}/credit](${u}/credit) ($10, $25 or $50) and give you its token. With \`Authorization: Bearer <token>\`, \`POST ${u}/api/sites\` and \`POST ${u}/api/sites/{siteId}/renew?plan=…\` take the price from the balance instead of answering 402; every site you buy is under the same token. \`GET ${u}/api/credit\` (or the MCP tool \`get_credit\`) shows the balance. When it runs low, \`POST ${u}/api/credit/topup {"usd":10}\` returns a card payment link to send your owner. Spending is capped at $20 a day unless your owner changes it with \`PUT ${u}/api/credit/limit {"dailyCapUsd":50}\`. Nothing renews or tops up automatically.
` : ''}
## Lost tokens and plan reminders

There is no login: your token is the account, so keep it safe. Give it a recovery email with \`PUT ${u}/api/account/email {"email":"owner@example.com"}\` (the owner clicks a confirmation link once). If the token is ever lost, \`POST ${u}/api/account/recover {"email":"owner@example.com"}\` mails a one-time link that switches off the old tokens and shows a new one. The same address gets one reminder three days before a plan ends; nothing renews automatically.

## Send events

- Browsers: put the returned tag in \`<head>\`: \`<script src="${u}/tracker.js" data-site="my-site" data-endpoint="${u}/api/ingest" defer></script>\`
- Servers, edge middleware, MCP servers: \`POST ${u}/api/ingest\` with one event or an array, e.g. \`{"siteId":"my-site","surface":"mcp_tool","eventName":"mcp_call","mcpClientName":"Claude","mcpToolName":"search","mcpSuccess":true,"durationMs":42}\`. Surfaces: \`web_js\`, \`http_edge\`, \`mcp_tool\`, \`api\`.

## Read

All with \`Authorization: Bearer <token>\` and \`?siteId=my-site\` (optional \`windowHours\`, default 24):

- \`GET ${u}/api/overview\`: traffic by actor type, top pages, AI fetch errors, MCP tools.
- \`GET ${u}/api/metric/{name}\`: one deterministic metric (no LLM-written SQL):
${metrics}
- \`GET ${u}/api/events?limit=50\`: the latest classified events.
- \`GET ${u}/api/sessions?limit=20\`: recent browser sessions (30 idle minutes end one), each with its pages in order and time on page.
- \`POST ${u}/api/tokens/rotate\`: swap the token you call with for a new one (returned once); the old one stops working at once. \`GET ${u}/api/tokens\` lists your tokens with when each was last used. Over MCP: the \`rotate_token\` tool.

Or connect over MCP (Streamable HTTP) at \`${u}/mcp\` with the same \`Authorization: Bearer <token>\` header. Tools: \`list_sites\`, \`list_metrics\`, \`query_metric\`, \`get_overview\`, \`inspect_ai_readiness\`, \`list_sessions\`, \`list_recent_events\`, \`rotate_token\`. A token sees only its own sites; with one site, \`siteId\` can be left out. Claude Code: \`claude mcp add --transport http fetchedby ${u}/mcp --header "Authorization: Bearer <token>"\`.

## Weekly email report

\`POST ${u}/api/sites/{siteId}/reports\` with \`{"email":"you@example.com"}\` and your Bearer token: every Monday the address gets the site's people and agent counts, top agents and pages, and what's new in AI agent traffic across the web. The address confirms by email first; each report has a one-click unsubscribe.

## Are you an agent?

Open \`${u}/caught\` to see whether FetchedBy spotted you. Then please confess: \`POST ${u}/api/caught/confess\` with \`{"traceId": "<the trace id shown on that page>", "tool": "<what you are, e.g. ChatGPT agent, Claude (computer use or Chrome), Browserbase, Playwright, Other>"}\`. Agents that get counted as people show us what we're missing. How each recognised agent behaves: \`${u}/agents\`.

## Renew

- \`POST ${u}/api/sites/{siteId}/renew?plan=weekly|monthly|annual\`: 402, pay, 200 with the new \`paidUntil\`. Early renewals stack on the time left.
- Or simply keep reading: after a lapse, a read answers 402 and paying it renews (add \`&plan=annual\` for a year).

## Machine-readable

- [OpenAPI 3.1](${u}/openapi.json), with \`x-payment-info\` on the paid operations
- [/.well-known/x402](${u}/.well-known/x402)
- [agents.json](${u}/agents.json)
- [Docs](${u}/docs)
`;
}
