---
id: mcp-and-api
title: MCP Server & Semantic API
sidebar_position: 7
description: Query analytics from Claude Code or Cursor via MCP, and instrument your own MCP servers.
---

# MCP Server & Semantic API

AgentPulse works on **both sides** of the Model Context Protocol (MCP):
1. **AgentPulse as an MCP Server:** Your coding or ops agents query AgentPulse directly over stdio JSON-RPC 2.0.
2. **AgentPulse as MCP Telemetry:** Your own remote MCP servers report tool-call usage, latency, and failures into AgentPulse.

```mermaid title="AgentPulse as an MCP server, and as telemetry for yours"
flowchart LR
  subgraph External["Your Product's MCP Server"]
    TOOL["Tool Handler<br/>(instrumentMcpTool)"]
  end

  subgraph AP["AgentPulse"]
    ING["POST /api/ingest"]
    DB[("SQLite Events")]
    SRV["Stdio MCP Server<br/>(npm run mcp)"]
  end

  subgraph Dev["Developer / Ops Agent"]
    CLAUDE["Claude Code / Cursor"]
  end

  TOOL -- "mcp_call latency & success" --> ING --> DB
  DB --> SRV <-- "JSON-RPC 2.0" --> CLAUDE
```

## Querying AgentPulse from Claude Code or Cursor

**Hosted (or any running server):** connect to the remote MCP endpoint over Streamable HTTP, using the API token for your site:

```bash
claude mcp add --transport http agentpulse https://useagentpulse.com/mcp \
  --header "Authorization: Bearer $AGENTPULSE_TOKEN"
```

For Cursor or Claude Desktop, add a server with URL `https://useagentpulse.com/mcp` and the same `Authorization` header. A token only sees the sites it belongs to; if it has one site, tools don't need a `siteId`. A self-hosted server serves the same endpoint at `/mcp`.

**Self-hosted, local:** start the stdio MCP server against your SQLite database:

```bash
AGENTPULSE_DB=/data/agentpulse.sqlite npm run mcp
```

Exposed MCP tools:
- `list_sites` — Lists all tracked sites and 24h event counts.
- `list_metrics` — Lists all semantic metrics and descriptions.
- `query_metric` — Executes a deterministic metric (`actor_breakdown`, `ai_fetch_error_rate`, `mcp_tool_success_rate`, `human_conversion_rate`).
- `get_overview` — Returns the unified multi-actor report, top pages, and correlations.
- `inspect_ai_readiness` — Surfaces HTTP `403`/`429` blocks, empty JS shells, and AI-to-human correlations.
- `list_recent_events` — Returns recent raw events across Edge, JS, and MCP surfaces.

## Rotating your API token

Tokens don't expire. If one leaks (a committed `.mcp.json`, a shell history, a screenshot), replace it:

```bash
curl -X POST https://useagentpulse.com/api/tokens/rotate -H "Authorization: Bearer $TOKEN"
```

The response has the new token, shown once. The token you called with stops working immediately, so update your MCP configuration straight away. Over MCP, the `rotate_token` tool does the same. Signed in to the dashboard, **New API token** replaces all your tokens at once.

`GET /api/tokens` lists your tokens by their last four characters, with when each was created and last used (to the hour), so you can spot one you no longer use.

## Instrumenting Your Own MCP Server

Wrap any async MCP tool handler with `instrumentMcpTool` from `src/mcp.ts`:

```ts
import { instrumentMcpTool } from './src/mcp.ts';

const result = await instrumentMcpTool(
  {
    endpoint: 'https://useagentpulse.com/api/ingest',
    siteId: 'docs-mcp',
    clientName: 'Claude Desktop',
    toolName: 'search_docs',
  },
  async () => runSearchDocs(query)
);
```

## CI Deploy Guardrails (`check`)

Run `node src/cli.ts check --site my-blog` in CI or post-deploy hooks. It exits with code `1` if `ai_fetch_error_rate` exceeds `10%` and outputs any newly detected `empty_js_shell` warnings.
