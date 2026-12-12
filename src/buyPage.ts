import type { PurchaseView } from './cardClaim.ts';
import type { CheckoutForm } from './cardCheckout.ts';
import { cardPlans } from './cardPlans.ts';
import type { Plan, PlanId } from './plans.ts';
import { escapeHtml, publicPage, type PublicPageLinks } from './publicPage.ts';
import { SITE_ID_FIELD_STYLES, siteIdField } from './siteIdField.ts';

export const BUY_FORM_STYLES = `
form.buy { display: grid; gap: 1rem; max-width: 30rem; margin: 1.5rem 0 2rem; }
form.buy label { display: grid; gap: .3rem; font-weight: 600; font-size: .93rem; }
form.buy label small { font-weight: 400; color: var(--ink-2); }
form.buy input[type=text], form.buy input[type=email], form.buy input[type=password] { font: inherit; padding: .5rem .65rem; border: 1px solid var(--axis); border-radius: 4px; background: var(--surface); color: var(--ink); }
form.buy fieldset { border: 0; padding: 0; margin: 0; display: grid; gap: .4rem; }
form.buy fieldset:not(.choices) { gap: 1rem; }
form.buy legend { padding: 0; margin-bottom: .2rem; }
form.buy fieldset.choices label, form.buy label.check { display: flex; gap: .5rem; align-items: baseline; font-weight: 400; }
form.buy .no-renew { margin: 0; }
form.buy button { justify-self: start; font: inherit; font-weight: 600; padding: .55rem 1.1rem; border-radius: 4px; border: 1px solid var(--accent); background: var(--accent); color: #fff; cursor: pointer; }
.error { color: #b3261e; font-weight: 600; }
${SITE_ID_FIELD_STYLES}`;

const NOINDEX = '<meta name="robots" content="noindex">';

export interface BuyPageInput { form: Partial<CheckoutForm>; plans: Record<PlanId, Plan>; links: PublicPageLinks; reports: boolean; headTags?: string; error?: string }

const v = (s: string | null | undefined) => escapeHtml(s ?? '');

const PLAN_WORDS: Record<PlanId, string> = { weekly: 'a week', monthly: '30 days', annual: 'a year' };

function planChoices(plans: Record<PlanId, Plan>, chosen: string | undefined): string {
  return cardPlans(plans)
    .map((p) => `<label><input type="radio" name="plan" value="${p.id}"${(chosen ?? 'monthly') === p.id ? ' checked' : ''}> $${p.usd} for ${PLAN_WORDS[p.id]}</label>`)
    .join('');
}

function siteFields(form: Partial<CheckoutForm>, renewing: boolean): string {
  if (renewing) return `<input type="hidden" name="siteId" value="${v(form.siteId)}"><p>Site: <code>${v(form.siteId)}</code></p>`;
  return `${siteIdField(form.siteId ?? '')}
<label>Site name <small>Optional</small><input type="text" name="name" value="${v(form.name)}"></label>
<label>Domain <small>Optional, e.g. example.com</small><input type="text" name="domain" value="${v(form.domain)}"></label>`;
}

export function renderBuyPage({ form, plans, links, reports, headTags = '', error }: BuyPageInput): string {
  const renewing = form.kind === 'renewal';
  const body = `
<h1>${renewing ? 'Renew a site by card' : 'Buy a hosted site by card'}</h1>
<p class="lede">${renewing ? 'The time is added to whatever is left on the plan.' : 'Up to 100,000 events a month. You get an API token and the tracking tag straight after paying, and can set a password for the dashboard.'}</p>
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}
<form class="buy" method="post" action="/buy">
<input type="hidden" name="kind" value="${renewing ? 'renewal' : 'signup'}">
${siteFields(form, renewing)}
<fieldset class="choices"><legend class="small muted">Plan</legend>${planChoices(plans, form.plan)}</fieldset>
${reports && !renewing ? `<label class="check"><input type="checkbox" name="reports" value="1"${form.reports ? ' checked' : ''}> Email a weekly report on this site to the address I pay with, with what's new in AI agent traffic across the web</label>
` : ''}<p class="no-renew"><strong>Plans do not renew automatically.</strong> You're charged once; nothing is taken again unless you choose to renew.</p>
<button type="submit">Continue to payment</button>
</form>
<p class="small muted">Payment is handled by Stripe; card details never reach AgentPulse. Paying in USDC instead? Agents and wallets can use <a href="/llms.txt">x402</a>. Want your agent to buy sites itself? Give it <a href="/credit">prepaid credit</a>.</p>`;
  return publicPage({
    title: `${renewing ? 'Renew' : 'Buy'} by card · AgentPulse`,
    description: 'Buy or renew a hosted AgentPulse site by card.',
    current: '/buy',
    links,
    head: `<style>${BUY_FORM_STYLES}</style>${headTags}`,
    body,
  });
}

