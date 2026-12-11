import type { DatabaseSync } from 'node:sqlite';

export const DEFAULT_MONTHLY_EVENTS = 100_000;

export type QuotaCheck = { allowed: true } | { allowed: false; limit: number; retryAfterSeconds: number };

const monthOf = (now: Date) => now.toISOString().slice(0, 7);

function secondsToNextMonth(now: Date): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}

export class EventQuota {
  // Counted in memory and seeded from the stored rows on first use, so a restart can only under-count
  private readonly used = new Map<string, number>();

  private readonly db: DatabaseSync;
  private readonly defaultLimit: number;

  constructor(db: DatabaseSync, defaultLimit: number) {
    this.db = db;
    this.defaultLimit = defaultLimit;
    db.exec('CREATE TABLE IF NOT EXISTS site_event_limits (site_id TEXT PRIMARY KEY, monthly_events INTEGER NOT NULL)');
  }

  // Only hosted sites (those with a plan or trial) are capped; the operator's own sites aren't
  limitFor(siteId: string): number | null {
    const hosted = this.db.prepare('SELECT 1 FROM subscriptions WHERE site_id = ?').get(siteId);
    if (!hosted) return null;
    const override = this.db.prepare('SELECT monthly_events AS n FROM site_event_limits WHERE site_id = ?').get(siteId) as { n: number } | undefined;
    return override?.n ?? this.defaultLimit;
  }

  setLimit(siteId: string, monthlyEvents: number): void {
    this.db
      .prepare('INSERT INTO site_event_limits (site_id, monthly_events) VALUES (?, ?) ON CONFLICT(site_id) DO UPDATE SET monthly_events = excluded.monthly_events')
      .run(siteId, monthlyEvents);
  }

  usedThisMonth(siteId: string, now = new Date()): number {
    const key = `${siteId}|${monthOf(now)}`;
    const cached = this.used.get(key);
    if (cached !== undefined) return cached;
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM events WHERE site_id = ? AND timestamp >= ?')
      .get(siteId, `${monthOf(now)}-01T00:00:00.000Z`) as { n: number };
    this.used.set(key, row.n);
    return row.n;
  }

  take(siteId: string, count: number, now = new Date()): QuotaCheck {
    const limit = this.limitFor(siteId);
    if (limit === null) return { allowed: true };
    const used = this.usedThisMonth(siteId, now);
    if (used + count > limit) return { allowed: false, limit, retryAfterSeconds: secondsToNextMonth(now) };
    this.used.set(`${siteId}|${monthOf(now)}`, used + count);
    return { allowed: true };
  }
}

const quotas = new WeakMap<DatabaseSync, EventQuota>();

export function eventQuotaFor(db: DatabaseSync, env: NodeJS.ProcessEnv = process.env): EventQuota {
  let quota = quotas.get(db);
  if (!quota) {
    quota = new EventQuota(db, Number(env.AGENTPULSE_MONTHLY_EVENTS) || DEFAULT_MONTHLY_EVENTS);
    quotas.set(db, quota);
  }
  return quota;
}
