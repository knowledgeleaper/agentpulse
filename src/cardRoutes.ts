import type { IncomingMessage, ServerResponse } from 'node:http';
import { renderBuyPage, renderDonePage, renderPurchaseProblem } from './buyPage.ts';
import { readCheckoutForm, startCardCheckout } from './cardCheckout.ts';
import { claimAccount, purchaseView } from './cardClaim.ts';
import { cardCheckoutsFor } from './cardCheckouts.ts';
import { fulfilCardPayment } from './cardFulfilment.ts';
import type { PaidContext } from './planOffer.ts';
import type { PublicPageLinks } from './publicPage.ts';
import { reportMailer } from './reportMailer.ts';
import { normaliseSiteId } from './siteIds.ts';
import { suggestSiteId } from './siteIdSuggestions.ts';
import { type CheckoutSession, type StripeConfig, verifyWebhook } from './stripeClient.ts';

export interface CardRouteIo {
  ctx: PaidContext;
  stripe: StripeConfig;
  links: PublicPageLinks;
  headTags: () => string;
  readBody: () => Promise<string>;
  // Signs the buyer in once they've set a password
  sessionCookie: (userId: number) => string;
}

function html(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(body);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function webhook(io: CardRouteIo, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const raw = await io.readBody();
  const signature = req.headers['stripe-signature'];
  if (!io.stripe.webhookSecret || !verifyWebhook(io.stripe.webhookSecret, raw, Array.isArray(signature) ? signature[0] : signature)) {
    json(res, 400, { error: 'Bad signature' });
    return;
  }
  const event = JSON.parse(raw) as { type?: string; data?: { object?: CheckoutSession } };
  const session = event.data?.object;
  if ((event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') && session?.id) {
    await fulfilCardPayment(io.ctx, io.stripe, session);
  }
  json(res, 200, { received: true });
}

async function done(io: CardRouteIo, res: ServerResponse, sessionId: string, error?: string): Promise<void> {
  const view = await purchaseView(io.ctx, io.stripe, sessionId);
  if (typeof view === 'string') return html(res, view === 'unknown' ? 404 : 202, renderPurchaseProblem(view, io.links));
  html(res, error ? 400 : 200, renderDonePage(view, sessionId, io.ctx.publicUrl, io.links, error));
}

// Answers the card-payment routes and returns true, or returns false for any other path
export async function cardRoute(io: CardRouteIo, req: IncomingMessage, res: ServerResponse, pathname: string, url: URL): Promise<boolean> {
  const { ctx } = io;
  if (req.method === 'GET' && pathname === '/buy') {
    html(res, 200, renderBuyPage({ form: { siteId: suggestSiteId((id) => Boolean(ctx.store.getSite(id))) }, plans: ctx.plans, links: io.links, reports: Boolean(reportMailer()), headTags: io.headTags() }));
    return true;
  }
  if (req.method === 'GET' && pathname === '/buy/renew') {
    const form = { kind: 'renewal' as const, siteId: normaliseSiteId(url.searchParams.get('site')) };
    html(res, 200, renderBuyPage({ form, plans: ctx.plans, links: io.links, reports: false }));
    return true;
  }
  if (req.method === 'POST' && pathname === '/buy') {
    const form = readCheckoutForm(new URLSearchParams(await io.readBody()));
    const started = await startCardCheckout(ctx, io.stripe, form);
    if ('redirect' in started) {
      res.writeHead(303, { location: started.redirect });
      res.end();
    } else {
      html(res, started.status, renderBuyPage({ form, plans: ctx.plans, links: io.links, reports: Boolean(reportMailer()), error: started.error }));
    }
    return true;
  }
  if (req.method === 'GET' && pathname === '/buy/done') {
    await done(io, res, url.searchParams.get('session_id') ?? '');
    return true;
  }
  if (req.method === 'POST' && pathname === '/buy/done') {
    const form = new URLSearchParams(await io.readBody());
    const sessionId = form.get('session_id') ?? '';
    const claimed = claimAccount(ctx, sessionId, form.get('email') ?? '', form.get('password') ?? '');
    if ('error' in claimed) {
      await done(io, res, sessionId, cardCheckoutsFor(ctx.store.db).get(sessionId) ? claimed.error : undefined);
      return true;
    }
    res.writeHead(303, { location: '/', 'set-cookie': io.sessionCookie(claimed.userId) });
    res.end();
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/stripe/webhook') {
    await webhook(io, req, res);
    return true;
  }
  return false;
}
