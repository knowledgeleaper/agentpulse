---
id: why-agentpulse
title: Why AgentPulse vs. Matomo
sidebar_position: 2
description: How AgentPulse improves on Matomo and lightweight JS-only trackers in the agentic era.
---

# Why AgentPulse Is Better for the Agentic Age

Matomo was designed in the late-2000s PHP/MySQL era as a full-featured Google Analytics replacement for human browser sessions. Lightweight alternatives like Plausible and Umami modernized the UI and dropped cookies, but remained **browser-JavaScript trackers**.

AgentPulse starts from a different premise: **Edge HTTP, Browser JS, and MCP tool calls are equal first-class surfaces.**

## Side-by-Side Comparison

| Capability | Matomo | Plausible / Umami | AgentPulse |
| :--- | :--- | :--- | :--- |
| **Runtime & Setup** | PHP + MySQL/MariaDB + cron archiving | Elixir/Postgres/ClickHouse or Next.js/Postgres | **Single Node 26 process + embedded SQLite WAL** |
| **Non-JS AI Fetchers** | Requires external Cloudflare/server log pipelines | Missed completely by JS snippet | **First-class Edge helper (`buildEdgeEvent`)** |
| **AI vs. Human Metrics** | Disjointed "no-visit mode" separate tables | Not modeled | **Unified `events` stream + `traceId` merge** |
| **Browser-Use Agents** | Often miscounted as human or blocked | Miscounted as human | **Detected from automation signs, mouse movement and click behaviour** |
| **MCP Server Telemetry** | None | None | **Native `instrumentMcpTool` + `mcp_call` tracking** |
| **AI Analyst Querying** | Dashboard UI / raw SQL exports | API / third-party wrappers | **Built-in Semantic Metric Layer + Stdio MCP** |

## The Core Problem: Siloed vs. Unified Timelines

```mermaid title="An AI fetch and a person's visit, as each tracker sees them"
sequenceDiagram
  autonumber
  participant AI as ChatGPT-User / Perplexity
  participant Human as Human Visitor
  participant Matomo as Traditional JS Tracker
  participant AP as AgentPulse

  AI->>Matomo: GET /pricing (no JS executed)
  Note over Matomo: Blind spot unless external log push is bolted on
  AI->>AP: GET /pricing (Edge event logged)
  Note over AP: Classified as ai_user_proxy + checks for emptyShell / 403

  Human->>AP: GET /pricing (Edge emits traceId)
  Human->>AP: tracker.js fires with traceId + pointerEntropy
  Note over AP: Merged into 1 enriched human event (mergedCount=2)<br/>Correlated with recent AI fetch in 60m window
```

:::note
Keeping Edge fetches and Browser JS in the same `events` table lets AgentPulse detect **temporal AI-to-Human attribution**—for example, surfacing when `ChatGPT-User` fetches `/pricing` right before direct human visits spike on `/pricing`.
:::
