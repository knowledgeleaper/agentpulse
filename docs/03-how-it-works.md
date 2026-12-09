---
id: how-it-works
title: How It Works
sidebar_position: 3
description: Deep dive into trace deduplication, actor classification, privacy hashing, and semantic metrics.
---

# How AgentPulse Works

Every incoming event—whether from Edge middleware, `tracker.js`, or an MCP wrapper—flows through three deterministic stages before landing in SQLite.

## 1. Classification & Deduplication Pipeline

```mermaid
flowchart TD
  IN["Incoming Event (Edge, JS, or MCP)"] --> CHECK_KEY{"Site has<br/>ingestKey?"}
  CHECK_KEY -- "Yes & mismatch" --> R401["401 Unauthorized"]
  CHECK_KEY -- "Valid / None" --> CLS["Actor Classifier"]

  CLS --> IS_MCP{"surface == mcp_tool?"}
  IS_MCP -- Yes --> MCP_ACT["actor_type: mcp_client"]
  IS_MCP -- No --> BOT_UA{"Matches known<br/>AI/Bot UA?"}

  BOT_UA -- Yes --> IP_CHK{"Verified IP<br/>prefix match?"}
  IP_CHK -- Mismatch --> SPOOF["actor_type: spoofed_or_scraper"]
  IP_CHK -- Match / N/A --> BOT_CAT["ai_user_proxy / ai_search_indexer / ai_trainer"]

  BOT_UA -- No --> BEHAV{"webdriver, headless,<br/>or low pointerEntropy?"}
  BEHAV -- Yes --> BAGENT["actor_type: browser_agent"]
  BEHAV -- No --> HUMAN["actor_type: human"]

  HUMAN --> TRACE{"Existing row with<br/>same siteId + traceId?"}
  TRACE -- Yes --> MERGE["UPDATE row (merged_count + 1,<br/>enrich with JS behavior)"]
  TRACE -- No --> INSERT["INSERT new canonical event"]
```

## 2. Privacy-Preserving Actor IDs

AgentPulse is **cookieless by default**. When no explicit `actorId` is provided, `computeActorId` generates a 16-character SHA-256 prefix from:

```text
SHA256(YYYY-MM-DD | siteId | ip | userAgent | mcpClientName | AGENTPULSE_SALT)
```

- Including `YYYY-MM-DD` rotates visitor hashes daily without cookies or `localStorage`.
- Including `siteId` ensures the same person visiting two of your websites gets two independent hashes (zero cross-site tracking).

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
