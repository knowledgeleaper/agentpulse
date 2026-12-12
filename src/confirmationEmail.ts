import { e, emailPage, P } from './emailLayout.ts';
import type { MailMessage } from './sesMail.ts';

export function confirmationEmail(to: string, siteId: string, token: string, publicUrl: string): MailMessage {
  const confirm = `${publicUrl}/reports/confirm?t=${encodeURIComponent(token)}`;
  const subject = `Confirm your weekly AgentPulse report for ${siteId}`;
  const html = emailPage(subject, `
<p style="${P}">Someone, hopefully you, asked for a weekly AgentPulse report on <b>${e(siteId)}</b> to come to this address.</p>
<p style="${P}">Every Monday it says how many people and AI agents visited, which agents they were, the pages they read, and what changed in agent traffic across the web that week.</p>
<p style="${P}"><a href="${e(confirm)}" style="display:inline-block;padding:10px 18px;background:#2f5bea;color:#ffffff;text-decoration:none;border-radius:4px;font-weight:600;">Send me the weekly report</a></p>`,
    "If you didn't ask for this, ignore this email and nothing will be sent.");
  const text = `Someone, hopefully you, asked for a weekly AgentPulse report on ${siteId} to come to this address.

Confirm here: ${confirm}

If you didn't ask for this, ignore this email and nothing will be sent.`;
  return { to, subject, html, text };
}
