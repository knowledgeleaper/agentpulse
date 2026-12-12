import { type CheckoutRecord, cardCheckoutsFor } from './cardCheckouts.ts';
import { creditLedgerFor, TOP_UP_USD } from './creditLedger.ts';
import type { PaidContext } from './planOffer.ts';
import { type CheckoutSession, createCheckoutSession, type StripeConfig } from './stripeClient.ts';

export type TopUpStart = { url: string } | { status: number; error: string };

export const parseTopUpUsd = (value: unknown): number | null => {
  const n = Number(value);
  return (TOP_UP_USD as readonly number[]).includes(n) ? n : null;
};

// With a userId the credit goes to that existing account; without one, paying opens a new account
export async function startCreditTopUp(ctx: PaidContext, stripe: StripeConfig, amount: unknown, userId: number | null): Promise<TopUpStart> {
  const usd = parseTopUpUsd(amount);
  if (usd === null) return { status: 400, error: `Choose a top-up of ${TOP_UP_USD.map((n) => `$${n}`).join(', ')}.` };
  try {
    const session = await createCheckoutSession(stripe, {
      mode: 'payment',
      line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: usd * 100, product_data: { name: `AgentPulse credit: $${usd}` } } }],
      success_url: `${ctx.publicUrl}/credit/done?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${ctx.publicUrl}/credit`,
      metadata: { kind: 'credit', usd: String(usd), userId: userId === null ? '' : String(userId) },
    });
    return session.url ? { url: session.url } : { status: 502, error: 'The card processor did not return a checkout page. Try again.' };
  } catch (err) {
    console.error(JSON.stringify({ stripe_credit_checkout_failed: err instanceof Error ? err.message : String(err) }));
    return { status: 502, error: 'Could not reach the card processor. Try again in a minute.' };
  }
}

export const topUpPaidInFull = (s: CheckoutSession): boolean => {
  const usd = parseTopUpUsd(s.metadata?.usd);
  return usd !== null && s.payment_status === 'paid' && s.currency === 'usd' && s.amount_total === usd * 100;
};

// Synchronous from check to write, like site purchases, so the webhook and the success page can't both credit one payment
export function applyTopUp(ctx: PaidContext, s: CheckoutSession): CheckoutRecord {
  const checkouts = cardCheckoutsFor(ctx.store.db);
  const done = checkouts.get(s.id);
  if (done) return done;
  const usd = parseTopUpUsd(s.metadata.usd)!;
  const existing = Number(s.metadata.userId) || 0;
  const user = existing && ctx.store.getUserById(existing) ? ctx.store.getUserById(existing)! : ctx.store.createAccountUser('credit');
  const email = s.customer_details?.email ?? null;
  creditLedgerFor(ctx.store.db).add(user.id, usd * 100, 'topup', `stripe:${s.id}`);
  ctx.store.recordPayment({
    paymentHash: `stripe:${s.id}`, payer: email ?? 'card', usd, network: 'stripe', kind: 'credit', plan: 'credit',
    transactionId: s.payment_intent ?? '', settlement: 'settled', userId: user.id, siteId: null,
  });
  checkouts.add({ sessionId: s.id, kind: 'credit', siteId: '', outcome: user.id === existing ? 'credited' : 'opened', userId: user.id, email });
  return checkouts.get(s.id)!;
}
