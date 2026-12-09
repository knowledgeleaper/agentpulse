// x402 version 2 (https://github.com/coinbase/x402/tree/main/specs), ported from DecaDataAPI's src/x402.ts.
import { createHash } from 'node:crypto';
import { cdpJwt } from './cdpJwt.ts';

export interface X402Config {
  facilitatorUrl: string;
  network: string;
  usdcAddress: string;
  payTo: string;
  cdpKeyId?: string;
  cdpKeySecret?: string;
}

export interface Requirements {
  scheme: 'exact';
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: { name: string; version: string };
}

export interface Resource { url: string; description: string; mimeType: string }

export interface Offer { reqs: Requirements; resource: Resource; extensions: Record<string, unknown> }

export interface Challenge { status: 402; headers: Record<string, string>; body: Record<string, unknown> }

export interface VerifyResult { isValid: boolean; invalidReason?: string; payer?: string }

export interface SettleResult {
  success: boolean;
  pending?: boolean;
  errorReason?: string;
  transaction?: string;
  network?: string;
  payer?: string;
  extensionResponses?: string;
}

const CDP_FACILITATOR = 'https://api.cdp.coinbase.com/platform/v2/x402';
const NETWORKS: Record<string, string> = { base: 'eip155:8453', 'base-sepolia': 'eip155:84532' };
const USDC: Record<string, string> = {
  base: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  'base-sepolia': '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
};

export const caip2 = (network: string) => NETWORKS[network] || network;

export function x402ConfigFromEnv(env: NodeJS.ProcessEnv = process.env): X402Config {
  const network = env.X402_NETWORK?.trim() || 'base';
  return {
    facilitatorUrl: (env.X402_FACILITATOR_URL?.trim() || CDP_FACILITATOR).replace(/\/+$/, ''),
    network,
    usdcAddress: env.X402_USDC_ADDRESS?.trim() || USDC[network] || '',
    payTo: env.X402_PAY_TO?.trim() || '',
    cdpKeyId: env.CDP_API_KEY_ID?.trim() || undefined,
    cdpKeySecret: env.CDP_API_KEY_SECRET?.trim() || undefined,
  };
}

const usesCdp = (config: X402Config) => new URL(config.facilitatorUrl).hostname === 'api.cdp.coinbase.com';

export const selling = (config: X402Config) =>
  /^0x[0-9a-fA-F]{40}$/.test(config.payTo) &&
  /^0x[0-9a-fA-F]{40}$/.test(config.usdcAddress) &&
  (!usesCdp(config) || Boolean(config.cdpKeyId && config.cdpKeySecret));

export function requirements(config: X402Config, usd: number): Requirements {
  return {
    scheme: 'exact',
    network: caip2(config.network),
    amount: String(Math.round(usd * 1_000_000)),
    asset: config.usdcAddress,
    payTo: config.payTo,
    maxTimeoutSeconds: 120,
    extra: { name: 'USD Coin', version: '2' },
  };
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64');

export function paymentRequired(offer: Offer, error = 'payment required'): Challenge {
  const body = { x402Version: 2, error, resource: offer.resource, accepts: [offer.reqs], extensions: offer.extensions };
  return { status: 402, headers: { 'PAYMENT-REQUIRED': b64(body), 'cache-control': 'private, no-store' }, body };
}

export const paymentResponseHeader = (settled: object) => b64(settled);

export function readPayment(header: string | undefined): { header: string; payload?: any; error?: string } | null {
  if (!header) return null;
  try {
    const payload = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
    if (payload?.x402Version !== 2) {
      return { header, error: 'this API speaks x402 version 2: send a version 2 PaymentPayload in PAYMENT-SIGNATURE' };
    }
    return { header, payload };
  } catch {
    return { header, error: "PAYMENT-SIGNATURE isn't base64 JSON" };
  }
}

export const paymentHash = (header: string) => createHash('sha256').update(header).digest('hex');

async function facilitator(config: X402Config, op: 'verify' | 'settle', payload: any, offer: Offer): Promise<any> {
  // Sending the resource and bazaar extension even when the client didn't echo them is what lists us in the Bazaar
  const paymentPayload = {
    ...payload,
    resource: payload.resource || offer.resource,
    extensions: { ...offer.extensions, ...(payload.extensions || {}) },
  };
  const url = `${config.facilitatorUrl}/${op}`;
  const auth: Record<string, string> =
    config.cdpKeyId && config.cdpKeySecret
      ? { authorization: `Bearer ${await cdpJwt(config.cdpKeyId, config.cdpKeySecret, 'POST', url)}` }
      : {};
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', ...auth },
    body: JSON.stringify({ x402Version: 2, paymentPayload, paymentRequirements: offer.reqs }),
  });
  const body = (await r.json().catch(() => null)) as any;
  const ext = r.headers.get('EXTENSION-RESPONSES');
  if (ext) {
    try {
      console.log(JSON.stringify({ [`${op}_extensions`]: JSON.parse(Buffer.from(ext, 'base64').toString('utf8')) }));
    } catch { /* informational only */ }
    if (body && typeof body === 'object') body.extensionResponses = ext;
  }
  // CDP answers a settle it hasn't confirmed yet with 500 + settlement_pending: the money may well have moved
  if (body?.errorReason === 'settlement_pending') return { ...body, success: false, pending: true };
  if (!r.ok || !body) {
    const why = [body?.invalidReason || body?.errorReason || body?.errorType, body?.invalidMessage || body?.errorMessage]
      .filter(Boolean)
      .join(': ')
      .slice(0, 300);
    const reason = `facilitator ${op} failed (${r.status})${why ? `: ${why}` : ''}`;
    return { isValid: false, success: false, invalidReason: reason, errorReason: reason };
  }
  return body;
}

export const verify = (config: X402Config, payload: unknown, offer: Offer) =>
  facilitator(config, 'verify', payload, offer) as Promise<VerifyResult>;

export const settle = (config: X402Config, payload: unknown, offer: Offer) =>
  facilitator(config, 'settle', payload, offer) as Promise<SettleResult>;
