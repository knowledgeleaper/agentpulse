import type { IncomingMessage, ServerResponse } from 'node:http';
import { accountContactsFor } from './accountContacts.ts';
import type { PublicPageLinks } from './publicPage.ts';
import { renderReportConfirmed, renderReportLinkUnknown, renderUnsubscribeAsk, renderUnsubscribed } from './reportPages.ts';
import { requestWeeklyReport, type ReportSignupContext } from './reportSignup.ts';
import { reportSubscriptionsFor } from './reportSubscriptions.ts';
import { siteMemberIds } from './siteContacts.ts';

export interface ReportRouteIo {
  signup: ReportSignupContext;
  links: PublicPageLinks;
  signedIn: boolean;
  canReadSite: (siteId: string) => boolean;
  readBody: () => Promise<string>;
}

const REPORTS_API = /^\/api\/sites\/([^/]+)\/reports$/;

function html(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function apiSubscribe(io: ReportRouteIo, res: ServerResponse, siteId: string): Promise<void> {
  if (!io.signedIn) return json(res, 401, { error: 'Send your API token: Authorization: Bearer <token>' });
  if (!io.canReadSite(siteId)) return json(res, 403, { error: `Access denied for site '${siteId}'` });
  let email = '';
  try {
    const parsed = JSON.parse((await io.readBody()) || '{}') as { email?: unknown };
    email = typeof parsed.email === 'string' ? parsed.email.trim() : '';
  } catch {
    return json(res, 400, { error: 'Body must be JSON: {"email":"you@example.com"}' });
  }
  const outcome = await requestWeeklyReport(io.signup, siteId, email);
  json(res, outcome.status, outcome.status < 400 ? { message: outcome.message } : { error: outcome.message });
}

// Answers the weekly-report routes and returns true, or returns false for any other path
export async function reportRoute(io: ReportRouteIo, req: IncomingMessage, res: ServerResponse, pathname: string, url: URL): Promise<boolean> {
  const subs = reportSubscriptionsFor(io.signup.store.db);
  const token = url.searchParams.get('t') ?? '';
  if (req.method === 'GET' && pathname === '/reports/confirm') {
    const sub = subs.confirm(token);
    if (sub) accountContactsFor(io.signup.store.db).confirmPending(siteMemberIds(io.signup.store.db, sub.siteId), sub.email);
    html(res, sub ? 200 : 404, sub ? renderReportConfirmed(sub.siteId, sub.email, io.links) : renderReportLinkUnknown(io.links));
    return true;
  }
  // A GET only asks, so mail scanners that open every link can't unsubscribe anyone
  if (req.method === 'GET' && pathname === '/reports/unsubscribe') {
    const sub = subs.byToken(token);
    html(res, sub ? 200 : 404, sub ? renderUnsubscribeAsk(sub.siteId, token, io.links) : renderReportLinkUnknown(io.links));
    return true;
  }
  if (req.method === 'POST' && pathname === '/reports/unsubscribe') {
    subs.remove(token);
    html(res, 200, renderUnsubscribed(io.links));
    return true;
  }
  const api = REPORTS_API.exec(pathname);
  if (req.method === 'POST' && api) {
    await apiSubscribe(io, res, decodeURIComponent(api[1]).toLowerCase());
    return true;
  }
  return false;
}
