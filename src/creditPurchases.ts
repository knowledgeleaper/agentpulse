import { notifyAdmin } from './adminNotifier.ts';
import { cents } from './cardPlans.ts';
import { creditLedgerFor } from './creditLedger.ts';
import { type CreditRefusal, spendCredit } from './creditSpend.ts';
import { parseSignup, type SignupInput } from './paidSiteSignup.ts';
import type { PaidContext } from './planOffer.ts';
import { extendedUntil, parsePlan, PLAN_CHOICES } from './plans.ts';
import { suggestSiteId } from './siteIdSuggestions.ts';
import type { UserRecord } from './types.ts';
import { type HttpReply, reply } from './x402Charge.ts';

export interface CreditNote { balanceUsd: number; reason: CreditRefusal; dailyCapUsd: number | null; topUp: string }
// A reply when credit settled it; otherwise the x402 offer goes ahead, carrying a note when there is an account
export type CreditAttempt = { reply: HttpReply } | { fallback: CreditNote | null };

const usd = (c: number) => c / 100;

function note(ctx: PaidContext, userId: number, reason: CreditRefusal, balanceCents: number): CreditNote {
  const cap = creditLedgerFor(ctx.store.db).dailyCapCents(userId);
  return {
    balanceUsd: usd(balanceCents),
    reason,
    dailyCapUsd: cap === null ? null : usd(cap),
    topUp: `POST ${ctx.publicUrl}/api/credit/topup {"usd":10|25|50} returns a card payment link for your owner, or pay this 402 in USDC`,
  };
}

export function creditSiteSignup(ctx: PaidContext, user: UserRecord, rawBody: string): CreditAttempt {
  if (!creditLedgerFor(ctx.store.db).hasAccount(user.id)) return { fallback: null };
  let input: SignupInput;
  try {
    input = parseSignup(rawBody);
  } catch (err) {
    return { reply: reply(400, { error: err instanceof Error ? err.message : 'Invalid site payload' }) };
  }
  const { siteId } = input.site;
  if (ctx.store.getSite(siteId)) {
    return { reply: reply(409, { error: `Site '${siteId}' already exists`, suggestion: suggestSiteId((id) => Boolean(ctx.store.getSite(id))) }) };
  }
  const plan = ctx.plans[input.plan];
  const paidUntil = extendedUntil(null, plan.days);
  const spent = spendCredit(ctx.store.db, { userId: user.id, cents: cents(plan), kind: 'site', ref: siteId },
    () => ctx.store.addOwnedSite(input.site, user.id, { plan: plan.id, paidUntil }));
  if (!spent.ok) return { fallback: note(ctx, user.id, spent.reason, spent.balanceCents) };
  void notifyAdmin(ctx.publicUrl, { kind: 'site', via: 'credit', siteId, plan: plan.id, usd: plan.usd, paidUntil });
  const u = ctx.publicUrl;
  return {
    reply: reply(201, {
      site: spent.granted,
      plan: { id: plan.id, paidUntil, renew: `${u}/api/sites/${siteId}/renew` },
      credit: { spentUsd: plan.usd, balanceUsd: usd(spent.balanceCents) },
      note: 'Paid from your FetchedBy credit. Use the same token for this site.',
      tracker: `<script src="${u}/tracker.js" data-site="${siteId}" data-endpoint="${u}/api/ingest" defer></script>`,
    }),
  };
}

// Only the site's own members spend credit on it; anyone else can still pay the x402 renewal
export function creditRenewal(ctx: PaidContext, user: UserRecord, siteId: string, planParam: unknown): CreditAttempt {
  const current = ctx.store.getSubscription(siteId);
  if (!current || !creditLedgerFor(ctx.store.db).hasAccount(user.id) || !ctx.store.canAccessSite(user, siteId, 'viewer')) return { fallback: null };
  const planId = parsePlan(planParam);
  if (!planId) return { reply: reply(400, { error: `plan must be one of ${PLAN_CHOICES}` }) };
  const plan = ctx.plans[planId];
  const spent = spendCredit(ctx.store.db, { userId: user.id, cents: cents(plan), kind: 'renewal', ref: siteId }, () => {
    const paidUntil = extendedUntil(ctx.store.getSubscription(siteId)!.paidUntil, plan.days);
    ctx.store.setPaidUntil(siteId, plan.id, paidUntil);
    return paidUntil;
  });
  if (!spent.ok) return { fallback: note(ctx, user.id, spent.reason, spent.balanceCents) };
  void notifyAdmin(ctx.publicUrl, { kind: 'renewal', via: 'credit', siteId, plan: plan.id, usd: plan.usd, paidUntil: spent.granted });
  return { reply: reply(200, { siteId, plan: plan.id, paidUntil: spent.granted, credit: { spentUsd: plan.usd, balanceUsd: usd(spent.balanceCents) } }) };
}
