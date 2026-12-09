# AgentPulse (v0.1.0)

**MIT-licensed, agent-native web and product analytics.** ([useagentpulse.com](https://useagentpulse.com))

AgentPulse unifies telemetry from **human browsers**, **headless computer-use browser agents**, **AI search/RAG fetchers**, **training crawlers**, and **MCP servers** into a single SQLite-backed event stream—without external dependencies or `npm install`.

## Why AgentPulse?

Traditional trackers like Matomo treat browser JavaScript as the primary truth and bolt server-log AI tracking onto disconnected "no-visit" dashboards. AgentPulse treats Edge HTTP, Browser JS, and MCP tool calls as first-class surfaces:

- **Edge + JS Trace Deduplication:** Correlates Edge HTML fetches with Browser JS pageviews via `traceId` so human visits are enriched instead of double-counted, while non-JS AI fetches (`ChatGPT-User`, `PerplexityBot`, `/llms.txt`) are captured automatically.
- **Multi-Actor Classification:** Separates `human`, `browser_agent` (Playwright/Operator/webdriver + low pointer entropy), `ai_user_proxy`, `ai_search_indexer`, `ai_trainer`, `mcp_client`, and `spoofed_or_scraper` (UA vs IP prefix mismatch).
- **AI Readiness Diagnostics:** Flags HTTP `403/429` errors and unhydrated SPA shells (`emptyShell`) served to AI fetchers.
- **Deterministic Semantic Layer + Native MCP Server:** Query versioned metrics (`actor_breakdown`, `ai_fetch_error_rate`, `mcp_tool_success_rate`, `human_conversion_rate`) over HTTP or stdio MCP without LLM SQL hallucinations.

## Quickstart (Node >= 24)

```bash
# Run tests
npm test

# Seed sample multi-actor events into ./data/agentpulse.sqlite
node src/cli.ts seed

# Start dashboard + ingestion server on http://localhost:4310
npm start

# Start stdio MCP server for Claude Code / Cursor / Claude Desktop
npm run mcp
```

## Authentication & Permissions

- **First boot:** Visit `/login` to create your initial `owner` account, or set `AGENTPULSE_ADMIN_EMAIL` + `AGENTPULSE_ADMIN_PASSWORD` in `.env` to bootstrap automatically on startup.
- **Public vs. protected routes:** `/tracker.js`, `POST /api/ingest` (optionally gated per-site by `x-ingest-key`), `/health`, and `/login` are public. `/`, `/api/sites`, `/api/overview`, `/api/metric/*`, `/api/events`, and `/api/users` require an authenticated session cookie or `Authorization: Bearer <AGENTPULSE_API_TOKEN>`.
- **x402 agent sign-up:** an unauthenticated `POST /api/sites` returns an x402 v2 `402`: $1.33 USDC per 7 days (`"plan":"weekly"`), $5 per 30 days (default) or $50 per 365 days (`"plan":"annual"`), unlimited events, USDC on Base settled through Coinbase CDP's facilitator. Paying creates the site and a Bearer token scoped to it. A lapsed site keeps collecting; its reads answer 402 until renewed (`POST /api/sites/{siteId}/renew`). Agents find all this at `/llms.txt`, `/openapi.json`, `/.well-known/x402` and `/agents.json`. Needs `COINBASE_CDP_API_KEY_NAME` + `COINBASE_CDP_PRIVATE_KEY` (a CDP Secret API key, Ed25519) in `.env`.
- **Per-site RBAC:** Owners can create sites and users (`/api/users`) with `owner`, `analyst`, or `viewer` per-site memberships.

## Deploying to `kld3000` (Docker + ZFS)

```bash
# 1. On kld3000, prepare the ZFS data directory (owned by container uid 1000)
sudo mkdir -p /mnt/dpool/agentpulse
sudo chown 1000:1000 /mnt/dpool/agentpulse

# 2. Copy repo to kld3000 (e.g. /mnt/dpool/code/agentpulse), create .env from .env.example
cp .env.example .env
# Edit .env with your AGENTPULSE_SALT, admin credentials, and AGENTPULSE_SECURE_COOKIES

# 3. Build and start (binds to 127.0.0.1:4310 for cloudflared / Tailscale)
docker compose up -d --build
```

## License & Donations

AgentPulse is released under the **MIT License** (see [LICENSE](./LICENSE)). You are free to use, modify, self-host, or build commercial products on it, and you can support it through [GitHub Sponsors](https://github.com/sponsors/knowledgeleaper) or a hosted plan at [useagentpulse.com](https://useagentpulse.com).
