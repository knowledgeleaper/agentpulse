---
id: how-it-works
title: How It Works
sidebar_position: 3
description: Deep dive into trace deduplication, actor classification, privacy hashing, and semantic metrics.
---

# How AgentPulse Works

Every incoming event—whether from Edge middleware, `tracker.js`, or an MCP wrapper—flows through three deterministic stages before landing in SQLite.

## 1. Classification & Deduplication Pipeline

```mermaid title="How each event is classified"
flowchart TD
  IN["Incoming Event (Edge, JS, or MCP)"] --> CHECK_KEY{"Site has<br/>ingestKey?"}
  CHECK_KEY -- "Yes & mismatch" --> R401["401 Unauthorized"]
  CHECK_KEY -- "Valid / None" --> CLS["Actor Classifier"]

  CLS --> IS_MCP{"surface == mcp_tool?"}
  IS_MCP -- Yes --> MCP_ACT["actor_type: mcp_client"]
  IS_MCP -- No --> SIGNED{"Signed request?<br/>(Web Bot Auth)"}
  SIGNED -- Yes --> SIGNED_ACT["actor_type: browser_agent<br/>named after its operator"]
  SIGNED -- No --> BOT_UA{"Matches known<br/>AI/Bot UA?"}

  BOT_UA -- Yes --> IP_CHK{"Verified IP<br/>prefix match?"}
  IP_CHK -- Mismatch --> SPOOF["actor_type: spoofed_or_scraper"]
  IP_CHK -- Match / N/A --> BOT_CAT["ai_user_proxy / ai_search_indexer / ai_trainer"]

  BOT_UA -- No --> BEHAV{"Automation signs?<br/>(see below)"}
  BEHAV -- Yes --> BAGENT["actor_type: browser_agent"]
  BEHAV -- No --> JS{"Did the page<br/>script report in?"}
  JS -- Yes --> HUMAN["actor_type: human"]
  JS -- No --> UNCONF["actor_type: unconfirmed_browser"]

  HUMAN --> TRACE{"Existing row with<br/>same siteId + traceId?"}
  TRACE -- Yes --> MERGE["UPDATE row (merged_count + 1,<br/>enrich with JS behavior)"]
  TRACE -- No --> INSERT["INSERT new canonical event"]
```

### Signed agents

Some agents sign each request with [Web Bot Auth](https://datatracker.ietf.org/doc/draft-meunier-webbotauth-httpsig-protocol/) and name their operator in a `Signature-Agent` header. That's checked before anything else, and the visit is named after the operator (Browserbase, Kernel, ChatGPT agent and others) even if the agent drives an ordinary-looking browser. The signature itself isn't verified yet, so treat the name as a claim. See [Bot Test & Agent Benchmark](/docs/bot-test) for how each kind of agent is identified.

### People must run the page script

A browser User-Agent at the server proves nothing: any script can send one, along with every header Chrome sends. So a page view only counts as a person (`human`) once the page script reports in from the browser. Until then, and if it never does, it's an `unconfirmed_browser`. Those are mostly bots; some are people who block scripts. Sites that only send server-side events, with no tracker on the page, will see their browser visitors as unconfirmed.

### Automation signs

The page script reports simple yes/no observations, never raw fingerprints, and the server weighs them. They fall into three groups:

- **Automation flags:** what browsers expose when a program controls them, such as `navigator.webdriver`.
- **Environment:** signs of a headless or disguised browser, such as graphics or window details a real desktop browser wouldn't have, or a User-Agent that disagrees with the browser's own version report.
- **Behaviour:** how the mouse moves and how clicks happen, measured over the whole visit.
- **Network:** whether the request comes from a cloud or hosting network, where hosted browsers run. On its own this never makes a visitor an agent, because VPNs and cloud desktops put real people there too.

The open-source classifier covers the automation flags and the basic headless checks. The hosted service adds the environment and behaviour scoring, which changes as we find new evasions; which signs count, and by how much, isn't published.

The first page view is classified as the page loads, before anyone has moved the mouse. When the visitor leaves, the page script reports the mouse and click signs; if they show automation, that view is recounted as an agent. A view is never recounted the other way.

A real browser driven by an agent, such as a computer-use agent working in someone's own Chrome, has none of the environment signs; only how it moves and clicks can give it away.

## 2. Privacy-Preserving Actor IDs

AgentPulse is **cookieless by default**. When no explicit `actorId` is provided, `computeActorId` generates a 16-character SHA-256 prefix from:

```text
SHA256(YYYY-MM-DD | siteId | ip | userAgent | mcpClientName | AGENTPULSE_SALT)
```

- Including `YYYY-MM-DD` rotates visitor hashes daily without cookies or `localStorage`.
- Including `siteId` ensures the same person visiting two of your websites gets two independent hashes (zero cross-site tracking).

### Where requests come from

The IP address is used while a request is handled and is never stored. When the IP lookup is turned on (`AGENTPULSE_IPDB=dbip`), each event also stores what the address says about its network:

| Column | Example | Meaning |
|---|---|---|
| `country` | `GB` | Country the address is registered to (two-letter code) |
| `asn` | `16509` | The network's autonomous system number |
| `network` | `Amazon.com, Inc.` | The network's owner: a company, never a person |
| `data_centre` | `1` | The network is a cloud or hosting provider, so the visitor is a server or a hosted browser |

Privacy relays such as iCloud Private Relay and Cloudflare WARP run on networks that are deliberately not counted as data centres, because real people use them.

The lookup uses [IP Geolocation by DB-IP](https://db-ip.com), whose free Lite databases are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The server downloads them once a month (about 12 MB) into an `ipdb` folder next to the database. It's off by default, so a self-hosted install makes no outside requests unless you turn it on.

## 3. AI Readiness Diagnostics

When an Edge collector passes an HTML sample or status code, AgentPulse automatically checks for two common causes of invisible AI search traffic:
1. **Blocked / Rate-Limited Fetches:** Status `>= 400` (`403` Cloudflare WAF blocks, `429` rate limits) on `ai_user_proxy` or `ai_search_indexer` actors.
2. **Empty JS Shells (`detectEmptyShell`):** HTML pages containing `<div id="root">`, `app`, or `__next` with `<120` characters of readable text after stripping `<script>` and `<style>` tags—meaning non-JS AI fetchers saw a blank page.

## 4. Deterministic Semantic Metric Layer

Rather than letting LLMs write arbitrary SQL over raw tables (which often double-counts merged events or forgets bot filters), AgentPulse exposes a versioned metric registry (`SEMANTIC_METRICS`):

| Metric Name | What It Computes |
| :--- | :--- |
| `actor_breakdown` | Event counts, unique actors, and egress bytes grouped by `actor_type`. |
| `ai_fetch_error_rate` | Share of `ai_user_proxy` and `ai_search_indexer` requests returning `status >= 400`. |
| `mcp_tool_success_rate` | Call volume, success ratio, and average latency (`ms`) per MCP tool. |
| `human_conversion_rate` | Ratio of unique `human` actors triggering `conversion`, `signup`, or `purchase`. |
