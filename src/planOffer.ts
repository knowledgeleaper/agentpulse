import type { AnalyticsStore } from './db.ts';
import type { Plan, PlanId } from './plans.ts';
import { type Offer, type X402Config, requirements } from './x402.ts';

export interface PaidContext {
  store: AnalyticsStore;
  config: X402Config;
  plans: Record<PlanId, Plan>;
  publicUrl: string;
  contactEmail?: string;
  // Set only once the source is public; every open-source or self-host claim depends on it
  repoUrl?: string;
  // Stripe keys are configured, so people can pay by card at /buy
  cardCheckout?: boolean;
}

export function planOffer(
  ctx: PaidContext,
  plan: Plan,
  path: string,
  description: string,
  extensions: Record<string, unknown> = {}
): Offer {
  return {
    reqs: requirements(ctx.config, plan.usd),
    resource: { url: `${ctx.publicUrl}${path}`, description, mimeType: 'application/json' },
    extensions,
  };
}

export const planLabel = (plan: Plan) => `$${plan.usd.toFixed(2)} USDC for ${plan.days} days (${plan.id})`;
