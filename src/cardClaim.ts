import { type CheckoutRecord, cardCheckoutsFor } from './cardCheckouts.ts';
import { fulfilCardPayment } from './cardFulfilment.ts';
import type { PaidContext } from './planOffer.ts';
import { getCheckoutSession, type StripeConfig } from './stripeClient.ts';

export interface PurchaseView {
  record: CheckoutRecord;
  paidUntil: string | null;
  // Present only on the first view of a new site; after that it can't be shown again
  token?: string;
}

const SESSION_ID = /^cs_[A-Za-z0-9_]{10,200}$/;

export async function purchaseView(ctx: PaidContext, stripe: StripeConfig, sessionId: string): Promise<PurchaseView | 'unpaid' | 'unknown'> {
  if (!SESSION_ID.test(sessionId)) return 'unknown';
  let record = cardCheckoutsFor(ctx.store.db).get(sessionId);
  if (!record) {
    const session = await getCheckoutSession(stripe, sessionId).catch(() => undefined);
    if (!session) return 'unknown';
    record = await fulfilCardPayment(ctx, stripe, session);
    if (!record) return 'unpaid';
  }
  const paidUntil = ctx.store.getSubscription(record.siteId)?.paidUntil ?? null;
  const reveal = record.outcome === 'provisioned' && record.userId !== null && cardCheckoutsFor(ctx.store.db).markTokenShown(sessionId);
  return { record: cardCheckoutsFor(ctx.store.db).get(sessionId)!, paidUntil, token: reveal ? ctx.store.issueApiToken(record.userId!) : undefined };
}

export type ClaimResult = { userId: number } | { error: string };

// Turns the placeholder account a card purchase creates into one the buyer can sign in to
export function claimAccount(ctx: PaidContext, sessionId: string, email: string, password: string): ClaimResult {
  const checkouts = cardCheckoutsFor(ctx.store.db);
  const record = checkouts.get(sessionId);
  if (!record || record.outcome !== 'provisioned' || record.userId === null) return { error: 'Nothing to set up for this purchase.' };
  if (record.accountClaimed) return { error: 'A password was already set for this purchase. Sign in instead.' };
  if (password.length < 10) return { error: 'Use a password of at least 10 characters.' };
  if (!email.includes('@')) return { error: 'Enter your email address.' };
  if (ctx.store.emailInUse(email)) return { error: 'That email already has an account. Use another, or keep the token above.' };
  if (!checkouts.markAccountClaimed(sessionId)) return { error: 'A password was already set for this purchase. Sign in instead.' };
  ctx.store.setUserCredentials(record.userId, email, password);
  return { userId: record.userId };
}
