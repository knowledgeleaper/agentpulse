import type { AnalyticsStore } from './db.ts';
import { extendedUntil } from './plans.ts';
import { SITE_ID_PATTERN, SITE_ID_RULE } from './siteIds.ts';
import { suggestSiteId } from './siteIdSuggestions.ts';
import type { TrialLimit } from './trialLimit.ts';

export const TRIAL_DAYS = 14;

export interface TrialRequest { siteId: string; name: string; domain: string; email: string; password: string }
export type TrialOutcome = { siteId: string; token: string; paidUntil: string; userId: number } | { status: number; error: string };

const takenMessage = (store: AnalyticsStore, siteId: string) =>
  `"${siteId}" is taken. How about "${suggestSiteId((id) => Boolean(store.getSite(id)))}"?`;

function invalid(store: AnalyticsStore, r: TrialRequest): string | null {
  if (!SITE_ID_PATTERN.test(r.siteId)) return SITE_ID_RULE;
  if (store.getSite(r.siteId)) return takenMessage(store, r.siteId);
  // A password is optional; it only adds dashboard sign-in on top of the API token
  if (!r.email && !r.password) return null;
  if (!r.email.includes('@')) return 'Enter your email address, or leave both sign-in fields empty.';
  if (r.password.length < 10) return 'Use a password of at least 10 characters, or leave both sign-in fields empty.';
  if (store.emailInUse(r.email)) return 'That email already has an account. Use another, or leave both sign-in fields empty.';
  return null;
}

export function startTrial(store: AnalyticsStore, limit: TrialLimit, r: TrialRequest, address: string): TrialOutcome {
  const problem = invalid(store, r);
  if (problem) return { status: 400, error: problem };
  const refused = limit.refusal(address);
  if (refused) return { status: 429, error: refused };
  const paidUntil = extendedUntil(null, TRIAL_DAYS);
  let granted;
  try {
    granted = store.provisionAgentSite({ siteId: r.siteId, name: r.name || undefined, domain: r.domain || undefined }, '0xtrial', { plan: 'trial', paidUntil });
  } catch {
    return { status: 409, error: takenMessage(store, r.siteId) };
  }
  limit.record(address);
  if (r.email) store.setUserCredentials(granted.user.id, r.email, r.password);
  return { siteId: granted.site.siteId, token: granted.token, paidUntil, userId: granted.user.id };
}
