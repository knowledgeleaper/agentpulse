import type { CheckoutSession } from '../src/stripeClient.ts';

export const SECRET = 'whsec_test_secret';
export function withStripe(sessions: Map<string, CheckoutSession>) {
  const calls: Array<{ method: string; path: string; body: URLSearchParams }> = [];
  const original = globalThis.fetch;
  const env = { ...process.env };
  process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  process.env.STRIPE_API_BASE = 'https://stripe.test';
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const path = String(input).replace('https://stripe.test/v1', '');
    const body = new URLSearchParams(String(init?.body ?? ''));
    calls.push({ method: init?.method ?? 'GET', path, body });
    if (path === '/checkout/sessions') {
      const id = `cs_test_${String(sessions.size).padStart(12, '0')}`;
      const metadata = Object.fromEntries([...body].filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]));
      sessions.set(id, {
        id, url: `https://checkout.stripe.test/${id}`, status: 'open', payment_status: 'unpaid',
        amount_total: Number(body.get('line_items[0][price_data][unit_amount]')), currency: 'usd',
        payment_intent: `pi_${id}`, metadata, customer_details: { email: 'buyer@example.com' },
      });
      return Response.json(sessions.get(id));
    }
    const found = sessions.get(path.replace('/checkout/sessions/', ''));
    if (found) return Response.json(found);
    if (path === '/refunds') return Response.json({ id: 're_1' });
    return Response.json({ error: { message: 'not found' } }, { status: 404 });
  }) as typeof fetch;
  return {
    calls,
    pay: (id: string) => Object.assign(sessions.get(id)!, { status: 'complete', payment_status: 'paid' }),
    restore: () => {
      globalThis.fetch = original;
      process.env = env;
    },
  };
}
