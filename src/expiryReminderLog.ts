import type { DatabaseSync } from 'node:sqlite';

// Keyed by the end date, so a renewal (a new end date) earns a fresh reminder next time round
export class ExpiryReminderLog {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS expiry_reminders (
      site_id TEXT NOT NULL REFERENCES sites(site_id) ON DELETE CASCADE,
      paid_until TEXT NOT NULL,
      sent_at TEXT NOT NULL,
      recipients INTEGER NOT NULL,
      PRIMARY KEY (site_id, paid_until))`);
  }

  sent(siteId: string, paidUntil: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM expiry_reminders WHERE site_id = ? AND paid_until = ?').get(siteId, paidUntil));
  }

  record(siteId: string, paidUntil: string, recipients: number, at: string): void {
    this.db.prepare('INSERT OR IGNORE INTO expiry_reminders (site_id, paid_until, sent_at, recipients) VALUES (?, ?, ?, ?)').run(siteId, paidUntil, at, recipients);
  }
}

const stores = new WeakMap<DatabaseSync, ExpiryReminderLog>();

export function expiryReminderLogFor(db: DatabaseSync): ExpiryReminderLog {
  let found = stores.get(db);
  if (!found) {
    found = new ExpiryReminderLog(db);
    stores.set(db, found);
  }
  return found;
}
