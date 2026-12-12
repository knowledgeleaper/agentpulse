import type { Plan, PlanId } from './plans.ts';

export const CARD_PLAN_IDS = ['weekly', 'monthly', 'annual'] as const;
export type CardPlanId = (typeof CARD_PLAN_IDS)[number];

export const parseCardPlan = (value: unknown): CardPlanId | null =>
  (CARD_PLAN_IDS as readonly unknown[]).includes(value) ? (value as CardPlanId) : null;

export const cents = (plan: Plan) => Math.round(plan.usd * 100);

export const cardPlans = (plans: Record<PlanId, Plan>) => CARD_PLAN_IDS.map((id) => plans[id]);
