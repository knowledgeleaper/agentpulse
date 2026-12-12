import { type CheckoutRecord, cardCheckoutsFor } from './cardCheckouts.ts';
import { fulfilCardPayment } from './cardFulfilment.ts';
import { creditLedgerFor } from './creditLedger.ts';
import type { PaidContext } from './planOffer.ts';
import { getCheckoutSession, type StripeConfig } from './stripeClient.ts';

export interface CreditDoneView { record: CheckoutRecord; balanceUsd: number; token?: string }

const SESSION_ID = /^cs_[A-Za-z0-9_]{10,200}$/;

export async function creditDoneView(ctx: PaidContext, stripe: StripeConfig, sessionId: string): Promise<CreditDoneView | 'unpaid' | 'unknown'> {
  if (!SESSION_ID.test(sessionId)) return 'unknown';
  const checkouts = cardCheckoutsFor(ctx.store.db);
  let record = checkouts.get(sessionId);
  if (!record) {
    const session = await getCheckoutSession(stripe, sessionId).catch(() => undefined);
    if (!session || session.metadata?.kind !== 'credit') return 'unknown';
    record = await fulfilCardPayment(ctx, stripe, session);
    if (!record) return 'unpaid';
  }
  if (record.kind !== 'credit' || record.userId === null) return 'unknown';
  // A new account's token is shown once, on the first view; a top-up of an existing account already has one
  const reveal = record.outcome === 'opened' && checkouts.markTokenShown(sessionId);
  return {
    record,
    balanceUsd: creditLedgerFor(ctx.store.db).balanceCents(record.userId) / 100,
    token: reveal ? ctx.store.issueApiToken(record.userId) : undefined,
  };
}
