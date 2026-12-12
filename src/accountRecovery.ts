import { contactConfirmationEmail, recoveryEmail } from './accountEmails.ts';
import { accountContactsFor } from './accountContacts.ts';
import { accountRecoveriesFor } from './accountRecoveries.ts';
import { apiTokensFor } from './apiTokens.ts';
import type { AnalyticsStore } from './db.ts';
import { looksLikeEmail } from './reportSignup.ts';
import type { Mailer, MailMessage } from './sesMail.ts';

export interface AccountMailContext { store: AnalyticsStore; mailer: Mailer; publicUrl: string }
export interface Answer { status: number; message: string }

// The same answer whether or not the address is known, so the form can't be used to test which emails have accounts
const RECOVERY_SENT = 'If that address is the confirmed recovery email of an account, a link to get a new token is on its way. It works once, for an hour.';

async function mailed(ctx: AccountMailContext, message: MailMessage): Promise<boolean> {
  try {
    await ctx.mailer.send(message);
    return true;
  } catch (err) {
    console.error(JSON.stringify({ account_mail_failed: message.subject, error: err instanceof Error ? err.message : String(err) }));
    return false;
  }
}

const badEmail = (email: string): Answer | null => (looksLikeEmail(email) ? null : { status: 400, message: 'Enter a valid email address.' });

// Saves the address unconfirmed; the weekly-report confirmation the owner is about to get will confirm it
export function noteRecoveryEmail(store: AnalyticsStore, userId: number, email: string): void {
  if (looksLikeEmail(email)) accountContactsFor(store.db).request(userId, email);
}

export async function requestRecoveryEmail(ctx: AccountMailContext, userId: number, email: string): Promise<Answer> {
  const bad = badEmail(email);
  if (bad) return bad;
  const asked = accountContactsFor(ctx.store.db).request(userId, email);
  if (asked.kind === 'confirmed') return { status: 200, message: `${email} is already this account's confirmed recovery email.` };
  if (asked.kind === 'recently_asked') return { status: 202, message: `A confirmation link was already sent to ${email} in the last hour.` };
  if (!(await mailed(ctx, contactConfirmationEmail(email, asked.token, ctx.publicUrl)))) {
    return { status: 502, message: 'The confirmation email could not be sent. Try again in a few minutes.' };
  }
  return { status: 202, message: `Sent a confirmation link to ${email}. Until it's clicked, the address can't be used to recover the account.` };
}

export async function startRecovery(ctx: AccountMailContext, email: string): Promise<Answer> {
  const bad = badEmail(email);
  if (bad) return bad;
  const recoveries = accountRecoveriesFor(ctx.store.db);
  for (const userId of accountContactsFor(ctx.store.db).confirmedUsers(email)) {
    const user = ctx.store.getUserById(userId);
    const token = user ? recoveries.start(userId) : null;
    if (!user || !token) continue;
    const sites = ctx.store.listSitesForUser(user).map((s) => s.siteId);
    await mailed(ctx, recoveryEmail(email, token, sites, ctx.publicUrl));
  }
  return { status: 202, message: RECOVERY_SENT };
}

export function finishRecovery(store: AnalyticsStore, link: string): { token: string; sites: string[] } | null {
  const userId = accountRecoveriesFor(store.db).use(link);
  const user = userId === null ? null : store.getUserById(userId);
  if (!user) return null;
  const { token } = apiTokensFor(store.db).rotate(user.id);
  return { token, sites: store.listSitesForUser(user).map((s) => s.siteId) };
}
