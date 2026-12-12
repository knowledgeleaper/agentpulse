import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { apiTokensFor } from './apiTokens.ts';
import { generateApiToken, generateSessionToken, hashPassword, hashToken, verifyPassword } from './auth.ts';
import { classifyActor } from './classifier.ts';
import { recordNetwork } from './eventNetwork.ts';
import { recountViewOnExit } from './exitReclassification.ts';
import { sourceTag } from './trafficSources.ts';
import type {
  ActorType,
  BehavioralSignals,
  GlobalRole,
  IngestPayload,
  SiteRecord,
  SiteRole,
  StoredEvent,
  SurfaceType,
  UpsertSiteInput,
  UserRecord,
} from './types.ts';

interface UserRow {
  id: number;
  email: string;
  password_hash: string;
  role: GlobalRole;
  created_at: string;
}

const SITE_ROLE_RANK: Record<SiteRole, number> = {
  viewer: 1,
  analyst: 2,
  owner: 3,
};

interface SiteRow {
  site_id: string;
  name: string;
  domain: string | null;
  ingest_key: string | null;
  created_at: string;
  events_24h?: number;
}

interface EventRow {
  id: number;
  timestamp: string;
  site_id: string;
  trace_id: string | null;
  session_id: string | null;
  actor_id: string;
  actor_type: ActorType;
  actor_name: string;
  surface: SurfaceType;
  event_name: string;
  path: string;
  referrer: string | null;
  status_code: number | null;
  bytes_out: number | null;
  duration_ms: number | null;
  confidence: number;
  merged_count: number;
  props_json: string;
}

export class AnalyticsStore {
  readonly db: DatabaseSync;
  private readonly dailySaltSecret: string;

