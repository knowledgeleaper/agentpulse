import { accountContactsFor } from './accountContacts.ts';
import { expiryEmail } from './expiryEmail.ts';
import { expiryReminderLogFor } from './expiryReminderLog.ts';
import { runHourly } from './hourlyJob.ts';
import type { ReportRunContext } from './reportSender.ts';
import { reportSubscriptionsFor } from './reportSubscriptions.ts';
import { plansEndingBetween, siteMailRecipients } from './siteContacts.ts';

export const REMIND_DAYS_BEFORE = 3;

export async function sendExpiryReminders(ctx: ReportRunContext, now = new Date()): Promise<{ sent: number; failed: number }> {
  const db = ctx.store.db;
  // The recipient query reads these tables, so make sure they exist on a fresh database
  accountContactsFor(db);
  reportSubscriptionsFor(db);
  const log = expiryReminderLogFor(db);
  const ending = plansEndingBetween(db, now.toISOString(), new Date(now.getTime() + REMIND_DAYS_BEFORE * 86_400_000).toISOString());
  let sent = 0;
  let failed = 0;
  for (const plan of ending) {
    if (log.sent(plan.siteId, plan.paidUntil)) continue;
    const recipients = siteMailRecipients(db, plan.siteId);
    try {
      for (const to of recipients) await ctx.mailer.send(expiryEmail(to, plan, ctx.publicUrl));
      log.record(plan.siteId, plan.paidUntil, recipients.length, now.toISOString());
      sent += recipients.length;
    } catch (err) {
      failed++;
      console.error(JSON.stringify({ expiry_reminder_failed: plan.siteId, error: err instanceof Error ? err.message : String(err) }));
    }
  }
  if (sent || failed) console.log(JSON.stringify({ expiry_reminders: { sent, failed } }));
  return { sent, failed };
}

export const scheduleExpiryReminders = (ctx: ReportRunContext) => runHourly(() => sendExpiryReminders(ctx));
