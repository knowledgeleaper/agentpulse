import { e, emailPage, P } from './emailLayout.ts';
import type { MailMessage } from './sesMail.ts';
import type { EndingPlan } from './siteContacts.ts';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export function expiryEmail(to: string, plan: EndingPlan, publicUrl: string): MailMessage {
  const ends = day(plan.paidUntil);
  const trial = plan.plan === 'trial';
  const renew = `${publicUrl}/buy/renew?site=${encodeURIComponent(plan.siteId)}`;
  const subject = trial ? `${plan.name}: your free trial ends on ${ends}` : `${plan.name}: your plan ends on ${ends}`;
  const lead = trial
    ? `The free trial for ${plan.name} ends on ${ends}. To keep reading its numbers, pick a plan: $2 a week, $5 for 30 days or $50 a year.`
    : `The plan for ${plan.name} ends on ${ends}. Nothing renews automatically, so this is your reminder.`;
  const after = 'If it lapses, events keep being collected; you just can\'t read them until you renew.';
  const agents = `Agents can renew with POST ${publicUrl}/api/sites/${plan.siteId}/renew, paying in USDC or from prepaid credit.`;
  return {
    to,
    subject,
    html: emailPage(subject, `<p style="${P}">${e(lead)}</p><p style="${P}">${e(after)}</p>
<p style="${P}"><a href="${e(renew)}">Renew ${e(plan.name)}</a></p><p style="${P}color:#59636e;font-size:13px;">${e(agents)}</p>`,
    'You get this once per plan, because this address is linked to the site.'),
    text: `${lead}\n\n${after}\n\nRenew: ${renew}\n\n${agents}`,
  };
}
