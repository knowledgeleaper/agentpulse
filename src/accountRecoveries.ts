import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

const LINK_TTL_MS = 3_600_000;
// One recovery mail per account per quarter hour, so the form can't be used to flood an inbox
const RESEND_AFTER_MS = 15 * 60_000;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export class AccountRecoveries {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS account_recoveries (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT)`);
  }

  start(userId: number, now = new Date()): string | null {
    const recent = this.db.prepare('SELECT 1 FROM account_recoveries WHERE user_id = ? AND created_at > ?')
      .get(userId, new Date(now.getTime() - RESEND_AFTER_MS).toISOString());
    if (recent) return null;
    const token = randomBytes(32).toString('base64url');
    this.db.prepare('INSERT INTO account_recoveries (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(hash(token), userId, now.toISOString(), new Date(now.getTime() + LINK_TTL_MS).toISOString());
    return token;
  }

  isUsable(token: string, now = new Date()): boolean {
    return Boolean(token && this.db.prepare('SELECT 1 FROM account_recoveries WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?')
      .get(hash(token), now.toISOString()));
  }

  // Single use: the update only succeeds once, so two clicks can't both issue a token
  use(token: string, now = new Date()): number | null {
    if (!token) return null;
    const at = now.toISOString();
    const done = this.db.prepare('UPDATE account_recoveries SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?').run(at, hash(token), at);
    if (Number(done.changes) !== 1) return null;
    return (this.db.prepare('SELECT user_id AS userId FROM account_recoveries WHERE token_hash = ?').get(hash(token)) as { userId: number }).userId;
  }
}

const stores = new WeakMap<DatabaseSync, AccountRecoveries>();

export function accountRecoveriesFor(db: DatabaseSync): AccountRecoveries {
  let found = stores.get(db);
  if (!found) {
    found = new AccountRecoveries(db);
    stores.set(db, found);
  }
  return found;
}
