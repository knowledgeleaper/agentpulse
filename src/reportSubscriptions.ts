import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export interface ReportSubscription { token: string; siteId: string; email: string; askedAt: string; confirmedAt: string | null; lastSentAt: string | null }
export type SubscribeResult = { kind: 'new' | 'resend'; subscription: ReportSubscription } | { kind: 'confirmed' | 'recently_asked' | 'full' };

// Enough for a small team, and stops one token from mailing a long list of strangers
export const MAX_PER_SITE = 5;
const RESEND_AFTER_MS = 3_600_000;

const COLUMNS = 'token, site_id AS siteId, email, asked_at AS askedAt, confirmed_at AS confirmedAt, last_sent_at AS lastSentAt';

export class ReportSubscriptions {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS report_subscriptions (
      token TEXT PRIMARY KEY,
      site_id TEXT NOT NULL REFERENCES sites(site_id) ON DELETE CASCADE,
      email TEXT NOT NULL COLLATE NOCASE,
      asked_at TEXT NOT NULL,
      confirmed_at TEXT,
      last_sent_at TEXT,
      UNIQUE (site_id, email))`);
  }

  private find(siteId: string, email: string): ReportSubscription | undefined {
    return this.db.prepare(`SELECT ${COLUMNS} FROM report_subscriptions WHERE site_id = ? AND email = ?`).get(siteId, email) as ReportSubscription | undefined;
  }

  byToken(token: string): ReportSubscription | undefined {
    return this.db.prepare(`SELECT ${COLUMNS} FROM report_subscriptions WHERE token = ?`).get(token) as ReportSubscription | undefined;
  }

  subscribe(siteId: string, email: string, now = new Date()): SubscribeResult {
    const existing = this.find(siteId, email);
    if (existing?.confirmedAt) return { kind: 'confirmed' };
    if (existing) {
      if (now.getTime() - Date.parse(existing.askedAt) < RESEND_AFTER_MS) return { kind: 'recently_asked' };
      this.db.prepare('UPDATE report_subscriptions SET asked_at = ? WHERE token = ?').run(now.toISOString(), existing.token);
      return { kind: 'resend', subscription: this.byToken(existing.token)! };
    }
    const count = (this.db.prepare('SELECT COUNT(*) AS n FROM report_subscriptions WHERE site_id = ?').get(siteId) as { n: number }).n;
    if (count >= MAX_PER_SITE) return { kind: 'full' };
    const token = randomBytes(24).toString('base64url');
    this.db.prepare('INSERT INTO report_subscriptions (token, site_id, email, asked_at) VALUES (?, ?, ?, ?)').run(token, siteId, email, now.toISOString());
    return { kind: 'new', subscription: this.byToken(token)! };
  }

  // The first report goes out on the Monday after confirming, so last_sent_at starts at the confirmation time
  confirm(token: string, now = new Date()): ReportSubscription | undefined {
    const at = now.toISOString();
    this.db.prepare('UPDATE report_subscriptions SET confirmed_at = COALESCE(confirmed_at, ?), last_sent_at = COALESCE(last_sent_at, ?) WHERE token = ?').run(at, at, token);
    return this.byToken(token);
  }

  remove(token: string): boolean {
    return Number(this.db.prepare('DELETE FROM report_subscriptions WHERE token = ?').run(token).changes) > 0;
  }

  dueSince(cutoff: string): ReportSubscription[] {
    return this.db
      .prepare(`SELECT ${COLUMNS} FROM report_subscriptions WHERE confirmed_at IS NOT NULL AND (last_sent_at IS NULL OR last_sent_at < ?) ORDER BY site_id`)
      .all(cutoff) as unknown as ReportSubscription[];
  }

  markSent(token: string, at: string): void {
    this.db.prepare('UPDATE report_subscriptions SET last_sent_at = ? WHERE token = ?').run(at, token);
  }
}

const stores = new WeakMap<DatabaseSync, ReportSubscriptions>();

export function reportSubscriptionsFor(db: DatabaseSync): ReportSubscriptions {
  let found = stores.get(db);
  if (!found) {
    found = new ReportSubscriptions(db);
    stores.set(db, found);
  }
  return found;
}
