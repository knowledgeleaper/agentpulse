import type { DatabaseSync } from 'node:sqlite';
import { type CreditEntryKind, creditLedgerFor } from './creditLedger.ts';

export type CreditRefusal = 'insufficient' | 'daily_cap';
export type CreditSpend<T> = { ok: true; granted: T; balanceCents: number } | { ok: false; reason: CreditRefusal; balanceCents: number };

export interface CreditCharge { userId: number; cents: number; kind: Extract<CreditEntryKind, 'site' | 'renewal'>; ref: string }

// Check, grant and deduct in one transaction, so two calls at once can't both spend the last of the balance
export function spendCredit<T>(db: DatabaseSync, charge: CreditCharge, grant: () => T, now = new Date()): CreditSpend<T> {
  const ledger = creditLedgerFor(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    const balance = ledger.balanceCents(charge.userId);
    const cap = ledger.dailyCapCents(charge.userId);
    const refusal: CreditRefusal | null = balance < charge.cents
      ? 'insufficient'
      : cap !== null && ledger.spentTodayCents(charge.userId, now.getTime()) + charge.cents > cap ? 'daily_cap' : null;
    if (refusal) {
      db.exec('ROLLBACK');
      return { ok: false, reason: refusal, balanceCents: balance };
    }
    const granted = grant();
    ledger.add(charge.userId, -charge.cents, charge.kind, charge.ref, now);
    db.exec('COMMIT');
    return { ok: true, granted, balanceCents: balance - charge.cents };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
