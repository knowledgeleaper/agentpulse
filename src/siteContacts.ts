import type { DatabaseSync } from 'node:sqlite';

export interface EndingPlan { siteId: string; name: string; plan: string; paidUntil: string }

// Agent and card accounts get a made-up login address; it can't receive mail
const isPlaceholder = (email: string) => email.endsWith('@agentpulse.local') || email.endsWith('@local');

export function siteMemberIds(db: DatabaseSync, siteId: string): number[] {
  return (db.prepare('SELECT user_id AS userId FROM site_memberships WHERE site_id = ?').all(siteId) as Array<{ userId: number }>).map((r) => r.userId);
}

export function plansEndingBetween(db: DatabaseSync, from: string, to: string): EndingPlan[] {
  return db.prepare(`SELECT s.site_id AS siteId, COALESCE(t.name, s.site_id) AS name, s.plan, s.paid_until AS paidUntil
    FROM subscriptions s LEFT JOIN sites t ON t.site_id = s.site_id WHERE s.paid_until > ? AND s.paid_until <= ? ORDER BY s.paid_until`)
    .all(from, to) as unknown as EndingPlan[];
}

// Everyone who has shown they read mail about this site: confirmed recovery addresses, real login emails, confirmed report readers
export function siteMailRecipients(db: DatabaseSync, siteId: string): string[] {
  const rows = db.prepare(`
    SELECT c.email FROM site_memberships m JOIN account_contacts c ON c.user_id = m.user_id WHERE m.site_id = ? AND c.confirmed_at IS NOT NULL
    UNION SELECT u.email FROM site_memberships m JOIN users u ON u.id = m.user_id WHERE m.site_id = ?
    UNION SELECT r.email FROM report_subscriptions r WHERE r.site_id = ? AND r.confirmed_at IS NOT NULL`)
    .all(siteId, siteId, siteId) as Array<{ email: string }>;
  const seen = new Map<string, string>();
  for (const { email } of rows) if (!isPlaceholder(email)) seen.set(email.toLowerCase(), email);
  return [...seen.values()];
}
