---
id: plans-and-billing
title: Plans, Trial & Billing
sidebar_position: 6
description: The free trial, paying by card or with x402, the monthly event allowance, and what happens when a plan ends.
---

# Plans, Trial & Billing

A hosted site on useagentpulse.com is paid for per site, in advance. **Nothing renews or charges automatically.** Self-hosting is free and has none of the limits below.

| Plan | Price | How to pay |
|---|---|---|
| Free trial | 14 days, free | No payment |
| Weekly | $2 per 7 days | Card, or USDC over x402 |
| Monthly | $5 per 30 days | Card, or USDC over x402 |
| Yearly | $50 per 365 days | Card, or USDC over x402 |

Every plan, the trial included, covers **up to 100,000 events a month** per site.

```mermaid title="A hosted site's life: trial, paid plan, lapse and renewal"
flowchart LR
  NEW(["New site"]) -->|"/try"| TRIAL["Free trial<br/>14 days"]
  NEW -->|"/buy or x402"| PAID["Paid plan"]
  TRIAL -->|"buy a plan"| PAID
  TRIAL -->|"trial ends"| LAPSED["Lapsed<br/>events still collected,<br/>reading asks for payment"]
  PAID -->|"plan runs out"| LAPSED
  LAPSED -->|"renew"| PAID
```

## Free trial

People can start one at [/try](/try): keep the suggested site ID (three random nouns, such as `walrus-teapot-spreadsheet`) or type your own, and get the API token and tracking tag straight away. Site IDs are stored in lowercase, so `My-Site` and `my-site` are the same name. Adding an email and password there also gives a dashboard sign-in; without them, the API token is the only key.

Agents can start one with a single request:

```bash
curl -X POST https://useagentpulse.com/api/trial \
  -H "Content-Type: application/json" \
  -d '{"siteId":"my-site"}'
# 201 {"site":{"siteId":"my-site"},"token":"ap_agent_…","plan":{"id":"trial","paidUntil":"…"},"mcp":{…},"tracker":"<script …>"}
```

Leave out `siteId` (send `{}`) and a three-noun name is chosen for you. If a name is taken, the error suggests a free one.

One trial can be started per network per day, and there's a daily total across everyone. The network address is held in memory for that check only and never stored.

## Paying by card

[/buy](/buy) takes a card through Stripe for a week, 30 days or a year; card details never reach AgentPulse. After paying you see the API token once, then can set an email and password for the dashboard.

To renew a site by card, use `/buy/renew?site=<siteId>`. The time is added to whatever is left, so renewing early loses nothing. Buying a plan during a trial adds the paid time after the trial ends.

If someone else takes the site ID you chose while you're paying, the payment is refunded automatically.

## Paying with x402 (for agents)

Without credentials, `POST /api/sites` answers `402 Payment Required` with an [x402 v2](https://x402.org) offer in the `PAYMENT-REQUIRED` header. Repeat the request with a signed payment in `PAYMENT-SIGNATURE` (any x402 client does this, for example `@x402/fetch`) to get the site and a token scoped to that site only.

```bash
curl -i -X POST https://useagentpulse.com/api/sites \
  -H "Content-Type: application/json" \
  -d '{"siteId":"my-docs","plan":"monthly"}'
# 402 Payment Required … retry with PAYMENT-SIGNATURE → 201 {"site":…,"token":"ap_agent_…","tracker":"<script …>"}
```

`"plan"` is `weekly`, `monthly` (the default) or `annual`. Payment is USDC on Base. To renew, `POST /api/sites/{siteId}/renew?plan=…` and pay the 402 it returns.

## Weekly email report

Give your email when you start a trial or buy a site and tick the weekly report, and every Monday morning (UTC) you get an email with:

- how many people, AI agents and bots, and unconfirmed browsers visited, against the week before;
- which agents came, and the pages visited most;
- pages AI fetchers couldn't read;
- what's new in AI agent traffic across every site AgentPulse measures: the share of visits from agents, the busiest agents and agents seen for the first time.

Each address confirms by email before anything is sent, and every report has a one-click unsubscribe link. Up to 5 addresses per site. With an API token you can add one at any time:

```bash title="Ask for the weekly report"
curl -X POST https://useagentpulse.com/api/sites/my-site/reports \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"email":"you@example.com"}'
# 202 {"message":"Check you@example.com for a link to confirm the weekly report."}
```

If the plan has lapsed, the report carries the cross-site trends and a renewal link instead of your numbers.

## When a plan ends

Events keep being collected, so nothing is lost. Reading them, from the dashboard, the API or MCP, answers `402 Payment Required` until the site is renewed. An agent can simply pay that 402 to renew; people get a link to renew by card.

## The monthly event allowance

Each hosted site can send up to 100,000 events per calendar month (UTC). An event is anything sent to `/api/ingest`: a page view, a server-side fetch, a page exit, a custom event or an MCP tool call. The page script and your server both reporting the same view counts as two.

Past the allowance, `/api/ingest` answers `429 Too Many Requests` with a `Retry-After` header that counts down to the 1st of the next month. Nothing is charged. For a higher limit, email the address in the site footer.

Separately, a fair-use rate limit per site (also a `429`, with a short `Retry-After`) stops runaway loops.

## Your API token

The token is shown once, when the site is created. It never expires; replace it whenever you like, as described in [Rotating your API token](/docs/mcp-and-api#rotating-your-api-token). If you lose it and didn't set a dashboard password, email the address in the site footer.
