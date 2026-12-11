---
id: setup-tracking
title: Adding Sites & Tracking
sidebar_position: 4
description: How to register websites, install the head script, correlate Edge requests, and send custom events.
---

# Adding Sites & Setting Up Tracking

AgentPulse supports multiple independent websites out of the box, isolated by `siteId`.

## Step 1: Register a Site

- **Dashboard UI:** Sign in at `/` and click **`+ Add Site`** in the header.
- **API:** `POST /api/sites` with an owner session cookie or `Bearer` token:

```bash
curl -X POST https://useagentpulse.com/api/sites \
  -H "Authorization: Bearer $AGENTPULSE_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"siteId":"my-blog","name":"My Blog","domain":"blog.example.com","ingestKey":"optional-key"}'
```

- **Agents, paying with x402:** without credentials, `POST /api/sites` answers `402 Payment Required` with an [x402 v2](https://x402.org) offer in the `PAYMENT-REQUIRED` header: **$1.33 USDC per 7 days** (`"plan":"weekly"`), **$5 per 30 days** (default) or **$50 per 365 days** (`"plan":"annual"`), USDC on Base, **up to 100,000 events a month** (past that, ingest answers 429 until the 1st). A **free 14-day trial** needs no payment: `POST /api/trial` with `{"siteId":"my-site"}`, or the form at `/try`. When a plan lapses, events keep being collected; reads answer 402 until you renew with `POST /api/sites/{siteId}/renew?plan=weekly|monthly|annual` (or just pay that 402). Repeat the request with a signed payment in `PAYMENT-SIGNATURE` (any x402 client does this, e.g. `@x402/fetch`) to get the site and a `Bearer` token scoped to that site only:

```bash
curl -i -X POST https://useagentpulse.com/api/sites \
  -H "Content-Type: application/json" \
  -d '{"siteId":"my-docs","name":"My Docs","domain":"docs.example.com","plan":"monthly"}'
# HTTP/1.1 402 Payment Required ... then retry with PAYMENT-SIGNATURE → 201 {"site":…,"token":"ap_agent_…","tracker":"<script …>"}
```

- **Zero-config auto-registration:** If a site does not have an `ingestKey`, sending any event with `siteId: "my-blog"` automatically registers it in the `sites` table.

## Step 2: Add the Script to `<head>`

Place this in the `<head>` of your site to track human visits, Web Vitals duration, custom events, and browser-use agent signals:

```html
<script
  defer
  src="https://useagentpulse.com/tracker.js"
  data-site="my-blog"
  data-endpoint="https://useagentpulse.com/api/ingest"
></script>
```

:::tip
If you configured an `ingestKey` on that site, append `?key=your-ingest-key` to `data-endpoint` (for example, `https://useagentpulse.com/api/ingest?key=your-ingest-key`).
:::

Send custom conversion or product events anywhere in your frontend JavaScript:

```js
window.agentpulse?.track('signup', { plan: 'pro' });
```

### Sessions

The script groups each visitor's pageviews into a **session**. A random ID is kept in `localStorage` on your own domain, shared across tabs. No cookies are used, and a session ends after 30 idle minutes. Single-page-app route changes (`history.pushState`, back/forward) count as pageviews, and a `page_exit` event records time on each page.

- `GET /api/sessions?siteId=my-blog`: recent sessions, each with its pages in order and time on page
- `GET /api/metric/session_summary?siteId=my-blog`: sessions, pages per session, bounce rate, duration and entry/exit pages, by actor type
- MCP tool `list_sessions`

To store nothing in the browser (e.g. before consent), add `data-sessions="off"` to the script tag. Pageviews are still counted, without session grouping.

## Step 3: Add Edge Middleware for AI Fetchers (Recommended)

Because `ChatGPT-User`, `Claude-User`, and `PerplexityBot` do not run `<script>` tags, forward HTTP requests from your server or Cloudflare Worker using `buildEdgeEvent`:

```mermaid
sequenceDiagram
  participant Visitor as Visitor / AI Fetcher
  participant Edge as Your Server / Edge Worker
  participant AP as AgentPulse (/api/ingest)

  Visitor->>Edge: GET /pricing
  Edge->>AP: POST http_edge event (traceId=abc, statusCode=200, htmlBodySample)
  Edge-->>Visitor: HTML with <meta name="agentpulse-trace" content="abc">
  alt Visitor runs JavaScript (Human or Browser Agent)
    Visitor->>AP: tracker.js sends web_js event (traceId=abc, pointerEntropy)
    Note over AP: Same traceId -> merged into 1 row!
  else Visitor is Non-JS AI Fetcher
    Note over AP: Remains recorded as ai_user_proxy / ai_search_indexer
  end
```

In Node / Next.js / Edge middleware:

```ts
import { buildEdgeEvent } from './src/edge.ts';

const { traceId, payload } = buildEdgeEvent({
  siteId: 'my-blog',
  method: req.method,
  path: url.pathname,
  userAgent: req.headers.get('user-agent') ?? undefined,
  ip: req.headers.get('cf-connecting-ip') ?? undefined,
  statusCode: 200,
  htmlBodySample: html,
  // Lets AgentPulse spot programs that send a browser user agent but not the headers real browsers send
  secFetch: { mode: req.headers.get('sec-fetch-mode') ?? undefined, dest: req.headers.get('sec-fetch-dest') ?? undefined },
});

// Inject <meta name="agentpulse-trace" content="${traceId}"> into <head>
```

Passing `secFetch` is recommended. Every current browser sends `Sec-Fetch-Mode` and `Sec-Fetch-Dest`; a request with a browser user agent and neither is counted as a bot (`Browser-Impersonator`) instead of a person. Very old browsers (Safari before 16.4) don't send them and would be miscounted the same way.
