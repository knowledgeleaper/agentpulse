import { agenticTrends } from './agenticTrends.ts';
import type { AnalyticsStore } from './db.ts';
import { reportSubscriptionsFor } from './reportSubscriptions.ts';
import type { Mailer } from './sesMail.ts';
import { weeklyEmail } from './weeklyEmail.ts';
import { operatorNote, weeklyReport } from './weeklyReport.ts';

export interface ReportRunContext { store: AnalyticsStore; mailer: Mailer; publicUrl: string }

const SEND_HOUR_UTC = 8;

// Reports go out from 08:00 UTC each Monday; this is the most recent such moment
export function reportWeekStart(now = new Date()): Date {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), SEND_HOUR_UTC));
  const sinceMonday = (start.getUTCDay() + 6) % 7;
  start.setUTCDate(start.getUTCDate() - sinceMonday);
  if (start.getTime() > now.getTime()) start.setUTCDate(start.getUTCDate() - 7);
  return start;
}

export const unsubscribeUrl = (publicUrl: string, token: string) => `${publicUrl}/reports/unsubscribe?t=${encodeURIComponent(token)}`;

export async function sendDueReports(ctx: ReportRunContext, now = new Date()): Promise<{ sent: number; failed: number }> {
  const subs = reportSubscriptionsFor(ctx.store.db);
  const due = subs.dueSince(reportWeekStart(now).toISOString());
  if (!due.length) return { sent: 0, failed: 0 };
  // The cross-site part is the same for everyone, so it's worked out once per run
  const trends = agenticTrends(ctx.store.db, now.getTime());
  const note = operatorNote();
  let sent = 0;
  let failed = 0;
  for (const sub of due) {
    try {
      const report = weeklyReport(ctx.store, sub.siteId, trends, note, now.getTime());
      await ctx.mailer.send(weeklyEmail(sub.email, sub.siteId, report, { publicUrl: ctx.publicUrl, unsubscribe: unsubscribeUrl(ctx.publicUrl, sub.token) }));
      subs.markSent(sub.token, now.toISOString());
      sent++;
    } catch (err) {
      failed++;
      console.error(JSON.stringify({ weekly_report_failed: sub.siteId, error: err instanceof Error ? err.message : String(err) }));
    }
  }
  console.log(JSON.stringify({ weekly_reports: { sent, failed } }));
  return { sent, failed };
}

// Checks hourly, so a restart on a Monday morning still sends that week's reports once
export function scheduleWeeklyReports(ctx: ReportRunContext): NodeJS.Timeout {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    sendDueReports(ctx).finally(() => { running = false; });
  };
  setTimeout(tick, 60_000).unref();
  const timer = setInterval(tick, 3_600_000);
  timer.unref();
  return timer;
}
