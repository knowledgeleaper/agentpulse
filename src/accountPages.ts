import { escapeHtml, publicPage, type PublicPageLinks } from './publicPage.ts';

const NOINDEX = '<meta name="robots" content="noindex">';

const page = (title: string, body: string, links: PublicPageLinks) =>
  publicPage({ title: `${title} · FetchedBy`, description: title, current: '', links, head: NOINDEX, body: `<h1>${escapeHtml(title)}</h1>${body}` });

export const renderContactConfirmed = (email: string, links: PublicPageLinks) =>
  page('Recovery email confirmed', `<p class="lede">${escapeHtml(email)} can now get a new API token for this account at <a href="/account/recover">/account/recover</a>, and will hear before a plan ends.</p>`, links);

export const renderRecoverForm = (links: PublicPageLinks, note?: string) =>
  page('Lost your API token?', `<p class="lede">Enter the account's confirmed recovery email. We'll send a link that gets you a new token. Card buyers: that's the email you paid with.</p>
${note ? `<p role="status">${escapeHtml(note)}</p>` : ''}
<form method="post" action="/account/recover"><label>Email <input type="email" name="email" required autocomplete="email"></label>
<button type="submit" class="button">Send the link</button></form>
<p>Agents: <code>POST /api/account/recover {"email":"…"}</code>. Set a recovery email ahead of time with <code>PUT /api/account/email</code>.</p>`, links);

export const renderRecoverConfirm = (link: string, links: PublicPageLinks) =>
  page('Get a new API token?', `<p class="lede">This switches off every existing token for the account and shows a new one once.</p>
<form method="post" action="/account/recover/new?t=${encodeURIComponent(link)}"><button type="submit" class="button">Get a new token</button></form>`, links);

export const renderNewToken = (token: string, sites: string[], links: PublicPageLinks) =>
  page('Your new API token', `<p class="lede">Copy it now: it won't be shown again. The old tokens no longer work.</p>
<pre><code>${escapeHtml(token)}</code></pre>
<p>Sites on this account: ${sites.length ? sites.map((s) => `<code>${escapeHtml(s)}</code>`).join(', ') : 'none'}.</p>
<p>Use it as <code>Authorization: Bearer &lt;token&gt;</code> for the API and the MCP server.</p>`, links);

export const renderAccountLinkUnknown = (links: PublicPageLinks) =>
  page('That link has expired', '<p class="lede">It may already have been used. <a href="/account/recover">Ask for a new one</a>.</p>', links);
