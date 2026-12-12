import { e, emailPage, P } from './emailLayout.ts';
import type { MailMessage } from './sesMail.ts';

const button = (href: string, label: string) =>
  `<p style="${P}"><a href="${e(href)}" style="display:inline-block;padding:10px 16px;background:#1f6feb;color:#ffffff;border-radius:6px;text-decoration:none;font-weight:600;">${e(label)}</a></p>`;

export function contactConfirmationEmail(to: string, token: string, publicUrl: string): MailMessage {
  const link = `${publicUrl}/account/confirm-email?t=${encodeURIComponent(token)}`;
  const subject = 'Confirm your FetchedBy recovery email';
  const why = 'Someone, hopefully you, gave this address for a FetchedBy account. Once confirmed, it can get a new API token if the old one is lost, and a reminder before a plan ends.';
  return {
    to,
    subject,
    html: emailPage(subject, `<p style="${P}">${why}</p>${button(link, 'Confirm this address')}`, 'If this wasn\'t you, ignore this email and nothing changes.'),
    text: `${why}\n\nConfirm: ${link}\n\nIf this wasn't you, ignore this email and nothing changes.`,
  };
}

export function recoveryEmail(to: string, token: string, siteIds: string[], publicUrl: string): MailMessage {
  const link = `${publicUrl}/account/recover/new?t=${encodeURIComponent(token)}`;
  const subject = 'Your FetchedBy recovery link';
  const sites = siteIds.length ? siteIds.join(', ') : 'no sites yet';
  const what = `Someone asked for a new API token for the FetchedBy account with this recovery email (sites: ${sites}). The link works once, for an hour. Using it switches off the account's old tokens.`;
  return {
    to,
    subject,
    html: emailPage(subject, `<p style="${P}">${e(what)}</p>${button(link, 'Get a new token')}`, 'If you didn\'t ask for this, ignore it: your current token keeps working.'),
    text: `${what}\n\nGet a new token: ${link}\n\nIf you didn't ask for this, ignore it: your current token keeps working.`,
  };
}
