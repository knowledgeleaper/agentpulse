import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export interface AccountContact { userId: number; email: string; confirmedAt: string | null }
export type ContactRequest = { kind: 'pending'; token: string } | { kind: 'confirmed' | 'recently_asked' };

const RESEND_AFTER_MS = 3_600_000;
const COLUMNS = 'user_id AS userId, email, confirmed_at AS confirmedAt';

// One recovery address per account; unlike login emails it needn't be unique, since one person may own many token-only accounts
export class AccountContacts {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS account_contacts (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL COLLATE NOCASE,
      confirm_token TEXT UNIQUE,
      asked_at TEXT NOT NULL,
      confirmed_at TEXT);
    CREATE INDEX IF NOT EXISTS idx_account_contacts_email ON account_contacts(email)`);
  }

  get(userId: number): AccountContact | undefined {
    return this.db.prepare(`SELECT ${COLUMNS} FROM account_contacts WHERE user_id = ?`).get(userId) as AccountContact | undefined;
  }

  request(userId: number, email: string, now = new Date()): ContactRequest {
    const row = this.db.prepare('SELECT email, asked_at AS askedAt, confirmed_at AS confirmedAt FROM account_contacts WHERE user_id = ?')
      .get(userId) as { email: string; askedAt: string; confirmedAt: string | null } | undefined;
    const same = row && row.email.toLowerCase() === email.toLowerCase();
    if (same && row.confirmedAt) return { kind: 'confirmed' };
    if (same && now.getTime() - Date.parse(row.askedAt) < RESEND_AFTER_MS) return { kind: 'recently_asked' };
    const token = randomBytes(24).toString('base64url');
    this.db.prepare(`INSERT INTO account_contacts (user_id, email, confirm_token, asked_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET email = excluded.email, confirm_token = excluded.confirm_token, asked_at = excluded.asked_at, confirmed_at = NULL`)
      .run(userId, email, token, now.toISOString());
    return { kind: 'pending', token };
  }

  // For an address already proven another way: Stripe mailed its receipt there, or the owner clicked a report confirmation
  setConfirmed(userId: number, email: string, now = new Date()): void {
    const at = now.toISOString();
    this.db.prepare(`INSERT INTO account_contacts (user_id, email, confirm_token, asked_at, confirmed_at) VALUES (?, ?, NULL, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET email = excluded.email, confirm_token = NULL, confirmed_at = excluded.confirmed_at`)
      .run(userId, email, at, at);
  }

  confirm(token: string, now = new Date()): AccountContact | undefined {
    if (!token) return undefined;
    const row = this.db.prepare('SELECT user_id AS userId FROM account_contacts WHERE confirm_token = ?').get(token) as { userId: number } | undefined;
    if (!row) return undefined;
    this.db.prepare('UPDATE account_contacts SET confirmed_at = ?, confirm_token = NULL WHERE user_id = ?').run(now.toISOString(), row.userId);
    return this.get(row.userId);
  }

  // A report confirmation proves the address, so it also confirms the same address waiting on one of the site's accounts
  confirmPending(userIds: number[], email: string, now = new Date()): void {
    for (const userId of userIds) {
      this.db.prepare('UPDATE account_contacts SET confirmed_at = ?, confirm_token = NULL WHERE user_id = ? AND email = ? AND confirmed_at IS NULL')
        .run(now.toISOString(), userId, email);
    }
  }

  remove(userId: number): boolean {
    return Number(this.db.prepare('DELETE FROM account_contacts WHERE user_id = ?').run(userId).changes) > 0;
  }

  confirmedUsers(email: string): number[] {
    return (this.db.prepare('SELECT user_id AS userId FROM account_contacts WHERE email = ? AND confirmed_at IS NOT NULL').all(email) as Array<{ userId: number }>)
      .map((r) => r.userId);
  }
}

const stores = new WeakMap<DatabaseSync, AccountContacts>();

export function accountContactsFor(db: DatabaseSync): AccountContacts {
  let found = stores.get(db);
  if (!found) {
    found = new AccountContacts(db);
    stores.set(db, found);
  }
  return found;
}
