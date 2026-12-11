---
id: intro
title: Overview
sidebar_position: 1
description: Unified analytics for humans, browser agents, AI fetchers, and MCP servers.
---

# AgentPulse Documentation

**AgentPulse** is a web and product analytics platform built for the **agentic web**.

Traditional analytics tools assume every visitor is a human using a JavaScript-enabled browser. Today, your site and docs are simultaneously consumed by five distinct actor types—and your AI coding agents increasingly need to query those metrics directly.

:::tip
Every page in this documentation is public (no login required) and written in Docusaurus-compatible Markdown with live Mermaid diagrams.
:::

## Architecture at a Glance

```mermaid title="How events flow into AgentPulse"
flowchart LR
  subgraph Surfaces["Ingestion Surfaces"]
    EDGE["Edge / Server Middleware<br/>(HTTP status, TTFB, /llms.txt)"]
    JS["Browser SDK (~2 KB)<br/>(Pageviews, Web Vitals, entropy)"]
    MCP["MCP / API Wrapper<br/>(Tool calls, latency, errors)"]
  end

  subgraph Core["AgentPulse Core (Single Node Binary / Docker)"]
    ING["POST /api/ingest"]
    DEDUP["Trace Deduplication<br/>(Edge + JS via traceId)"]
    CLS["Actor Classifier<br/>(Human, Browser Agent, AI Proxy, Crawler, MCP)"]
    DB[("SQLite WAL<br/>(sites, events, users, sessions)")]
  end

  subgraph Consumers["Consumers"]
    UI["Protected Dashboard (/)"]
    SEM["Semantic Metric Layer"]
    AGENTS["Claude Code / Cursor<br/>(Stdio MCP + CI Check)"]
  end

  EDGE --> ING
  JS --> ING
  MCP --> ING
  ING --> DEDUP --> CLS --> DB
  DB --> UI
  DB --> SEM --> AGENTS
```

## Key Capabilities

- **People counted only when the page script runs:** A browser User-Agent alone proves nothing, so server-only browser visits are kept apart as unconfirmed.
- **Multi-Actor Classification:** Separates `human`, `unconfirmed_browser`, `browser_agent`, `ai_user_proxy`, `ai_search_indexer`, `ai_trainer`, `mcp_client`, and `spoofed_or_scraper` in one unified stream.
- **Edge + JS Trace Deduplication:** Merges server-side HTTP fetches and client-side JS pageviews via `traceId` instead of double-counting or hiding AI traffic in a disconnected "no-visit" silo.
- **AI Readiness Diagnostics:** Flags `403`/`429` blocks and empty SPA JS shells (`<div id="root"></div>`) served to AI fetchers.
- **Deterministic Semantic Layer + MCP:** Exposes versioned metrics to coding agents without LLM SQL hallucinations.
- **A public test of the classifier:** [Bot Test & Agent Benchmark](/docs/bot-test) invites bots to get past it and publishes the results.
- **Hosted, with a free trial:** [14 days free](/docs/plans-and-billing), then $5 a month per site.
- **Multi-Site & RBAC Ready:** Manage multiple websites from one instance with optional per-site `x-ingest-key` and `owner`/`analyst`/`viewer` permissions.
