import type { AnalyticsStore } from './db.ts';
import { type CreditEntry, creditLedgerFor } from './creditLedger.ts';

export interface CreditSummary {
  balanceUsd: number;
  dailyCapUsd: number | null;
  spentLast24hUsd: number;
  recent: Array<Omit<CreditEntry, 'cents'> & { usd: number }>;
  howToSpend: string;
  topUp: string;
}

const usd = (c: number) => c / 100;

export function creditSummary(store: AnalyticsStore, userId: number, publicUrl: string): CreditSummary | null {
  const ledger = creditLedgerFor(store.db);
  if (!ledger.hasAccount(userId)) return null;
  const cap = ledger.dailyCapCents(userId);
  return {
    balanceUsd: usd(ledger.balanceCents(userId)),
    dailyCapUsd: cap === null ? null : usd(cap),
    spentLast24hUsd: usd(ledger.spentTodayCents(userId)),
    recent: ledger.recent(userId).map(({ cents, ...rest }) => ({ ...rest, usd: usd(cents) })),
    howToSpend: `POST ${publicUrl}/api/sites {"siteId":"…","plan":"weekly|monthly|annual"} or POST ${publicUrl}/api/sites/{siteId}/renew?plan=… with this token; the price comes off the balance`,
    topUp: `POST ${publicUrl}/api/credit/topup {"usd":10|25|50} returns a card payment link for your owner`,
  };
}
