import { notifyAdmin } from './adminNotifier.ts';
import { siteRenewalBazaar } from './bazaar.ts';
import { type PaidContext, planLabel, planOffer } from './planOffer.ts';
import { extendedUntil, isLapsed, parsePlan, PLAN_CHOICES } from './plans.ts';
import type { UserRecord } from './types.ts';
import { challenge, charge, type HttpReply, reply } from './x402Charge.ts';

export type PlanGate = { allowed: true; headers: Record<string, string> } | { allowed: false; reply: HttpReply };

const RENEW_DESCRIPTION = 'Renew an FetchedBy site: another 7 (weekly), 30 (monthly) or 365 (annual) days of dashboard and API access, up to 100,000 events a month.';

export const renewPath = (siteId: string) => `/api/sites/${encodeURIComponent(siteId)}/renew`;

async function chargeRenewal(
  ctx: PaidContext,
  siteId: string,
  planParam: unknown,
  paymentHeader: string | undefined,
  resourcePath: string,
  missingPaymentMessage: (label: string) => string
) {
  const planId = parsePlan(planParam);
  if (!planId) return { paid: false as const, reply: reply(400, { error: `plan must be one of ${PLAN_CHOICES}` }) };
  const plan = ctx.plans[planId];
  // Only the renew route is listed in the Bazaar; renewals paid on a read endpoint aren't a separate listing
  const listing = resourcePath === renewPath(siteId) ? { bazaar: siteRenewalBazaar(siteId, plan.id) } : {};
  const offer = planOffer(ctx, plan, resourcePath, RENEW_DESCRIPTION, listing);
  const outcome = await charge(ctx.store, ctx.config, offer, paymentHeader, missingPaymentMessage(planLabel(plan)), {
    fulfil: () => {
      const before = ctx.store.getSubscription(siteId)!;
      const paidUntil = extendedUntil(before.paidUntil, plan.days);
      ctx.store.setPaidUntil(siteId, plan.id, paidUntil);
      return { before, plan: plan.id, paidUntil };
    },
    undo: (granted) => ctx.store.setPaidUntil(siteId, granted.before.plan, granted.before.paidUntil),
    record: (_granted, receipt) =>
      ctx.store.recordPayment({
        paymentHash: receipt.paymentHash, payer: receipt.payer, usd: plan.usd, network: offer.reqs.network,
        kind: 'renewal', plan: plan.id, transactionId: receipt.transaction, settlement: receipt.settlement,
        userId: null, siteId,
      }),
  });
  if (outcome.paid) {
    void notifyAdmin(ctx.publicUrl, { kind: 'renewal', via: 'usdc', siteId, plan: plan.id, usd: plan.usd, paidUntil: outcome.granted.paidUntil,
      detail: `Paid by ${outcome.receipt.payer}` });
  }
  return outcome;
}

// Anyone may pay a site's renewal: it only extends access for the site's existing members
export async function renewSite(
  ctx: PaidContext,
  siteId: string,
  planParam: unknown,
  paymentHeader: string | undefined
): Promise<HttpReply> {
  const current = ctx.store.getSubscription(siteId);
  if (!current) {
    // Scanners probe with a placeholder siteId: show the offer, but never take a payment for a site without a plan
    if (paymentHeader) return reply(404, { error: `Site '${siteId}' has no paid plan to renew` });
    const planId = parsePlan(planParam);
    if (!planId) return reply(400, { error: `plan must be one of ${PLAN_CHOICES}` });
    const plan = ctx.plans[planId];
    return challenge(planOffer(ctx, plan, renewPath(siteId), RENEW_DESCRIPTION, { bazaar: siteRenewalBazaar(siteId, plan.id) }),
      `Renew a paid site: ${planLabel(plan)}. Use your own siteId in the path; '${siteId}' has no paid plan`);
  }
  const outcome = await chargeRenewal(ctx, siteId, planParam, paymentHeader, renewPath(siteId),
    (label) => `Renew site '${siteId}' (paid until ${current.paidUntil}): ${label}. Pay with a PAYMENT-SIGNATURE header`);
  if (!outcome.paid) return outcome.reply;
  return reply(200, { siteId, plan: outcome.granted.plan, paidUntil: outcome.granted.paidUntil, settlement: outcome.receipt.settlement }, outcome.headers);
}

// Lapsed paid sites keep collecting events; reading them answers 402 until renewed, and paying that 402 renews
export async function planGate(
  ctx: PaidContext,
  user: UserRecord,
  siteId: string,
  planParam: unknown,
  paymentHeader: string | undefined,
  requestPath: string
): Promise<PlanGate> {
  if (user.role === 'owner') return { allowed: true, headers: {} };
  const current = ctx.store.getSubscription(siteId);
  if (!current || !isLapsed(current.paidUntil)) return { allowed: true, headers: {} };
  const outcome = await chargeRenewal(ctx, siteId, planParam, paymentHeader, requestPath,
    (label) => `Site '${siteId}''s plan lapsed on ${current.paidUntil}; events are still being collected. ` +
      `Renew to read them: ${label}. Pay with a PAYMENT-SIGNATURE header, or POST ${renewPath(siteId)}` +
      (ctx.cardCheckout ? `, or by card at ${ctx.publicUrl}/buy/renew?site=${encodeURIComponent(siteId)}` : ''));
  return outcome.paid ? { allowed: true, headers: outcome.headers } : { allowed: false, reply: outcome.reply };
}
