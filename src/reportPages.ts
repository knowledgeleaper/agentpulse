import { escapeHtml, publicPage, type PublicPageLinks } from './publicPage.ts';

const NOINDEX = '<meta name="robots" content="noindex">';

const page = (title: string, body: string, links: PublicPageLinks) =>
  publicPage({ title: `${title} · AgentPulse`, description: title, current: '', links, head: NOINDEX, body: `<h1>${escapeHtml(title)}</h1>${body}` });

export const renderReportConfirmed = (siteId: string, email: string, links: PublicPageLinks) =>
  page('Weekly report confirmed', `<p class="lede">${escapeHtml(email)} will get the report for <code>${escapeHtml(siteId)}</code> every Monday morning (UTC). Each one has a one-click unsubscribe link.</p>`, links);

export const renderUnsubscribeAsk = (siteId: string, token: string, links: PublicPageLinks) =>
  page('Stop the weekly report?', `<p class="lede">No more weekly reports for <code>${escapeHtml(siteId)}</code> will be sent to this address.</p>
<form method="post" action="/reports/unsubscribe?t=${encodeURIComponent(token)}"><button type="submit" class="button">Unsubscribe</button></form>`, links);

export const renderUnsubscribed = (links: PublicPageLinks) =>
  page('Unsubscribed', '<p class="lede">You won\'t get any more weekly reports for that site. Nothing else changes.</p>', links);

export const renderReportLinkUnknown = (links: PublicPageLinks) =>
  page('That link has expired', '<p class="lede">It may already have been used, or the subscription was removed.</p>', links);
