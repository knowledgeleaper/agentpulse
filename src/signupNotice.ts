import { e, emailPage, P, table } from './emailLayout.ts';
import type { MailMessage } from './sesMail.ts';

export type SignupKind = 'trial' | 'site' | 'renewal' | 'credit';
export type PaidWith = 'free' | 'card' | 'usdc' | 'credit';

export interface SignupEvent {
  kind: SignupKind;
  via: PaidWith;
  siteId?: string;
  plan?: string;
  usd?: number;
  paidUntil?: string;
  email?: string | null;
  reports?: boolean;
  detail?: string;
}

const HEADLINE: Record<SignupKind, string> = {
  trial: 'New free trial',
  site: 'New paid site',
  renewal: 'Site renewed',
  credit: 'Credit bought',
};

const PAID_WITH: Record<PaidWith, string> = {
  free: 'Nothing (free trial)',
  card: 'Card, through Stripe',
  usdc: 'USDC over x402',
  credit: 'Prepaid credit',
};

function facts(ev: SignupEvent): [string, string][] {
  const rows: [string, string | undefined][] = [
    ['Site', ev.siteId],
    ['Plan', ev.plan],
    ['Paid with', PAID_WITH[ev.via]],
    ['Amount', ev.usd === undefined ? undefined : `$${ev.usd}`],
    ['Paid until', ev.paidUntil?.slice(0, 10)],
    ['Email', ev.email || undefined],
    ['Weekly report', ev.reports === undefined ? undefined : ev.reports ? 'Asked for' : 'No'],
    ['Note', ev.detail],
  ];
  return rows.filter((r): r is [string, string] => Boolean(r[1]));
}

export function signupNotice(to: string, ev: SignupEvent, publicUrl: string): MailMessage {
  const subject = `${HEADLINE[ev.kind]}${ev.siteId ? `: ${ev.siteId}` : ''}${ev.usd === undefined ? '' : ` ($${ev.usd})`}`;
  const rows = facts(ev);
  const inner = `<p style="${P}"><b>${e(HEADLINE[ev.kind])}</b></p>
${table(['', ''], rows.map(([k, v]) => [e(k), e(v)]))}
<p style="${P}margin-top:18px;"><a href="${e(publicUrl)}/">Open the dashboard</a></p>`;
  const text = [HEADLINE[ev.kind], '', ...rows.map(([k, v]) => `${k}: ${v}`), '', `${publicUrl}/`].join('\n');
  return { to, subject, html: emailPage(subject, inner, 'Sent to you as the FetchedBy operator, because AGENTPULSE_NOTIFY_EMAIL is set.'), text };
}
