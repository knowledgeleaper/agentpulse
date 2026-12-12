import { confirmationEmail } from './confirmationEmail.ts';
import type { AnalyticsStore } from './db.ts';
import { MAX_PER_SITE, reportSubscriptionsFor } from './reportSubscriptions.ts';
import type { Mailer } from './sesMail.ts';

export interface ReportSignupContext { store: AnalyticsStore; mailer: Mailer; publicUrl: string }
export type ReportSignupOutcome = { status: number; message: string };

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
export const looksLikeEmail = (email: string) => email.length <= 254 && EMAIL.test(email);

// Every address confirms by email first, so nobody can sign a stranger up for reports
export async function requestWeeklyReport(ctx: ReportSignupContext, siteId: string, email: string): Promise<ReportSignupOutcome> {
  if (!looksLikeEmail(email)) return { status: 400, message: 'Enter a valid email address for the weekly report.' };
  if (!ctx.store.getSite(siteId)) return { status: 404, message: `No site called "${siteId}".` };
  const result = reportSubscriptionsFor(ctx.store.db).subscribe(siteId, email);
  if (result.kind === 'confirmed') return { status: 200, message: `${email} already gets the weekly report for ${siteId}.` };
  if (result.kind === 'recently_asked') return { status: 202, message: `A confirmation email was sent to ${email} within the last hour. Check your inbox.` };
  if (result.kind === 'full') return { status: 409, message: `${siteId} already has ${MAX_PER_SITE} report addresses.` };
  try {
    await ctx.mailer.send(confirmationEmail(email, siteId, result.subscription.token, ctx.publicUrl));
  } catch (err) {
    console.error(JSON.stringify({ report_confirmation_failed: siteId, error: err instanceof Error ? err.message : String(err) }));
    return { status: 502, message: "The confirmation email couldn't be sent. Try again later." };
  }
  return { status: 202, message: `Check ${email} for a link to confirm the weekly report.` };
}
