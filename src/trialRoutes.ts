import type { IncomingMessage, ServerResponse } from 'node:http';
import { noteRecoveryEmail, requestRecoveryEmail } from './accountRecovery.ts';
import { notifyAdmin } from './adminNotifier.ts';
import { startTrial, TRIAL_DAYS, type TrialRequest } from './freeTrial.ts';
import type { PaidContext } from './planOffer.ts';
import type { PublicPageLinks } from './publicPage.ts';
import { requestWeeklyReport } from './reportSignup.ts';
import type { Mailer } from './sesMail.ts';
import { normaliseSiteId } from './siteIds.ts';
import { suggestSiteId } from './siteIdSuggestions.ts';
import type { TrialLimit } from './trialLimit.ts';
import { renderTrialPage, renderTrialStarted } from './trialPage.ts';

export interface TrialRouteIo {
  ctx: PaidContext;
  limit: TrialLimit;
  links: PublicPageLinks;
  // The visitor's network address, used only for the one-trial-a-day check
  address: string;
  // Present when mail is configured, so the form can offer the weekly report
  mailer: Mailer | null;
  headTags: () => string;
  readBody: () => Promise<string>;
  sessionCookie: (userId: number) => string;
}

const field = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

function trialRequest(source: Record<string, unknown>): TrialRequest {
  return {
    siteId: normaliseSiteId(source.siteId).slice(0, 64),
    name: field(source.name, 120),
    domain: field(source.domain, 253),
    email: field(source.email, 254),
    password: typeof source.password === 'string' ? source.password : '',
    reports: source.reports === '1' || source.reports === true,
  };
}

const freeSiteId = (io: TrialRouteIo) => suggestSiteId((id) => Boolean(io.ctx.store.getSite(id)));

function send(res: ServerResponse, status: number, type: string, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', ...headers });
  res.end(body);
}

async function formTrial(io: TrialRouteIo, res: ServerResponse): Promise<void> {
  const request = trialRequest(Object.fromEntries(new URLSearchParams(await io.readBody())));
  if (!io.mailer) request.reports = false;
  const outcome = startTrial(io.ctx.store, io.limit, request, io.address);
  if ('error' in outcome) {
    send(res, outcome.status, 'text/html', renderTrialPage({ days: TRIAL_DAYS, links: io.links, reports: Boolean(io.mailer), form: { ...request, password: '' }, error: outcome.error }));
    return;
  }
  void notifyAdmin(io.ctx.publicUrl, { kind: 'trial', via: 'free', siteId: outcome.siteId, plan: 'trial', paidUntil: outcome.paidUntil,
    email: request.email || null, reports: request.reports, detail: 'Started from the /try form' });
  const signedIn = Boolean(request.email && request.password);
  const reportNote = io.mailer && request.reports
    ? (await requestWeeklyReport({ store: io.ctx.store, mailer: io.mailer, publicUrl: io.ctx.publicUrl }, outcome.siteId, request.email)).message
    : undefined;
  // With the report ticked, its confirmation link also confirms the recovery email, so the owner gets one email, not two
  if (io.mailer && request.email && request.reports) noteRecoveryEmail(io.ctx.store, outcome.userId, request.email);
  else if (io.mailer && request.email) await requestRecoveryEmail({ store: io.ctx.store, mailer: io.mailer, publicUrl: io.ctx.publicUrl }, outcome.userId, request.email);
  const headers: Record<string, string> = signedIn ? { 'set-cookie': io.sessionCookie(outcome.userId) } : {};
  send(res, 201, 'text/html', renderTrialStarted({ ...outcome, signedIn, reportNote, publicUrl: io.ctx.publicUrl, links: io.links }), headers);
}

async function apiTrial(io: TrialRouteIo, res: ServerResponse): Promise<void> {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse((await io.readBody()) || '{}') as Record<string, unknown>;
  } catch {
    send(res, 400, 'application/json', JSON.stringify({ error: 'Body must be JSON: {"siteId":"my-site"}' }));
    return;
  }
  const request = { ...trialRequest(parsed), email: '', password: '', reports: false };
  // An agent that doesn't care what its site is called gets a generated name
  if (!request.siteId) request.siteId = freeSiteId(io);
  const outcome = startTrial(io.ctx.store, io.limit, request, io.address);
  if ('error' in outcome) {
    send(res, outcome.status, 'application/json', JSON.stringify({ error: outcome.error }));
    return;
  }
  void notifyAdmin(io.ctx.publicUrl, { kind: 'trial', via: 'free', siteId: outcome.siteId, plan: 'trial', paidUntil: outcome.paidUntil,
    detail: 'Started by an agent through POST /api/trial' });
  const u = io.ctx.publicUrl;
  send(res, 201, 'application/json', JSON.stringify({
    site: { siteId: outcome.siteId },
    token: outcome.token,
    plan: { id: 'trial', paidUntil: outcome.paidUntil, renew: `${u}/api/sites/${outcome.siteId}/renew` },
    mcp: { url: `${u}/mcp`, transport: 'streamable-http', header: `Authorization: Bearer ${outcome.token}` },
    tracker: `<script src="${u}/tracker.js" data-site="${outcome.siteId}" data-endpoint="${u}/api/ingest" defer></script>`,
  }));
}

// Answers the trial routes and returns true, or returns false for any other path
export async function trialRoute(io: TrialRouteIo, req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> {
  if (req.method === 'GET' && pathname === '/try') {
    send(res, 200, 'text/html', renderTrialPage({ days: TRIAL_DAYS, links: io.links, reports: Boolean(io.mailer), form: { siteId: freeSiteId(io) }, headTags: io.headTags() }));
    return true;
  }
  if (req.method === 'POST' && pathname === '/try') {
    await formTrial(io, res);
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/trial') {
    await apiTrial(io, res);
    return true;
  }
  return false;
}
