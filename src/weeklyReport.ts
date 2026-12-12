import { readFileSync } from 'node:fs';
import { type AgenticTrends, agenticTrends, type WeekSplit, weekSplit } from './agenticTrends.ts';
import type { AnalyticsStore } from './db.ts';
import { demoData, type DemoData } from './demoData.ts';
import { isLapsed } from './plans.ts';

export interface SiteWeek { siteId: string; name: string; data: DemoData; lastWeek: WeekSplit }
export interface WeeklyReport { site: SiteWeek | null; lapsedOn: string | null; trends: AgenticTrends; note: string }

const WEEK_MS = 7 * 86_400_000;

// The operator's own words on what changed in agent traffic this week, kept in a file so it can change without a deploy
export function operatorNote(path = process.env.AGENTPULSE_REPORT_NOTE_FILE): string {
  if (!path) return '';
  try {
    return readFileSync(path, 'utf8').trim().slice(0, 4000);
  } catch {
    return '';
  }
}

export function weeklyReport(store: AnalyticsStore, siteId: string, trends: AgenticTrends = agenticTrends(store.db), note = operatorNote(), now = Date.now()): WeeklyReport {
  const site = store.getSite(siteId);
  const subscription = store.getSubscription(siteId);
  // A lapsed site's numbers are behind the paywall, so its email carries the trends and a renewal link instead
  if (subscription && isLapsed(subscription.paidUntil, now)) {
    return { site: null, lapsedOn: subscription.paidUntil.slice(0, 10), trends, note };
  }
  const lastWeek = weekSplit(store.db, siteId, new Date(now - 2 * WEEK_MS).toISOString(), new Date(now - WEEK_MS).toISOString());
  return {
    site: { siteId, name: site?.name ?? siteId, data: demoData(store, siteId, '7d'), lastWeek },
    lapsedOn: null,
    trends,
    note,
  };
}
