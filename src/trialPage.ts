import { BUY_FORM_STYLES, siteSetup } from './buyPage.ts';
import type { TrialRequest } from './freeTrial.ts';
import { siteIdField } from './siteIdField.ts';
import { escapeHtml, publicPage, type PublicPageLinks } from './publicPage.ts';

const NOINDEX = '<meta name="robots" content="noindex">';
const v = (s: string | undefined) => escapeHtml(s ?? '');

export interface TrialPageInput { days: number; links: PublicPageLinks; reports: boolean; form?: Partial<TrialRequest>; error?: string; headTags?: string }

export function renderTrialPage({ days, links, reports, form = {}, error, headTags = '' }: TrialPageInput): string {
  const body = `
<h1>Try AgentPulse free for ${days} days</h1>
<p class="lede">No card and no payment details. You get a hosted site, an API token and the tracking tag straight away. Up to 100,000 events a month.</p>
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}
<form class="buy" method="post" action="/try">
${siteIdField(form.siteId ?? '')}
<label>Site name <small>Optional</small><input type="text" name="name" value="${v(form.name)}"></label>
<label>Domain <small>Optional, e.g. example.com</small><input type="text" name="domain" value="${v(form.domain)}"></label>
<fieldset><legend class="small muted">Your email (optional: the API token works without it)</legend>
<label>Email<input type="email" name="email" value="${v(form.email)}"></label>
${reports ? `<label class="check"><input type="checkbox" name="reports" value="1"${form.reports ? ' checked' : ''}> Email me a weekly report on this site, with what's new in AI agent traffic across the web</label>
` : ''}<label>Password <small>Optional, for the dashboard. At least 10 characters</small><input type="password" name="password" minlength="10"></label>
</fieldset>
<button type="submit">Start the free trial</button>
</form>
<p class="small muted"><strong>Nothing renews or charges automatically.</strong> When the trial ends, events keep being collected; to read them, <a href="/buy">buy a plan</a>.</p>`;
  return publicPage({ title: 'Free trial · AgentPulse', description: `Try hosted AgentPulse free for ${days} days.`, current: '/try', links, head: `<style>${BUY_FORM_STYLES}</style>${headTags}`, body });
}

export interface TrialStartedView { siteId: string; token: string; paidUntil: string; signedIn: boolean; reportNote?: string; publicUrl: string; links: PublicPageLinks }

export function renderTrialStarted({ siteId, token, paidUntil, signedIn, reportNote, publicUrl, links }: TrialStartedView): string {
  const body = `
<h1>Your trial has started</h1>
<p class="lede">Site <code>${escapeHtml(siteId)}</code> is free until ${escapeHtml(paidUntil.slice(0, 10))}.${signedIn ? ' You are signed in to the <a href="/">dashboard</a>.' : ''}</p>
${reportNote ? `<p>${escapeHtml(reportNote)}</p>` : ''}
${siteSetup(siteId, token, publicUrl)}
<p>To keep reading your data after the trial, <a href="/buy/renew?site=${encodeURIComponent(siteId)}">buy a plan for this site</a>. Paying early adds the time after the trial ends.</p>`;
  return publicPage({ title: 'Trial started · AgentPulse', description: 'Your AgentPulse trial.', current: '/try', links, head: `<style>${BUY_FORM_STYLES}</style>${NOINDEX}`, body });
}
