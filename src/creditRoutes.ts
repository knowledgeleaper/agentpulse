import type { IncomingMessage, ServerResponse } from 'node:http';
import { creditLedgerFor } from './creditLedger.ts';
import { renderCreditDone, renderCreditPage, renderCreditProblem } from './creditPages.ts';
import { creditSummary } from './creditSummary.ts';
import { startCreditTopUp } from './creditTopUp.ts';
import { creditDoneView } from './creditView.ts';
import type { PaidContext } from './planOffer.ts';
import type { PublicPageLinks } from './publicPage.ts';
import type { StripeConfig } from './stripeClient.ts';
import type { UserRecord } from './types.ts';

export interface CreditRouteIo {
  ctx: PaidContext;
  stripe: StripeConfig;
  links: PublicPageLinks;
  // The signed-in account, if any: a top-up then adds to it instead of opening a new one
  user: UserRecord | null;
  headTags: () => string;
  readBody: () => Promise<string>;
}

const MAX_DAILY_CAP_USD = 500;

function send(res: ServerResponse, status: number, type: 'html' | 'json', body: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': `${type === 'html' ? 'text/html' : 'application/json'}; charset=utf-8`, 'cache-control': 'no-store', ...headers });
  res.end(body);
}
const json = (res: ServerResponse, status: number, body: unknown) => send(res, status, 'json', JSON.stringify(body));

async function readJson(io: CreditRouteIo): Promise<Record<string, unknown> | null> {
  try {
    const parsed = JSON.parse((await io.readBody()) || '{}');
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

async function formTopUp(io: CreditRouteIo, res: ServerResponse): Promise<void> {
  const form = new URLSearchParams(await io.readBody());
  const started = await startCreditTopUp(io.ctx, io.stripe, form.get('usd'), io.user?.id ?? null);
  if ('url' in started) return send(res, 303, 'html', '', { location: started.url });
  send(res, started.status, 'html', renderCreditPage({ plans: io.ctx.plans, links: io.links, topUpFor: io.user?.email, error: started.error }));
}

async function apiRoute(io: CreditRouteIo, req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
  const user = io.user;
  if (!user) return json(res, 401, { error: 'Send your API token: Authorization: Bearer <token>' });
  if (req.method === 'GET' && pathname === '/api/credit') {
    const summary = creditSummary(io.ctx.store, user.id, io.ctx.publicUrl);
    return summary ? json(res, 200, summary) : json(res, 404, { error: 'This account has no credit yet.', topUp: `POST ${io.ctx.publicUrl}/api/credit/topup {"usd":10}` });
  }
  const body = await readJson(io);
  if (!body) return json(res, 400, { error: 'Body must be JSON' });
  if (req.method === 'POST' && pathname === '/api/credit/topup') {
    const started = await startCreditTopUp(io.ctx, io.stripe, body.usd, user.id);
    return 'url' in started
      ? json(res, 201, { url: started.url, note: 'Send this link to your owner; the credit is added to this account once they pay.' })
      : json(res, started.status, { error: started.error });
  }
  if (req.method === 'PUT' && pathname === '/api/credit/limit') {
    const cap = body.dailyCapUsd;
    const valid = cap === null || (typeof cap === 'number' && cap >= 0 && cap <= MAX_DAILY_CAP_USD);
    if (!valid) return json(res, 400, { error: `dailyCapUsd must be a number from 0 to ${MAX_DAILY_CAP_USD}, or null for no cap` });
    if (!creditLedgerFor(io.ctx.store.db).hasAccount(user.id)) return json(res, 404, { error: 'This account has no credit yet.' });
    creditLedgerFor(io.ctx.store.db).setDailyCap(user.id, cap === null ? null : Math.round((cap as number) * 100));
    return json(res, 200, creditSummary(io.ctx.store, user.id, io.ctx.publicUrl));
  }
  json(res, 404, { error: 'Not found' });
}

// Answers the prepaid-credit routes and returns true, or returns false for any other path
export async function creditRoute(io: CreditRouteIo, req: IncomingMessage, res: ServerResponse, pathname: string, url: URL): Promise<boolean> {
  if (pathname.startsWith('/api/credit')) {
    await apiRoute(io, req, res, pathname);
    return true;
  }
  if (req.method === 'GET' && pathname === '/credit') {
    send(res, 200, 'html', renderCreditPage({ plans: io.ctx.plans, links: io.links, topUpFor: io.user?.email, headTags: io.headTags() }));
    return true;
  }
  if (req.method === 'POST' && pathname === '/credit') {
    await formTopUp(io, res);
    return true;
  }
  if (req.method === 'GET' && pathname === '/credit/done') {
    const view = await creditDoneView(io.ctx, io.stripe, url.searchParams.get('session_id') ?? '');
    if (typeof view === 'string') send(res, view === 'unknown' ? 404 : 202, 'html', renderCreditProblem(view, io.links));
    else send(res, 200, 'html', renderCreditDone(view, io.ctx.publicUrl, io.links));
    return true;
  }
  return false;
}
