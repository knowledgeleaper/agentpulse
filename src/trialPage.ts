import { BUY_FORM_STYLES, siteSetup } from './buyPage.ts';
import type { TrialRequest } from './freeTrial.ts';
import { escapeHtml, publicPage, type PublicPageLinks } from './publicPage.ts';

const NOINDEX = '<meta name="robots" content="noindex">';
const v = (s: string | undefined) => escapeHtml(s ?? '');

export interface TrialPageInput { days: number; links: PublicPageLinks; form?: Partial<TrialRequest>; error?: string; headTags?: string }

export function renderTrialPage({ days, links, form = {}, error, headTags = '' }: TrialPageInput): string {
  const body = `
<h1>Try AgentPulse free for ${days} days</h1>
<p class="lede">No card and no payment details. You get a hosted site, an API token and the tracking tag straight away. Up to 100,000 events a month.</p>
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}
<form class="buy" method="post" action="/try">
<label>Site ID <small>Used in your tracking tag. Letters, numbers, ".", "_" or "-".</small><input type="text" name="siteId" required maxlength="64" value="${v(form.siteId)}"></label>
<label>Site name <small>Optional</small><input type="text" name="name" value="${v(form.name)}"></label>
<label>Domain <small>Optional, e.g. example.com</small><input type="text" name="domain" value="${v(form.domain)}"></label>
<fieldset><legend class="small muted">Dashboard sign-in (optional: the API token works without it)</legend>
<label>Email<input type="email" name="email" value="${v(form.email)}"></label>
<label>Password <small>At least 10 characters</small><input type="password" name="password" minlength="10"></label>
</fieldset>
<button type="submit">Start the free trial</button>
</form>
<p class="small muted">When the trial ends, events keep being collected; to read them, <a href="/buy">buy a plan</a>. Nothing renews or charges automatically.</p>`;
  return publicPage({ title: 'Free trial · AgentPulse', description: `Try hosted AgentPulse free for ${days} days.`, current: '/try', links, head: `<style>${BUY_FORM_STYLES}</style>${headTags}`, body });
}

export function renderTrialStarted(siteId: string, token: string, paidUntil: string, signedIn: boolean, publicUrl: string, links: PublicPageLinks): string {
  const body = `
<h1>Your trial has started</h1>
<p class="lede">Site <code>${escapeHtml(siteId)}</code> is free until ${escapeHtml(paidUntil.slice(0, 10))}.${signedIn ? ' You are signed in to the <a href="/">dashboard</a>.' : ''}</p>
${siteSetup(siteId, token, publicUrl)}
<p>To keep reading your data after the trial, <a href="/buy/renew?site=${encodeURIComponent(siteId)}">buy a plan for this site</a>. Paying early adds the time after the trial ends.</p>`;
  return publicPage({ title: 'Trial started · AgentPulse', description: 'Your AgentPulse trial.', current: '/try', links, head: `<style>${BUY_FORM_STYLES}</style>${NOINDEX}`, body });
}
