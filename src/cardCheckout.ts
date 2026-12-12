import { cents, parseCardPlan } from './cardPlans.ts';
import type { PaidContext } from './planOffer.ts';
import { normaliseSiteId, SITE_ID_PATTERN, SITE_ID_RULE } from './siteIds.ts';
import { suggestSiteId } from './siteIdSuggestions.ts';
import { createCheckoutSession, type StripeConfig } from './stripeClient.ts';

export interface CheckoutForm { kind: 'signup' | 'renewal'; siteId: string; name: string; domain: string; plan: string; reports: boolean }
export type CheckoutStart = { redirect: string } | { status: number; error: string };

export function readCheckoutForm(form: URLSearchParams): CheckoutForm {
  return {
    kind: form.get('kind') === 'renewal' ? 'renewal' : 'signup',
    siteId: normaliseSiteId(form.get('siteId')),
    name: (form.get('name') ?? '').trim().slice(0, 120),
    domain: (form.get('domain') ?? '').trim().slice(0, 253),
    plan: form.get('plan') ?? 'monthly',
    reports: form.get('reports') === '1',
  };
}

// Refuses before Stripe is involved, so nobody is sent to pay for a name that's taken or a site that doesn't exist
function refusal(ctx: PaidContext, f: CheckoutForm): string | undefined {
  if (!parseCardPlan(f.plan)) return 'Choose a plan.';
  if (!SITE_ID_PATTERN.test(f.siteId)) return SITE_ID_RULE;
  if (f.kind === 'signup' && ctx.store.getSite(f.siteId)) {
    return `The site ID "${f.siteId}" is taken. How about "${suggestSiteId((id) => Boolean(ctx.store.getSite(id)))}"?`;
  }
  if (f.kind === 'renewal' && !ctx.store.getSubscription(f.siteId)) return `"${f.siteId}" has no paid plan to renew.`;
  return undefined;
}

export async function startCardCheckout(ctx: PaidContext, stripe: StripeConfig, f: CheckoutForm): Promise<CheckoutStart> {
  const problem = refusal(ctx, f);
  if (problem) return { status: 400, error: problem };
  const plan = ctx.plans[parseCardPlan(f.plan)!];
  const what = f.kind === 'signup' ? 'new site' : 'renewal';
  const back = f.kind === 'signup' ? '/buy' : `/buy/renew?site=${encodeURIComponent(f.siteId)}`;
  try {
    const session = await createCheckoutSession(stripe, {
      mode: 'payment',
      line_items: [{
        quantity: 1,
        price_data: { currency: 'usd', unit_amount: cents(plan), product_data: { name: `AgentPulse ${what}: ${f.siteId}, ${plan.days} days` } },
      }],
      success_url: `${ctx.publicUrl}/buy/done?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${ctx.publicUrl}${back}`,
      metadata: { kind: f.kind, siteId: f.siteId, name: f.name, domain: f.domain, plan: plan.id, reports: f.reports ? '1' : '0' },
    });
    return session.url ? { redirect: session.url } : { status: 502, error: 'The card processor did not return a checkout page. Try again.' };
  } catch (err) {
    console.error(JSON.stringify({ stripe_checkout_failed: err instanceof Error ? err.message : String(err) }));
    return { status: 502, error: 'Could not reach the card processor. Try again in a minute.' };
  }
}
