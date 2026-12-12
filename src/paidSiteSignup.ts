import { notifyAdmin } from './adminNotifier.ts';
import { SITE_SIGNUP_DESCRIPTION, SITE_SIGNUP_ROUTE, siteSignupBazaar } from './bazaar.ts';
import { type PaidContext, planLabel, planOffer } from './planOffer.ts';
import { extendedUntil, parsePlan, PLAN_CHOICES, type PlanId } from './plans.ts';
import { normaliseSiteId, SITE_ID_PATTERN } from './siteIds.ts';
import { suggestSiteId } from './siteIdSuggestions.ts';
import type { UpsertSiteInput } from './types.ts';
import { challenge, charge, type HttpReply, reply } from './x402Charge.ts';
import { selling } from './x402.ts';

export interface SignupInput { site: UpsertSiteInput; plan: PlanId }

export function parseSignup(raw: string): SignupInput {
  const parsed = JSON.parse(raw || '{}') as Partial<UpsertSiteInput> & { plan?: unknown };
  const siteId = normaliseSiteId(parsed.siteId);
  if (!SITE_ID_PATTERN.test(siteId)) {
    throw new Error('siteId is required: 1-64 letters, numbers, ".", "_" or "-" (stored in lowercase)');
  }
  const plan = parsePlan(parsed.plan);
  if (!plan) throw new Error(`plan must be one of ${PLAN_CHOICES}`);
  const name = typeof parsed.name === 'string' ? parsed.name.trim().slice(0, 120) : undefined;
  const domain = typeof parsed.domain === 'string' ? parsed.domain.trim().slice(0, 253) : undefined;
  return { site: { siteId, name, domain }, plan };
}

function isEmptyProbe(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw || '{}');
    return !parsed || typeof parsed !== 'object' || !('siteId' in parsed);
  } catch {
    return false;
  }
}

function probeChallenge(ctx: PaidContext): HttpReply {
  const plan = ctx.plans.monthly;
  const example = { siteId: 'my-site', name: 'My Site', domain: 'example.com', plan: plan.id };
  const offer = planOffer(ctx, plan, SITE_SIGNUP_ROUTE, SITE_SIGNUP_DESCRIPTION, { bazaar: siteSignupBazaar(example) });
  return challenge(offer, `Create a site: ${planLabel(plan)} (or "weekly"/"annual"), up to 100,000 events a month. ` +
    `POST JSON {"siteId":"my-site","plan":"monthly"} and pay with a PAYMENT-SIGNATURE header`);
}

export async function paidSiteSignup(ctx: PaidContext, rawBody: string, paymentHeader: string | undefined): Promise<HttpReply> {
  if (!selling(ctx.config)) {
    return reply(401, { error: 'Authentication required. Paid sign-up is not configured on this server.' });
  }

  // Scanners and validators probe with an empty POST: show them the standard offer, but never take a payment for it
  if (!paymentHeader && isEmptyProbe(rawBody)) return probeChallenge(ctx);

  let input: SignupInput;
  try {
    input = parseSignup(rawBody);
  } catch (err) {
    return reply(400, { error: err instanceof Error ? err.message : 'Invalid site payload' });
  }
  // Refuse before payment so nobody pays for a name that is taken
  if (ctx.store.getSite(input.site.siteId)) {
    const suggestion = suggestSiteId((id) => Boolean(ctx.store.getSite(id)));
    return reply(409, { error: `Site '${input.site.siteId}' already exists`, suggestion });
  }

  const plan = ctx.plans[input.plan];
  const offer = planOffer(ctx, plan, SITE_SIGNUP_ROUTE, SITE_SIGNUP_DESCRIPTION, {
    bazaar: siteSignupBazaar({ ...input.site, plan: plan.id }),
  });
  const paidUntil = extendedUntil(null, plan.days);

  const outcome = await charge(
    ctx.store,
    ctx.config,
    offer,
    paymentHeader,
    `Create site '${input.site.siteId}': ${planLabel(plan)}, up to 100,000 events a month. Pay with a PAYMENT-SIGNATURE header`,
    {
      fulfil: (payer) => ctx.store.provisionAgentSite(input.site, payer, { plan: plan.id, paidUntil }),
      undo: (granted) => ctx.store.removeAgentSite(granted.user.id, granted.site.siteId),
      record: (granted, receipt) =>
        ctx.store.recordPayment({
          paymentHash: receipt.paymentHash, payer: receipt.payer, usd: plan.usd, network: offer.reqs.network,
          kind: 'signup', plan: plan.id, transactionId: receipt.transaction, settlement: receipt.settlement,
          userId: granted.user.id, siteId: granted.site.siteId,
        }),
    }
  );
  if (!outcome.paid) return outcome.reply;

  const { site, token } = outcome.granted;
  void notifyAdmin(ctx.publicUrl, { kind: 'site', via: 'usdc', siteId: site.siteId, plan: plan.id, usd: plan.usd, paidUntil,
    detail: `Paid by ${outcome.receipt.payer}` });
  return reply(201, {
    site,
    token,
    plan: { id: plan.id, paidUntil, renew: `${ctx.publicUrl}/api/sites/${site.siteId}/renew` },
    mcp: { url: `${ctx.publicUrl}/mcp`, transport: 'streamable-http', header: `Authorization: Bearer ${token}` },
    tracker: `<script src="${ctx.publicUrl}/tracker.js" data-site="${site.siteId}" data-endpoint="${ctx.publicUrl}/api/ingest" defer></script>`,
    payment: { payer: outcome.receipt.payer, usd: plan.usd, transaction: outcome.receipt.transaction || null, settlement: outcome.receipt.settlement },
  }, outcome.headers);
}
