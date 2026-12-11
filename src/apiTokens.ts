import type { DatabaseSync } from 'node:sqlite';
import { generateApiToken } from './auth.ts';

export interface TokenSummary { hint: string | null; createdAt: string; lastUsedAt: string | null }

// last_used_at is written at most this often, so reading the API doesn't cost a write per request
const TOUCH_EVERY_MS = 3_600_000;

// Rotation, revocation and last-used tracking for api_tokens; the table itself is created by AnalyticsStore
export class ApiTokenStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    const columns = new Set((db.prepare('PRAGMA table_info(api_tokens)').all() as Array<{ name: string }>).map((c) => c.name));
    if (!columns.has('last_used_at')) db.exec('ALTER TABLE api_tokens ADD COLUMN last_used_at TEXT');
    // The last characters of the token, so its owner can tell tokens apart; the token itself is never stored
    if (!columns.has('hint')) db.exec('ALTER TABLE api_tokens ADD COLUMN hint TEXT');
  }

  touch(tokenHash: string, token: string, now = Date.now()): void {
    this.db
      .prepare('UPDATE api_tokens SET last_used_at = ?, hint = COALESCE(hint, ?) WHERE token_hash = ? AND (last_used_at IS NULL OR last_used_at < ?)')
      .run(new Date(now).toISOString(), token.slice(-4), tokenHash, new Date(now - TOUCH_EVERY_MS).toISOString());
  }

  list(userId: number): TokenSummary[] {
    return this.db
      .prepare('SELECT hint, created_at AS createdAt, last_used_at AS lastUsedAt FROM api_tokens WHERE user_id = ? ORDER BY created_at')
      .all(userId)
      .map((r) => ({ hint: r.hint === null ? null : String(r.hint), createdAt: String(r.createdAt), lastUsedAt: r.lastUsedAt === null ? null : String(r.lastUsedAt) }));
  }

  // Replaces one token (the one making the request) or, with no hash, every token the user has; the old ones stop working at once
  rotate(userId: number, onlyTokenHash?: string): { token: string; revoked: number } {
    const { token, tokenHash } = generateApiToken();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const revoked = onlyTokenHash
        ? this.db.prepare('DELETE FROM api_tokens WHERE user_id = ? AND token_hash = ?').run(userId, onlyTokenHash)
        : this.db.prepare('DELETE FROM api_tokens WHERE user_id = ?').run(userId);
      this.db
        .prepare('INSERT INTO api_tokens (token_hash, user_id, created_at, hint) VALUES (?, ?, ?, ?)')
        .run(tokenHash, userId, new Date().toISOString(), token.slice(-4));
      this.db.exec('COMMIT');
      return { token, revoked: Number(revoked.changes) };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }
}

const stores = new WeakMap<DatabaseSync, ApiTokenStore>();

export function apiTokensFor(db: DatabaseSync): ApiTokenStore {
  let found = stores.get(db);
  if (!found) {
    found = new ApiTokenStore(db);
    stores.set(db, found);
  }
  return found;
}
