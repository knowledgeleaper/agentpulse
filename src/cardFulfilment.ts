import { type CheckoutRecord, cardCheckoutsFor } from './cardCheckouts.ts';
import { accountContactsFor } from './accountContacts.ts';
import { notifyAdmin } from './adminNotifier.ts';
import { cents, parseCardPlan } from './cardPlans.ts';
import type { PaidContext } from './planOffer.ts';
import { applyTopUp, topUpPaidInFull } from './creditTopUp.ts';
import { extendedUntil } from './plans.ts';
import { reportMailer } from './reportMailer.ts';
import { requestWeeklyReport } from './reportSignup.ts';
import { type CheckoutSession, refundPayment, type StripeConfig } from './stripeClient.ts';

function paidInFull(ctx: PaidContext, s: CheckoutSession): boolean {
  if (s.metadata?.kind === 'credit') return topUpPaidInFull(s);
  const planId = parseCardPlan(s.metadata?.plan);
  return Boolean(planId) && s.payment_status === 'paid' && s.currency === 'usd' && s.amount_total === cents(ctx.plans[planId!]);
}

// Synchronous from check to write, so the webhook and the success page can't both fulfil one payment
function applyPayment(ctx: PaidContext, s: CheckoutSession): CheckoutRecord {
  const checkouts = cardCheckoutsFor(ctx.store.db);
  const done = checkouts.get(s.id);
  if (done) return done;

  const plan = ctx.plans[parseCardPlan(s.metadata.plan)!];
  const kind = s.metadata.kind === 'renewal' ? 'renewal' : 'signup';
  const siteId = s.metadata.siteId;
  const email = s.customer_details?.email ?? null;
  let outcome: CheckoutRecord['outcome'] = 'refunded';
  let userId: number | null = null;

  if (kind === 'signup' && !ctx.store.getSite(siteId)) {
    const paidUntil = extendedUntil(null, plan.days);
    const granted = ctx.store.provisionAgentSite({ siteId, name: s.metadata.name || undefined, domain: s.metadata.domain || undefined }, '0xcard', { plan: plan.id, paidUntil });
    userId = granted.user.id;
    outcome = 'provisioned';
  }
  const current = kind === 'renewal' ? ctx.store.getSubscription(siteId) : null;
  if (current) {
    ctx.store.setPaidUntil(siteId, plan.id, extendedUntil(current.paidUntil, plan.days));
    outcome = 'renewed';
  }
  if (outcome !== 'refunded') {
    ctx.store.recordPayment({
      paymentHash: `stripe:${s.id}`, payer: email ?? 'card', usd: plan.usd, network: 'stripe', kind, plan: plan.id,
      transactionId: s.payment_intent ?? '', settlement: 'settled', userId, siteId,
    });
  }
  checkouts.add({ sessionId: s.id, kind, siteId, outcome, userId, email });
  return checkouts.get(s.id)!;
}

// Returns undefined while the payment isn't complete
export async function fulfilCardPayment(ctx: PaidContext, stripe: StripeConfig, s: CheckoutSession): Promise<CheckoutRecord | undefined> {
  const already = cardCheckoutsFor(ctx.store.db).get(s.id);
  if (already) return already;
  if (!paidInFull(ctx, s)) return undefined;
  if (s.metadata.kind === 'credit') {
    const topUp = applyTopUp(ctx, s);
    if (topUp.outcome === 'opened' && topUp.userId !== null && topUp.email) accountContactsFor(ctx.store.db).setConfirmed(topUp.userId, topUp.email);
    void notifyAdmin(ctx.publicUrl, { kind: 'credit', via: 'card', usd: s.amount_total / 100, email: topUp.email,
      detail: topUp.outcome === 'opened' ? 'Opened a new credit account' : 'Added to an existing account' });
    return topUp;
  }
  const record = applyPayment(ctx, s);
  if (record.outcome === 'provisioned' && record.userId !== null && record.email) accountContactsFor(ctx.store.db).setConfirmed(record.userId, record.email);
  if (record.outcome !== 'refunded') {
    const plan = ctx.plans[parseCardPlan(s.metadata.plan)!];
    void notifyAdmin(ctx.publicUrl, { kind: record.outcome === 'renewed' ? 'renewal' : 'site', via: 'card', siteId: record.siteId, plan: plan.id,
      usd: plan.usd, paidUntil: ctx.store.getSubscription(record.siteId)?.paidUntil, email: record.email, reports: s.metadata.reports === '1' });
  }
  const mailer = reportMailer();
  // The address Stripe collected still confirms by email, like every other report sign-up
  if (record.outcome === 'provisioned' && s.metadata.reports === '1' && record.email && mailer) {
    await requestWeeklyReport({ store: ctx.store, mailer, publicUrl: ctx.publicUrl }, record.siteId, record.email);
  }
  // The site name was taken, or the renewed site deleted, between checkout and payment: give the money back
  if (record.outcome === 'refunded' && s.payment_intent) {
    await refundPayment(stripe, s.payment_intent).catch((err) =>
      console.error(JSON.stringify({ stripe_refund_failed: s.id, error: err instanceof Error ? err.message : String(err) })));
  }
  return record;
}
