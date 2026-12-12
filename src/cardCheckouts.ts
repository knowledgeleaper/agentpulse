import type { DatabaseSync } from 'node:sqlite';

export type CheckoutOutcome = 'provisioned' | 'renewed' | 'refunded' | 'opened' | 'credited';

export interface CheckoutRecord {
  sessionId: string;
  kind: 'signup' | 'renewal' | 'credit';
  siteId: string;
  outcome: CheckoutOutcome;
  userId: number | null;
  email: string | null;
  tokenShown: boolean;
  accountClaimed: boolean;
}

// Owns card_checkouts: which Stripe sessions were fulfilled, and whether the buyer has collected their token and account
export class CardCheckoutStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS card_checkouts (
      session_id TEXT PRIMARY KEY, kind TEXT NOT NULL, site_id TEXT NOT NULL, outcome TEXT NOT NULL,
      user_id INTEGER, email TEXT, token_shown INTEGER NOT NULL DEFAULT 0, account_claimed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL)`);
  }

  get(sessionId: string): CheckoutRecord | undefined {
    const r = this.db.prepare('SELECT * FROM card_checkouts WHERE session_id = ?').get(sessionId) as Record<string, unknown> | undefined;
    if (!r) return undefined;
    return {
      sessionId: String(r.session_id), kind: r.kind as CheckoutRecord['kind'], siteId: String(r.site_id),
      outcome: r.outcome as CheckoutOutcome, userId: r.user_id === null ? null : Number(r.user_id),
      email: r.email === null ? null : String(r.email), tokenShown: Boolean(r.token_shown), accountClaimed: Boolean(r.account_claimed),
    };
  }

  add(r: Omit<CheckoutRecord, 'tokenShown' | 'accountClaimed'>): void {
    this.db
      .prepare('INSERT INTO card_checkouts (session_id, kind, site_id, outcome, user_id, email, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(r.sessionId, r.kind, r.siteId, r.outcome, r.userId, r.email, new Date().toISOString());
  }

  // True only for the one caller that flips it, so a token is revealed at most once
  markTokenShown(sessionId: string): boolean {
    return Number(this.db.prepare('UPDATE card_checkouts SET token_shown = 1 WHERE session_id = ? AND token_shown = 0').run(sessionId).changes) > 0;
  }

  markAccountClaimed(sessionId: string): boolean {
    return Number(this.db.prepare('UPDATE card_checkouts SET account_claimed = 1 WHERE session_id = ? AND account_claimed = 0').run(sessionId).changes) > 0;
  }
}

const stores = new WeakMap<DatabaseSync, CardCheckoutStore>();

export function cardCheckoutsFor(db: DatabaseSync): CardCheckoutStore {
  let found = stores.get(db);
  if (!found) {
    found = new CardCheckoutStore(db);
    stores.set(db, found);
  }
  return found;
}
