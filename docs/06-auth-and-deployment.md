---
id: deployment
title: Auth, Permissions & Deployment
sidebar_position: 6
description: Session login, per-site RBAC, Bearer tokens, and Docker deployment on a colo server.
---

# Auth, Permissions & Deployment

## Authentication & Route Security

AgentPulse separates **public collection endpoints** from **authenticated analytics endpoints**:

| Route | Auth Required | Purpose |
| :--- | :--- | :--- |
| `GET /docs`, `GET /docs/:slug` | Public | Documentation portal |
| `GET /tracker.js`, `GET /health` | Public | Client script & Docker healthcheck |
| `POST /api/ingest` | Optional `x-ingest-key` / `?key=` | Event ingestion from browsers, Edge, and MCP |
| `GET /login`, `/api/auth/*` | Public | First-time owner setup, login, logout |
| `GET /`, `/api/overview`, `/api/metric/*`, `/api/events` | Session cookie or `Bearer` token | Dashboard & queries (checked against `site_memberships`) |
| `GET/POST/DELETE /api/sites`, `/api/users` | `owner` role | Site & user management |
| `POST /api/sites` (no credentials) | x402 payment (`PAYMENT-SIGNATURE`) | Agent self-sign-up: new site + site-scoped token ($1.33/7 days, $5/30 days, $50/365 days) |
| `POST /api/sites/{siteId}/renew` | x402 payment | Extend a paid site's plan |
| `GET /llms.txt`, `/openapi.json`, `/.well-known/x402`, `/agents.json`, `/robots.txt` | Public | Agent discovery |

Passwords are hashed with Node's built-in `scrypt` (`16`-byte random salt, constant-time `timingSafeEqual`), and sessions use `HttpOnly; SameSite=Lax` cookies (`Secure` enabled automatically behind HTTPS or when `AGENTPULSE_SECURE_COOKIES=true`).

## Deploying with Docker + ZFS + Cloudflared

```mermaid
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