  constructor(dbPath = ':memory:', saltSecret = process.env.AGENTPULSE_SALT || randomBytes(16).toString('hex')) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.dailySaltSecret = saltSecret;
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'owner',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sites (
        site_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        domain TEXT,
        ingest_key TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS site_memberships (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        site_id TEXT NOT NULL REFERENCES sites(site_id) ON DELETE CASCADE,
        role TEXT NOT NULL DEFAULT 'viewer',
        PRIMARY KEY (user_id, site_id)
      );

      CREATE TABLE IF NOT EXISTS api_tokens (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS payments (
        payment_hash TEXT PRIMARY KEY,
        payer TEXT NOT NULL,
        usd REAL NOT NULL,
        network TEXT NOT NULL,
        transaction_id TEXT NOT NULL DEFAULT '',
        settlement TEXT NOT NULL,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        site_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS subscriptions (
        site_id TEXT PRIMARY KEY REFERENCES sites(site_id) ON DELETE CASCADE,
        plan TEXT NOT NULL,
        paid_until TEXT NOT NULL
      );

      INSERT OR IGNORE INTO sites (site_id, name, domain, ingest_key, created_at)
      VALUES ('default', 'Default Site', NULL, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL,
        site_id TEXT NOT NULL,
        trace_id TEXT,
        session_id TEXT,
        actor_id TEXT NOT NULL,
        actor_type TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        surface TEXT NOT NULL,
        event_name TEXT NOT NULL,
        path TEXT NOT NULL,
        referrer TEXT,
        status_code INTEGER,
        bytes_out INTEGER,
        duration_ms INTEGER,
        confidence REAL NOT NULL DEFAULT 0.9,
        merged_count INTEGER NOT NULL DEFAULT 1,
        props_json TEXT NOT NULL DEFAULT '{}'
      );

      CREATE INDEX IF NOT EXISTS idx_events_site_time ON events(site_id, timestamp);
      CREATE INDEX IF NOT EXISTS idx_events_actor ON events(site_id, actor_type, timestamp);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_events_trace_dedup
        ON events(site_id, trace_id, event_name)
        WHERE trace_id IS NOT NULL;
    `);
    this.addMissingColumns('payments', { kind: "TEXT NOT NULL DEFAULT 'signup'", plan: "TEXT NOT NULL DEFAULT 'once'" });
  }

  private addMissingColumns(table: string, columns: Record<string, string>): void {
    const existing = new Set((this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name));
    for (const [name, definition] of Object.entries(columns)) {
      if (!existing.has(name)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
    }
  }

  upsertSite(input: UpsertSiteInput): SiteRecord {
    const siteId = input.siteId.trim().toLowerCase();
    if (!siteId || !/^[a-z0-9._-]+$/.test(siteId)) {
      throw new Error('siteId must be non-empty and contain only letters, numbers, ".", "_", or "-"');
    }
    const name = input.name?.trim() || siteId;
    const domain = input.domain === undefined ? null : input.domain?.trim() || null;
    const ingestKey = input.ingestKey === undefined ? null : input.ingestKey?.trim() || null;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO sites (site_id, name, domain, ingest_key, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(site_id) DO UPDATE SET
           name = COALESCE(excluded.name, sites.name),
           domain = CASE WHEN ? THEN excluded.domain ELSE sites.domain END,
           ingest_key = CASE WHEN ? THEN excluded.ingest_key ELSE sites.ingest_key END`
      )
      .run(
        siteId,
        name,
        domain,
        ingestKey,
        now,
        input.domain !== undefined ? 1 : 0,
        input.ingestKey !== undefined ? 1 : 0
      );

    return this.getSite(siteId)!;
  }

  getSite(siteId: string): SiteRecord | null {
    const row = this.db
      .prepare('SELECT site_id, name, domain, ingest_key, created_at FROM sites WHERE site_id = ?')
      .get(siteId) as SiteRow | undefined;
    return row ? this.mapSiteRow(row) : null;
  }

  verifyIngestKey(siteId: string, providedKey?: string): boolean {
    const row = this.db
      .prepare('SELECT ingest_key FROM sites WHERE site_id = ?')
      .get(siteId) as { ingest_key: string | null } | undefined;
    if (!row || !row.ingest_key) return true;
    return providedKey === row.ingest_key;
  }

  listSites(): SiteRecord[] {
    const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const rows = this.db
      .prepare(
        `SELECT
          s.site_id,
          s.name,
          s.domain,
          s.ingest_key,
          s.created_at,
          COUNT(e.id) AS events_24h
        FROM sites s
        LEFT JOIN events e
          ON e.site_id = s.site_id AND e.timestamp >= ?
        GROUP BY s.site_id
        ORDER BY s.created_at ASC, s.site_id ASC`
      )
      .all(cutoff) as unknown as SiteRow[];
    return rows.map((r) => this.mapSiteRow(r));
  }

  deleteSite(siteId: string): boolean {
    if (siteId === 'default') {
      throw new Error("Cannot delete the 'default' site");
    }
    const res = this.db.prepare('DELETE FROM sites WHERE site_id = ?').run(siteId);
    return res.changes > 0;
  }

  countUsers(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
    return row.cnt;
  }

  createUser(email: string, password: string, role: GlobalRole = 'member'): UserRecord {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Valid email address is required');
    }
    const passwordHash = hashPassword(password);
    const now = new Date().toISOString();
    const res = this.db
      .prepare('INSERT INTO users (email, password_hash, role, created_at) VALUES (?, ?, ?, ?)')
      .run(cleanEmail, passwordHash, role, now);
    return this.getUserById(Number(res.lastInsertRowid))!;
  }

  getUserById(id: number): UserRecord | null {
    const row = this.db
      .prepare('SELECT id, email, password_hash, role, created_at FROM users WHERE id = ?')
      .get(id) as UserRow | undefined;
    return row ? this.mapUserRow(row) : null;
  }

  listUsers(): UserRecord[] {
    const rows = this.db
      .prepare('SELECT id, email, password_hash, role, created_at FROM users ORDER BY id ASC')
      .all() as unknown as UserRow[];
    return rows.map((r) => this.mapUserRow(r));
  }

  authenticateUser(email: string, password: string): UserRecord | null {
    const cleanEmail = email.trim().toLowerCase();
    const row = this.db
      .prepare('SELECT id, email, password_hash, role, created_at FROM users WHERE email = ?')
      .get(cleanEmail) as UserRow | undefined;
    if (!row) return null;
    if (!verifyPassword(password, row.password_hash)) return null;
    return this.mapUserRow(row);
  }

  createSession(userId: number): { token: string; expiresAt: string } {
    const { token, tokenHash, expiresAt } = generateSessionToken();
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(tokenHash, userId, expiresAt, now);
    return { token, expiresAt };
  }

  getUserBySessionToken(token: string): UserRecord | null {
    const tokenHash = hashToken(token);
    const now = new Date().toISOString();
    const row = this.db
      .prepare(
        `SELECT u.id, u.email, u.password_hash, u.role, u.created_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`
      )
      .get(tokenHash, now) as UserRow | undefined;
    return row ? this.mapUserRow(row) : null;
  }