function tokenBlock(view: PurchaseView, publicUrl: string): string {
  if (!view.token) return '<p>Your API token was shown the first time this page opened and can\'t be shown again.</p>';
  return siteSetup(view.record.siteId, view.token, publicUrl);
}

export function siteSetup(siteId: string, token: string, publicUrl: string): string {
  const site = escapeHtml(siteId);
  const u = escapeHtml(publicUrl);
  return `<h2>Your API token</h2>
<p><strong>Copy it now: it won't be shown again.</strong></p>
<pre><code>${escapeHtml(token)}</code></pre>
<h2>Tracking tag</h2>
<pre><code>&lt;script defer src="${u}/tracker.js" data-site="${site}" data-endpoint="${u}/api/ingest"&gt;&lt;/script&gt;</code></pre>
<h2>Ask it questions over MCP</h2>
<pre><code>claude mcp add --transport http agentpulse ${u}/mcp \\
  --header "Authorization: Bearer $TOKEN"</code></pre>`;
}

function accountForm(view: PurchaseView, sessionId: string, error?: string): string {
  if (view.record.accountClaimed) return '<p><a href="/login">Sign in to the dashboard</a>.</p>';
  return `<h2>Dashboard sign-in</h2>
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}
<form class="buy" method="post" action="/buy/done">
<input type="hidden" name="session_id" value="${escapeHtml(sessionId)}">
<label>Email<input type="email" name="email" required value="${v(view.record.email)}"></label>
<label>Password <small>At least 10 characters</small><input type="password" name="password" required minlength="10" autocomplete="new-password"></label>
<button type="submit">Set password and open the dashboard</button>
</form>`;
}

function outcomeBody(view: PurchaseView, sessionId: string, publicUrl: string, error?: string): string {
  const site = escapeHtml(view.record.siteId);
  const until = view.paidUntil ? view.paidUntil.slice(0, 10) : '';
  if (view.record.outcome === 'refunded') {
    const why = view.record.kind === 'signup' ? 'was taken by someone else' : 'no longer exists';
    return `<h1>Payment refunded</h1><p>The site <code>${site}</code> ${why} while you were paying, so the payment has been refunded. It can take a few days to show on your statement. <a href="/buy">Try another site ID</a>.</p>`;
  }
  if (view.record.outcome === 'renewed') return `<h1>Renewed</h1><p><code>${site}</code> is paid until ${until}.</p>`;
  return `<h1>Your site is ready</h1><p><code>${site}</code> is paid until ${until}.</p>${tokenBlock(view, publicUrl)}${accountForm(view, sessionId, error)}`;
}

export function renderDonePage(view: PurchaseView, sessionId: string, publicUrl: string, links: PublicPageLinks, error?: string): string {
  return publicPage({
    title: 'Payment · AgentPulse',
    description: 'Your AgentPulse purchase.',
    current: '/buy',
    links,
    head: `<style>${BUY_FORM_STYLES}</style>${NOINDEX}`,
    body: outcomeBody(view, sessionId, publicUrl, error),
  });
}

export function renderPurchaseProblem(state: 'unpaid' | 'unknown', links: PublicPageLinks): string {
  const body = state === 'unpaid'
    ? '<h1>Payment not finished</h1><p>Stripe hasn\'t confirmed this payment yet. Refresh in a moment; if you cancelled it, <a href="/buy">start again</a>.</p>'
    : '<h1>Purchase not found</h1><p>This link doesn\'t match a payment. <a href="/buy">Buy a site</a>.</p>';
  return publicPage({ title: 'Payment · AgentPulse', description: 'Your AgentPulse purchase.', current: '/buy', links, head: NOINDEX, body });
}
