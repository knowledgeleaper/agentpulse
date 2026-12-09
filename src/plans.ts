export const PLAN_IDS = ['weekly', 'monthly', 'annual'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export interface Plan { id: PlanId; usd: number; days: number }

const DAY_MS = 86_400_000;

export function plansFromEnv(env: NodeJS.ProcessEnv = process.env): Record<PlanId, Plan> {
  return {
    weekly: { id: 'weekly', usd: Number(env.X402_WEEKLY_USD || '1.33'), days: 7 },
    monthly: { id: 'monthly', usd: Number(env.X402_MONTHLY_USD || '5'), days: 30 },
    annual: { id: 'annual', usd: Number(env.X402_ANNUAL_USD || '50'), days: 365 },
  };
}

export function parsePlan(value: unknown): PlanId | null {
  if (value === undefined || value === null || value === '') return 'monthly';
  return (PLAN_IDS as readonly unknown[]).includes(value) ? (value as PlanId) : null;
}

export const PLAN_CHOICES = PLAN_IDS.map((id) => `"${id}"`).join(', ');

export const pricingSummary = (plans: Record<PlanId, Plan>) =>
  PLAN_IDS.map((id) => `$${plans[id].usd} USDC / ${plans[id].days} days (${id})`).join(', ');

// Renewing early stacks on the time left; renewing after a lapse starts from now
export function extendedUntil(paidUntil: string | null, days: number, now = Date.now()): string {
  const from = Math.max(now, paidUntil ? Date.parse(paidUntil) : 0);
  return new Date(from + days * DAY_MS).toISOString();
}

export const isLapsed = (paidUntil: string, now = Date.now()) => Date.parse(paidUntil) <= now;