  deleteSession(token: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  }

  setSiteMembership(userId: number, siteId: string, role: SiteRole): void {
    this.db
      .prepare(
        `INSERT INTO site_memberships (user_id, site_id, role) VALUES (?, ?, ?)
         ON CONFLICT(user_id, site_id) DO UPDATE SET role = excluded.role`
      )
      .run(userId, siteId, role);
  }

  canAccessSite(user: UserRecord, siteId: string, minRole: SiteRole = 'viewer'): boolean {
    if (user.role === 'owner') return true;
    const row = this.db
      .prepare('SELECT role FROM site_memberships WHERE user_id = ? AND site_id = ?')
      .get(user.id, siteId) as { role: SiteRole } | undefined;
    if (!row) return false;
    return SITE_ROLE_RANK[row.role] >= SITE_ROLE_RANK[minRole];
  }

  listSitesForUser(user: UserRecord): SiteRecord[] {
    const all = this.listSites();
    if (user.role === 'owner') return all;
    return all.filter((s) => this.canAccessSite(user, s.siteId, 'viewer'));
  }

  bootstrapAdminFromEnv(): UserRecord | null {
    if (this.countUsers() > 0) return null;
    const email = process.env.AGENTPULSE_ADMIN_EMAIL?.trim();
    const password = process.env.AGENTPULSE_ADMIN_PASSWORD;
    if (!email || !password) return null;
    return this.createUser(email, password, 'owner');
  }

  paymentUsed(paymentHash: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM payments WHERE payment_hash = ?').get(paymentHash));
  }

  provisionAgentSite(
    input: UpsertSiteInput,
    payer: string,
    subscription: { plan: string; paidUntil: string }
  ): { user: UserRecord; site: SiteRecord; token: string } {
    const { token, tokenHash } = generateApiToken();
    const email = `agent-${payer.slice(2, 10).toLowerCase() || 'x'}-${randomBytes(4).toString('hex')}@agentpulse.local`;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.getSite(input.siteId.trim().toLowerCase())) throw new Error(`Site '${input.siteId.trim()}' already exists`);
      const site = this.upsertSite(input);
      const user = this.createUser(email, randomBytes(24).toString('hex'), 'member');
      this.setSiteMembership(user.id, site.siteId, 'owner');
      this.setPaidUntil(site.siteId, subscription.plan, subscription.paidUntil);
      this.db
        .prepare('INSERT INTO api_tokens (token_hash, user_id, created_at) VALUES (?, ?, ?)')
        .run(tokenHash, user.id, new Date().toISOString());
      this.db.exec('COMMIT');
      return { user, site, token };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // An account with no sign-in yet: its API token is its key, and an email and password can be added later
  createAccountUser(label: string): UserRecord {
    const email = `${label}-${randomBytes(6).toString('hex')}@agentpulse.local`;
    return this.createUser(email, randomBytes(24).toString('hex'), 'member');
  }

  // No transaction of its own: the caller pays for the site in the same transaction
  addOwnedSite(input: UpsertSiteInput, userId: number, subscription: { plan: string; paidUntil: string }): SiteRecord {
    if (this.getSite(input.siteId.trim().toLowerCase())) throw new Error(`Site '${input.siteId.trim()}' already exists`);
    const site = this.upsertSite(input);
    this.setSiteMembership(userId, site.siteId, 'owner');
    this.setPaidUntil(site.siteId, subscription.plan, subscription.paidUntil);
    return site;
  }

  issueApiToken(userId: number): string {
    const { token, tokenHash } = generateApiToken();
    this.db.prepare('INSERT INTO api_tokens (token_hash, user_id, created_at) VALUES (?, ?, ?)').run(tokenHash, userId, new Date().toISOString());
    return token;
  }

  emailInUse(email: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM users WHERE email = ?').get(email.trim().toLowerCase()));
  }

