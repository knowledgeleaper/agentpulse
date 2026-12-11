import { createHmac, timingSafeEqual } from 'node:crypto';

export interface StripeConfig { secretKey: string; webhookSecret?: string; apiBase: string }

export interface CheckoutSession {
  id: string;
  url?: string;
  status: string;
  payment_status: string;
  amount_total: number;
  currency: string;
  payment_intent: string | null;
  metadata: Record<string, string>;
  customer_details?: { email?: string | null } | null;
}

export function stripeConfigFromEnv(env: NodeJS.ProcessEnv = process.env): StripeConfig | undefined {
  const secretKey = env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) return undefined;
  return { secretKey, webhookSecret: env.STRIPE_WEBHOOK_SECRET?.trim() || undefined, apiBase: env.STRIPE_API_BASE || 'https://api.stripe.com' };
}

// Stripe's API takes nested form fields: {a: {b: 1}} becomes a[b]=1
function formEncode(value: unknown, prefix = '', out = new URLSearchParams()): URLSearchParams {
  if (value === undefined || value === null) return out;
  if (typeof value !== 'object') {
    out.append(prefix, String(value));
    return out;
  }
  for (const [key, inner] of Object.entries(value)) formEncode(inner, prefix ? `${prefix}[${key}]` : key, out);
  return out;
}

async function stripeRequest<T>(config: StripeConfig, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${config.apiBase}/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${config.secretKey}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: body ? formEncode(body).toString() : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(`Stripe ${method} ${path}: ${json.error?.message ?? res.status}`);
  return json;
}

export const createCheckoutSession = (config: StripeConfig, params: Record<string, unknown>) =>
  stripeRequest<CheckoutSession>(config, 'POST', '/checkout/sessions', params);

export const getCheckoutSession = (config: StripeConfig, id: string) =>
  stripeRequest<CheckoutSession>(config, 'GET', `/checkout/sessions/${encodeURIComponent(id)}`);

export const refundPayment = (config: StripeConfig, paymentIntent: string) =>
  stripeRequest<{ id: string }>(config, 'POST', '/refunds', { payment_intent: paymentIntent });

// Stripe-Signature is "t=<unix>,v1=<hex hmac of `${t}.${body}`>"; a stale timestamp is a replay
export function verifyWebhook(secret: string, rawBody: string, header: string | undefined, now = Date.now()): boolean {
  if (!header) return false;
  const parts = header.split(',').map((p) => p.split('=') as [string, string]);
  const timestamp = Number(parts.find(([k]) => k === 't')?.[1]);
  if (!timestamp || Math.abs(now / 1000 - timestamp) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest();
  return parts.some(([k, v]) => {
    if (k !== 'v1' || !/^[0-9a-f]{64}$/.test(v ?? '')) return false;
    return timingSafeEqual(expected, Buffer.from(v, 'hex'));
  });
}
