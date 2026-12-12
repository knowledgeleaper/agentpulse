import { reportMailer } from './reportMailer.ts';
import { type SignupEvent, signupNotice } from './signupNotice.ts';

// Never throws and never delays the customer: the sign-up has already succeeded when this runs
export function notifyAdmin(publicUrl: string, ev: SignupEvent): Promise<void> {
  const to = process.env.AGENTPULSE_NOTIFY_EMAIL?.trim();
  const mailer = reportMailer();
  if (!to || !mailer) return Promise.resolve();
  return mailer.send(signupNotice(to, ev, publicUrl)).catch((err) =>
    console.error(JSON.stringify({ admin_notice_failed: ev.kind, siteId: ev.siteId ?? null, error: err instanceof Error ? err.message : String(err) })));
}
