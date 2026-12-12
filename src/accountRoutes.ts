import type { IncomingMessage, ServerResponse } from 'node:http';
import { renderAccountLinkUnknown, renderContactConfirmed, renderNewToken, renderRecoverConfirm, renderRecoverForm } from './accountPages.ts';
import { accountContactsFor } from './accountContacts.ts';
import { accountRecoveriesFor } from './accountRecoveries.ts';
import { type AccountMailContext, finishRecovery, requestRecoveryEmail, startRecovery } from './accountRecovery.ts';
import type { PublicPageLinks } from './publicPage.ts';

export interface AccountRouteIo {
  mail: AccountMailContext;
  links: PublicPageLinks;
  // Null when the request has no token or session, or uses the server's operator token, which has no account of its own
  userId: number | null;
  readBody: () => Promise<string>;
}

function html(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function jsonEmail(io: AccountRouteIo): Promise<string | null> {
  try {
    const parsed = JSON.parse((await io.readBody()) || '{}') as { email?: unknown };
    return typeof parsed.email === 'string' ? parsed.email.trim() : '';
  } catch {
    return null;
  }
}

async function accountEmailApi(io: AccountRouteIo, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (io.userId === null) return json(res, 401, { error: 'Send your API token: Authorization: Bearer <token>' });
  const contacts = accountContactsFor(io.mail.store.db);
  if (req.method === 'GET') {
    const c = contacts.get(io.userId);
    return json(res, 200, { email: c?.email ?? null, confirmed: Boolean(c?.confirmedAt) });
  }
  if (req.method === 'DELETE') return json(res, 200, { removed: contacts.remove(io.userId) });
  if (req.method !== 'PUT') return json(res, 405, { error: 'Use GET, PUT or DELETE' });
  const email = await jsonEmail(io);
  if (email === null) return json(res, 400, { error: 'Body must be JSON: {"email":"owner@example.com"}' });
  const answer = await requestRecoveryEmail(io.mail, io.userId, email);
  json(res, answer.status, answer.status < 400 ? { message: answer.message } : { error: answer.message });
}

async function recoverRequest(io: AccountRouteIo, req: IncomingMessage, res: ServerResponse, viaApi: boolean): Promise<void> {
  const email = viaApi ? await jsonEmail(io) : (new URLSearchParams(await io.readBody()).get('email') ?? '').trim();
  const answer = await startRecovery(io.mail, email ?? '');
  if (viaApi) return json(res, answer.status, answer.status < 400 ? { message: answer.message } : { error: answer.message });
  html(res, answer.status, renderRecoverForm(io.links, answer.message));
}

// Answers the account routes and returns true, or returns false for any other path
export async function accountRoute(io: AccountRouteIo, req: IncomingMessage, res: ServerResponse, pathname: string, url: URL): Promise<boolean> {
  const t = url.searchParams.get('t') ?? '';
  if (pathname === '/api/account/email') {
    await accountEmailApi(io, req, res);
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/account/recover') {
    await recoverRequest(io, req, res, true);
    return true;
  }
  if (req.method === 'GET' && pathname === '/account/confirm-email') {
    const c = accountContactsFor(io.mail.store.db).confirm(t);
    html(res, c ? 200 : 404, c ? renderContactConfirmed(c.email, io.links) : renderAccountLinkUnknown(io.links));
    return true;
  }
  if (pathname === '/account/recover') {
    if (req.method === 'POST') await recoverRequest(io, req, res, false);
    else html(res, 200, renderRecoverForm(io.links));
    return true;
  }
  // A GET only asks, so mail scanners that open every link can't spend it
  if (req.method === 'GET' && pathname === '/account/recover/new') {
    const usable = accountRecoveriesFor(io.mail.store.db).isUsable(t);
    html(res, usable ? 200 : 404, usable ? renderRecoverConfirm(t, io.links) : renderAccountLinkUnknown(io.links));
    return true;
  }
  if (req.method === 'POST' && pathname === '/account/recover/new') {
    const done = finishRecovery(io.mail.store, t);
    html(res, done ? 200 : 404, done ? renderNewToken(done.token, done.sites, io.links) : renderAccountLinkUnknown(io.links));
    return true;
  }
  return false;
}
