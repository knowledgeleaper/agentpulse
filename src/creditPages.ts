import { BUY_FORM_STYLES } from './buyPage.ts';
import { DEFAULT_DAILY_CAP_CENTS, TOP_UP_USD } from './creditLedger.ts';
import type { CreditDoneView } from './creditView.ts';
import type { Plan, PlanId } from './plans.ts';
import { escapeHtml, publicPage, type PublicPageLinks } from './publicPage.ts';

const NOINDEX = '<meta name="robots" content="noindex">';
const head = (extra = '') => `<style>${BUY_FORM_STYLES}</style>${extra}`;

export interface CreditPageInput { plans: Record<PlanId, Plan>; links: PublicPageLinks; topUpFor?: string; error?: string; headTags?: string }

export function renderCreditPage({ plans, links, topUpFor, error, headTags = '' }: CreditPageInput): string {
  const choices = TOP_UP_USD.map((usd, i) => `<label><input type="radio" name="usd" value="${usd}"${i === 0 ? ' checked' : ''}> $${usd} of credit</label>`).join('');
  const body = `
<h1>Prepaid credit for your agent</h1>
<p class="lede">Pay once by card and give your agent the token. It can then buy and renew AgentPulse sites through the API by itself, with no wallet or crypto: $${plans.weekly.usd} a week, $${plans.monthly.usd} for 30 days or $${plans.annual.usd} a year come off the balance.</p>
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}
${topUpFor ? `<p>Adding credit to <code>${escapeHtml(topUpFor)}</code>.</p>` : ''}
<form class="buy" method="post" action="/credit">
<fieldset class="choices"><legend class="small muted">Amount</legend>${choices}</fieldset>
<p class="no-renew"><strong>Nothing renews or tops up automatically.</strong> Credit never expires, and unused credit can be refunded within 30 days of buying it${links.contactEmail ? ` (<a href="mailto:${escapeHtml(links.contactEmail)}">email us</a>)` : ''}.</p>
<button type="submit">Continue to payment</button>
</form>
<p class="small muted">By default an agent can spend at most $${DEFAULT_DAILY_CAP_CENTS / 100} a day, so a leaked token can't drain the balance; change it with <code>PUT /api/credit/limit</code>. Credit only pays for AgentPulse and can't be withdrawn or transferred. Payment is handled by Stripe; card details never reach AgentPulse.</p>`;
  return publicPage({ title: 'Prepaid credit · AgentPulse', description: 'Prepaid AgentPulse credit an agent can spend through the API.', current: '/credit', links, head: head(headTags), body });
}

export function renderCreditDone(view: CreditDoneView, publicUrl: string, links: PublicPageLinks): string {
  const u = escapeHtml(publicUrl);
  const token = view.token ? `
<p><strong>Your API token.</strong> It's shown only once, so copy it now and give it to your agent:</p>
<pre><code>${escapeHtml(view.token)}</code></pre>
<p>Tell your agent something like:</p>
<pre><code>You have AgentPulse credit. Use this token as "Authorization: Bearer &lt;token&gt;".
Create a site:  POST ${u}/api/sites {"siteId":"my-site","plan":"monthly"}
Renew it:       POST ${u}/api/sites/my-site/renew?plan=monthly
Check balance:  GET ${u}/api/credit
Docs: ${u}/llms.txt</code></pre>` : view.record.outcome === 'opened' ? '<p>The token for this account was shown when you first opened this page.</p>' : '<p>Your agent keeps using the token it already has.</p>';
  const body = `
<h1>Credit added</h1>
<p class="lede">The balance is now <strong>$${view.balanceUsd.toFixed(2)}</strong>.</p>
${token}`;
  return publicPage({ title: 'Credit added · AgentPulse', description: 'AgentPulse credit added.', current: '/credit', links, head: head(NOINDEX), body });
}

export function renderCreditProblem(kind: 'unpaid' | 'unknown', links: PublicPageLinks): string {
  const text = kind === 'unpaid' ? "The payment hasn't completed yet. Refresh this page in a moment." : "We couldn't find that payment.";
  return publicPage({ title: 'Credit · AgentPulse', description: text, current: '/credit', links, head: head(NOINDEX), body: `<h1>Credit</h1><p class="lede">${text}</p>` });
}