  setUserCredentials(userId: number, email: string, password: string): void {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail.includes('@')) throw new Error('Valid email address is required');
    this.db.prepare('UPDATE users SET email = ?, password_hash = ? WHERE id = ?').run(cleanEmail, hashPassword(password), userId);
  }

  removeAgentSite(userId: number, siteId: string): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM users WHERE id = ?').run(userId);
      this.db.prepare('DELETE FROM sites WHERE site_id = ?').run(siteId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  getSubscription(siteId: string): { plan: string; paidUntil: string } | null {
    const row = this.db.prepare('SELECT plan, paid_until FROM subscriptions WHERE site_id = ?').get(siteId) as
      | { plan: string; paid_until: string }
      | undefined;
    return row ? { plan: row.plan, paidUntil: row.paid_until } : null;
  }

  setPaidUntil(siteId: string, plan: string, paidUntil: string): void {
    this.db
      .prepare(
        `INSERT INTO subscriptions (site_id, plan, paid_until) VALUES (?, ?, ?)
         ON CONFLICT(site_id) DO UPDATE SET plan = excluded.plan, paid_until = excluded.paid_until`
      )
      .run(siteId, plan, paidUntil);
  }

  recordPayment(p: {
    paymentHash: string; payer: string; usd: number; network: string; kind: 'signup' | 'renewal' | 'credit'; plan: string;
    transactionId: string; settlement: 'settled' | 'pending'; userId: number | null; siteId: string | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO payments (payment_hash, payer, usd, network, kind, plan, transaction_id, settlement, user_id, site_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(p.paymentHash, p.payer, p.usd, p.network, p.kind, p.plan, p.transactionId, p.settlement, p.userId, p.siteId, new Date().toISOString());
  }

  getUserByApiToken(token: string): UserRecord | null {
    const tokenHash = hashToken(token);
    const row = this.db
      .prepare(
        `SELECT u.id, u.email, u.password_hash, u.role, u.created_at
         FROM api_tokens t
         JOIN users u ON u.id = t.user_id
         WHERE t.token_hash = ?`
      )
      .get(tokenHash) as UserRow | undefined;
    if (!row) return null;
    apiTokensFor(this.db).touch(tokenHash, token);
    return this.mapUserRow(row);
  }

  private mapUserRow(row: UserRow): UserRecord {
    return {
      id: row.id,
      email: row.email,
      role: row.role,
      createdAt: row.created_at,
    };
  }

  /**
   * Computes a privacy-preserving daily rotating actor hash when no explicit actorId is provided.
   */
  computeActorId(payload: IngestPayload, timestampIso: string): string {
    if (payload.actorId) return payload.actorId;
    const day = timestampIso.slice(0, 10);
    const basis = `${day}|${payload.siteId ?? 'default'}|${payload.ip ?? '0.0.0.0'}|${payload.userAgent ?? ''}|${payload.mcpClientName ?? ''}|${this.dailySaltSecret}`;
    return createHash('sha256').update(basis).digest('hex').slice(0, 16);
  }

  /**
   * Ingests an event from Edge, Browser JS, or MCP.
   * When an Edge fetch and a Browser JS event share the same traceId + pageview,
   * they merge into a single enriched row instead of double-counting.
   */
  ingest(payload: IngestPayload): StoredEvent {
    const timestamp = payload.timestamp ?? new Date().toISOString();
    const siteId = payload.siteId ?? 'default';
    this.db
      .prepare('INSERT OR IGNORE INTO sites (site_id, name, domain, ingest_key, created_at) VALUES (?, ?, NULL, NULL, ?)')
      .run(siteId, siteId, timestamp);
    const path = payload.path ?? '/';
    const traceId = payload.traceId ?? null;
    const classification = classifyActor(payload);
    const actorId = this.computeActorId(payload, timestamp);

    const enrichedProps: Record<string, unknown> = {
      ...(payload.props ?? {}),
      classification_reasons: classification.reasons,
    };
    if (payload.behavior) enrichedProps.behavior = payload.behavior;
    if (payload.mcpToolName) enrichedProps.mcp_tool = payload.mcpToolName;
    if (typeof payload.mcpSuccess === 'boolean') enrichedProps.mcp_success = payload.mcpSuccess;
    if (payload.mcpClientVersion) enrichedProps.mcp_client_version = payload.mcpClientVersion;
    const tag = sourceTag(payload.path);
    if (tag) enrichedProps.source_tag = tag;

    // Attempt trace-based deduplication merge for pageviews arriving from both Edge and Browser JS
    if (traceId) {
      const existing = this.db
        .prepare('SELECT * FROM events WHERE site_id = ? AND trace_id = ? AND event_name = ? LIMIT 1')
        .get(siteId, traceId, payload.eventName) as EventRow | undefined;

      if (existing) {
        const existingProps = JSON.parse(existing.props_json || '{}') as Record<string, unknown>;
        const existingBehavior = existingProps.behavior as BehavioralSignals | undefined;
        // A signed request already named its operator; the page script can't see that header, so it mustn't overrule it
        const useJs = payload.surface === 'web_js' && !existingBehavior?.signatureAgent;
        const mergedProps = {
          ...existingProps,
          ...enrichedProps,
          ...(useJs ? {} : { classification_reasons: existingProps.classification_reasons }),
          ...(existingBehavior || payload.behavior ? { behavior: { ...existingBehavior, ...payload.behavior } } : {}),
        };

        const nextActorType = useJs ? classification.actorType : existing.actor_type;
        const nextActorName = useJs ? classification.actorName : existing.actor_name;
        const nextConfidence = Math.max(existing.confidence, classification.confidence);
        const nextSurface = payload.surface === 'web_js' ? 'web_js' : existing.surface;

        this.db
          .prepare(
            `UPDATE events SET
              actor_type = ?,
              actor_name = ?,
              surface = ?,
              session_id = COALESCE(session_id, ?),
              referrer = COALESCE(?, referrer),
              status_code = COALESCE(status_code, ?),
              bytes_out = COALESCE(bytes_out, ?),
              duration_ms = COALESCE(?, duration_ms),
              confidence = ?,
              merged_count = merged_count + 1,
              props_json = ?
            WHERE id = ?`
          )
          .run(
            nextActorType,
            nextActorName,
            nextSurface,
            payload.sessionId ?? null,
            payload.referrer ?? null,
            payload.statusCode ?? null,
            payload.bytesOut ?? null,
            payload.durationMs ?? null,
            nextConfidence,
            JSON.stringify(mergedProps),
            existing.id
          );
        recordNetwork(this.db, existing.id, payload.ip);

        return this.getById(existing.id)!;
      }
    }

    const result = this.db
      .prepare(
        `INSERT INTO events (
          timestamp, site_id, trace_id, session_id, actor_id,
          actor_type, actor_name, surface, event_name, path,
          referrer, status_code, bytes_out, duration_ms, confidence, merged_count, props_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(
        timestamp,
        siteId,
        traceId,
        payload.sessionId ?? null,
        actorId,
        classification.actorType,
        classification.actorName,
        payload.surface,
        payload.eventName,
        path,
        payload.referrer ?? null,
        payload.statusCode ?? null,
        payload.bytesOut ?? null,
        payload.durationMs ?? null,
        classification.confidence,
        JSON.stringify(enrichedProps)
      );
    recordNetwork(this.db, Number(result.lastInsertRowid), payload.ip);
    recountViewOnExit(this.db, siteId, payload, classification);

    return this.getById(Number(result.lastInsertRowid))!;
  }

  getById(id: number): StoredEvent | null {
    const row = this.db.prepare('SELECT * FROM events WHERE id = ?').get(id) as EventRow | undefined;
    return row ? this.mapRow(row) : null;
  }

  listRecent(siteId = 'default', limit = 50): StoredEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM events WHERE site_id = ? ORDER BY timestamp DESC, id DESC LIMIT ?')
      .all(siteId, limit) as unknown as EventRow[];
    return rows.map((r) => this.mapRow(r));
  }

  private mapSiteRow(row: SiteRow): SiteRecord {
    return {
      siteId: row.site_id,
      name: row.name,
      domain: row.domain,
      hasIngestKey: Boolean(row.ingest_key),
      createdAt: row.created_at,
      ...(typeof row.events_24h === 'number' ? { events24h: row.events_24h } : {}),
    };
  }

  private mapRow(row: EventRow): StoredEvent {
    return {
      id: row.id,
      timestamp: row.timestamp,
      siteId: row.site_id,
      traceId: row.trace_id,
      sessionId: row.session_id,
      actorId: row.actor_id,
      actorType: row.actor_type,
      actorName: row.actor_name,
      surface: row.surface,
      eventName: row.event_name,
      path: row.path,
      referrer: row.referrer,
      statusCode: row.status_code,
      bytesOut: row.bytes_out,
      durationMs: row.duration_ms,
      confidence: row.confidence,
      mergedCount: row.merged_count,
      props: JSON.parse(row.props_json || '{}') as Record<string, unknown>,
    };
  }

  close(): void {
    this.db.close();
  }
}
