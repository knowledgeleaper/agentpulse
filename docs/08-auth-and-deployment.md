---
id: deployment
title: Auth, Permissions & Deployment
sidebar_position: 8
description: Session login, per-site RBAC, Bearer tokens, and Docker deployment on a colo server.
---

# Auth, Permissions & Deployment

## Authentication & Route Security

FetchedBy separates **public collection endpoints** from **authenticated analytics endpoints**:

| Route | Auth Required | Purpose |
| :--- | :--- | :--- |
| `GET /docs`, `GET /docs/:slug` | Public | Documentation portal |
| `GET /tracker.js`, `GET /health` | Public | Client script & Docker healthcheck |
| `POST /api/ingest` | Optional `x-ingest-key` / `?key=` | Event ingestion from browsers, Edge, and MCP |
| `GET /login`, `/api/auth/*` | Public | First-time owner setup, login, logout |
| `GET /`, `/api/overview`, `/api/metric/*`, `/api/events` | Session cookie or `Bearer` token | Dashboard & queries (checked against `site_memberships`) |
| `GET/POST/DELETE /api/sites`, `/api/users` | `owner` role | Site & user management |
| `POST /api/sites` (no credentials) | x402 payment (`PAYMENT-SIGNATURE`) | Agent self-sign-up: new site + site-scoped token ($2/7 days, $5/30 days, $50/365 days) |
| `POST /api/sites/{siteId}/renew` | x402 payment | Extend a paid site's plan |
| `GET /llms.txt`, `/openapi.json`, `/.well-known/x402`, `/agents.json`, `/robots.txt` | Public | Agent discovery |

Passwords are hashed with Node's built-in `scrypt` (`16`-byte random salt, constant-time `timingSafeEqual`), and sessions use `HttpOnly; SameSite=Lax` cookies (`Secure` enabled automatically behind HTTPS or when `AGENTPULSE_SECURE_COOKIES=true`).

## Deploying with Docker + ZFS + Cloudflared

```mermaid title="A self-hosted deployment"
flowchart TD
  WEB["Tracked Websites<br/>(tracker.js + Edge Middleware)"] -->|"HTTPS"| CF["Cloudflare Tunnel (cloudflared)<br/>or Tailscale"]
  ADMIN["Admin Browser"] -->|"HTTPS / Tailscale"| CF
  CF -->|"127.0.0.1:4310"| CONT["Docker Container<br/>(agentpulse / node:26-alpine)"]
  CONT -->|"Read / Write WAL"| ZFS[("/mnt/dpool/agentpulse<br/>(ZFS Persistent Volume)")]
```

1. Prepare persistent storage on the host (container runs as non-root `uid 1000`):
   ```bash
   sudo mkdir -p /mnt/dpool/agentpulse
   sudo chown 1000:1000 /mnt/dpool/agentpulse
   ```
2. Configure `.env` from `.env.example` (`AGENTPULSE_SALT`, optional `AGENTPULSE_ADMIN_EMAIL` / `AGENTPULSE_ADMIN_PASSWORD`, and `AGENTPULSE_API_TOKEN`).
3. Start the container:
   ```bash
   docker compose up -d --build
   ```
4. Point your `cloudflared` tunnel (or Tailscale reverse proxy) to `http://127.0.0.1:4310`.

## Settings

Set these in `.env`; `compose.yml` passes each one to the container. Only `AGENTPULSE_SALT` is required.

