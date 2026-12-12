import type { DatabaseSync } from 'node:sqlite';

export type CreditEntryKind = 'topup' | 'site' | 'renewal' | 'refund' | 'adjustment';
export interface CreditEntry { cents: number; kind: CreditEntryKind; ref: string; createdAt: string }

export const TOP_UP_USD = [10, 25, 50] as const;
export const DEFAULT_DAILY_CAP_CENTS = 2000;
const DAY_MS = 86_400_000;

// Entries are only ever added, so the balance is always the sum of what happened
export class CreditLedger {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS credit_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      cents INTEGER NOT NULL,
      kind TEXT NOT NULL,
      ref TEXT NOT NULL,
      created_at TEXT NOT NULL)`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_credit_ledger_user ON credit_ledger(user_id, created_at)');
    db.exec('CREATE TABLE IF NOT EXISTS credit_limits (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, daily_cap_cents INTEGER)');
  }

  hasAccount(userId: number): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM credit_ledger WHERE user_id = ? LIMIT 1').get(userId));
  }

  balanceCents(userId: number): number {
    return Number((this.db.prepare('SELECT COALESCE(SUM(cents), 0) AS c FROM credit_ledger WHERE user_id = ?').get(userId) as { c: number }).c);
  }

  spentTodayCents(userId: number, now = Date.now()): number {
    const since = new Date(now - DAY_MS).toISOString();
    const row = this.db.prepare("SELECT COALESCE(-SUM(cents), 0) AS c FROM credit_ledger WHERE user_id = ? AND cents < 0 AND kind IN ('site', 'renewal') AND created_at >= ?").get(userId, since) as { c: number };
    return Number(row.c);
  }

  // Null means the owner turned the cap off
  dailyCapCents(userId: number): number | null {
    const row = this.db.prepare('SELECT daily_cap_cents AS c FROM credit_limits WHERE user_id = ?').get(userId) as { c: number | null } | undefined;
    return row ? row.c : DEFAULT_DAILY_CAP_CENTS;
  }

  setDailyCap(userId: number, cents: number | null): void {
    this.db.prepare('INSERT INTO credit_limits (user_id, daily_cap_cents) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET daily_cap_cents = excluded.daily_cap_cents').run(userId, cents);
  }

  add(userId: number, cents: number, kind: CreditEntryKind, ref: string, now = new Date()): void {
    this.db.prepare('INSERT INTO credit_ledger (user_id, cents, kind, ref, created_at) VALUES (?, ?, ?, ?, ?)').run(userId, cents, kind, ref, now.toISOString());
  }

  recent(userId: number, limit = 20): CreditEntry[] {
    return this.db
      .prepare('SELECT cents, kind, ref, created_at AS createdAt FROM credit_ledger WHERE user_id = ? ORDER BY id DESC LIMIT ?')
      .all(userId, limit) as unknown as CreditEntry[];
  }
}

const ledgers = new WeakMap<DatabaseSync, CreditLedger>();

export function creditLedgerFor(db: DatabaseSync): CreditLedger {
  let found = ledgers.get(db);
  if (!found) {
    found = new CreditLedger(db);
    ledgers.set(db, found);
  }
  return found;
}
