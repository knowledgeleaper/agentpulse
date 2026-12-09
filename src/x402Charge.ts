import type { AnalyticsStore } from './db.ts';
import {
  type Offer,
  type SettleResult,
  type VerifyResult,
  type X402Config,
  paymentHash,
  paymentRequired,
  paymentResponseHeader,
  readPayment,
  settle,
  verify,
} from './x402.ts';

export interface HttpReply { status: number; headers: Record<string, string>; body: unknown }

export const reply = (status: number, body: unknown, headers: Record<string, string> = {}): HttpReply => ({ status, headers, body });

export function challenge(offer: Offer, error: string): HttpReply {
  const c = paymentRequired(offer, error);
  return reply(c.status, c.body, c.headers);
}

export interface Receipt {
  payer: string;
  paymentHash: string;
  transaction: string;
  settlement: 'settled' | 'pending';
}

// What one kind of purchase does: grant what was bought, take it back if settling fails, and record the sale
export interface Purchase<T> {
  fulfil(payer: string): T;
  undo(granted: T): void;
  record(granted: T, receipt: Receipt): void;
}

export type ChargeOutcome<T> =
  | { paid: false; reply: HttpReply }
  | { paid: true; granted: T; receipt: Receipt; headers: Record<string, string> };

const failure = (op: string, err: unknown) => `${op} failed: ${err instanceof Error ? err.message : String(err)}`;

export async function charge<T>(
  store: AnalyticsStore,
  config: X402Config,
  offer: Offer,
  paymentHeader: string | undefined,
  missingPaymentMessage: string,
  purchase: Purchase<T>
): Promise<ChargeOutcome<T>> {
  const payment = readPayment(paymentHeader);
  if (!payment) return { paid: false, reply: challenge(offer, missingPaymentMessage) };
  if (payment.error) return { paid: false, reply: challenge(offer, payment.error) };

  const hash = paymentHash(payment.header);
  if (store.paymentUsed(hash)) return { paid: false, reply: challenge(offer, 'that payment has already been used') };

  const verified = await verify(config, payment.payload, offer)
    .catch((err): VerifyResult => ({ isValid: false, invalidReason: failure('verify', err) }));
  if (!verified.isValid) return { paid: false, reply: challenge(offer, verified.invalidReason || 'payment not valid') };
  const payer = (verified.payer || '').toLowerCase();

  let granted: T;
  try {
    granted = purchase.fulfil(payer);
  } catch (err) {
    return { paid: false, reply: reply(409, { error: err instanceof Error ? err.message : 'Could not fulfil the purchase' }) };
  }

  const settled = await settle(config, payment.payload, offer)
    .catch((err): SettleResult => ({ success: false, errorReason: failure('settle', err) }));
  // pending: verified and probably paid but unconfirmed; keep the grant and flag the payment for checking on-chain
  if (!settled.success && !settled.pending) {
    purchase.undo(granted);
    return { paid: false, reply: challenge(offer, settled.errorReason || 'payment failed') };
  }

  const receipt: Receipt = {
    payer,
    paymentHash: hash,
    transaction: settled.transaction || '',
    settlement: settled.pending ? 'pending' : 'settled',
  };
  purchase.record(granted, receipt);
  if (settled.pending) console.warn(JSON.stringify({ settlement_pending: { payer, resource: offer.resource.url } }));

  const { extensionResponses, pending: _pending, ...settlement } = settled;
  const headers: Record<string, string> = { 'PAYMENT-RESPONSE': paymentResponseHeader(settlement) };
  if (extensionResponses) headers['EXTENSION-RESPONSES'] = extensionResponses;
  return { paid: true, granted, receipt, headers };
}