| Setting | Default | What it does |
|---|---|---|
| `AGENTPULSE_SALT` | none (required) | Secret mixed into the daily visitor hash. Use 32+ random hex characters |
| `AGENTPULSE_ADMIN_EMAIL`, `AGENTPULSE_ADMIN_PASSWORD` | empty | Creates the owner account on first start |
| `AGENTPULSE_API_TOKEN` | empty | A fixed owner token for scripts and MCP |
| `AGENTPULSE_PUBLIC_URL` | `https://fetchedby.com` | The address used in links, tracking tags and payment offers |
| `AGENTPULSE_SELF_SITE` | `useagentpulse` | The site ID the server records its own pages under |
| `AGENTPULSE_CONTACT_EMAIL` | empty | Shown in the footer, `llms.txt`, the OpenAPI spec and over-limit messages |
| `AGENTPULSE_REPO_URL` | empty | Link to the source; open-source claims only appear when set |
| `AGENTPULSE_SECURE_COOKIES` | `true` | Marks session cookies `Secure` |
| `AGENTPULSE_IPDB` | `off` | `dbip` stores country, network and a data-centre flag per event (see [How it works](/docs/how-it-works)). Downloads DB-IP Lite, about 12 MB a month |
| `AGENTPULSE_IPDB_DIR` | `ipdb` next to the database | Where those files are kept |
| `AGENTPULSE_INGEST_RATE_PER_SEC`, `AGENTPULSE_INGEST_BURST` | `200`, `2000` | Fair-use rate limit per site |
| `AGENTPULSE_MONTHLY_EVENTS` | `100000` | Events a hosted site may send per month. Your own sites are never capped |
| `AGENTPULSE_TRIALS_PER_DAY` | `50` | Free trials that can start per day across everyone |
| `AGENTPULSE_SES_REGION`, `AGENTPULSE_SES_ACCESS_KEY_ID`, `AGENTPULSE_SES_SECRET_ACCESS_KEY` | empty | Amazon SES credentials for the weekly email report. The report is offered only when these and `AGENTPULSE_MAIL_FROM` are set |
| `AGENTPULSE_MAIL_FROM` | empty | The sender, e.g. `FetchedBy <reports@example.com>`; its domain must be verified in SES |
| `AGENTPULSE_NOTIFY_EMAIL` | empty | Where to email the operator about each free trial, new site, renewal and credit purchase. Needs the SES settings above |
| `AGENTPULSE_REPORT_NOTE_FILE` | empty | A text file whose contents go into every weekly report under the cross-site trends; edit it without a restart |
| `X402_PAY_TO`, `X402_NETWORK`, `X402_FACILITATOR_URL`, `CDP_API_KEY_ID`, `CDP_API_KEY_SECRET` | empty | Selling hosted sites to agents with x402. Leave empty to sell nothing |
| `X402_WEEKLY_USD`, `X402_MONTHLY_USD`, `X402_ANNUAL_USD` | `2`, `5`, `50` | Plan prices, for card and x402 alike |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | empty | Selling by card at `/buy`. The webhook goes to `/api/stripe/webhook`, on your own account (not connected accounts), for `checkout.session.completed` and `checkout.session.async_payment_succeeded` |

A server offers free trials only when it sells hosted sites (x402 or card is configured), so a private install never hands out sites to strangers.

## Hosted-only detection

The open-source classifier runs the automation-flag and headless checks. The hosted service loads extra checks at startup from a private module at `private/signs.ts`, which exports `signs`, a list of extra automation checks. Mount it into the container with a `compose.override.yml`:

```yaml title="compose.override.yml"
services:
  agentpulse:
    volumes:
      - ./private:/app/private:ro
```

The log line `Automation checks: open + N hosted` confirms how many loaded. Without the module, `open only` is shown and everything else works the same.

## Operator commands

Run inside the container (`docker compose exec agentpulse …`):

```bash
# Raise one hosted site's monthly event limit
node src/cli.ts set-limit --site <siteId> --events 500000

# Add a run to "Our own attempts" on the bot test page
node src/cli.ts self-test --trace <trace id> --tool "Playwright" --note "Default settings"
```

## Behind Cloudflare

`/tracker.js` is served with a five-minute cache, but Cloudflare's default **Browser Cache TTL** overrides it with four hours, so a new tracker can take that long to reach visitors. In the Cloudflare dashboard, set **Caching → Configuration → Browser Cache TTL** to **Respect Existing Headers**. FetchedBy's own pages load the tracker with a version number, so they always get the current one.
