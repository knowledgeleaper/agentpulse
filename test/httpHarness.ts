import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import type { AnalyticsStore } from '../src/db.ts';
import { handleAnalyticsRequest } from '../src/server.ts';

export const PAY_TO = '0x479DBD3e9434d8147DAd15c7c5fFA609c4263F12';
export const facilitatorEnv = { X402_PAY_TO: PAY_TO, X402_FACILITATOR_URL: 'https://x402.org/facilitator', X402_NETWORK: 'base' };

export async function call(store: AnalyticsStore, method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
  // A string body is sent as-is (form posts, signed webhooks); anything else as JSON
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const req = Readable.from(body ? [Buffer.from(raw)] : []) as unknown as IncomingMessage;
  req.method = method;
  req.url = url;
  req.headers = { 'content-type': 'application/json', ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) };
  (req as unknown as { socket: { remoteAddress: string } }).socket = { remoteAddress: '127.0.0.1' };
  let status = 200;
  const out: Record<string, string> = {};
  const chunks: Buffer[] = [];
  const res = {
    writeHead(code: number, hdrs: Record<string, string> = {}) {
      status = code;
      for (const [k, v] of Object.entries(hdrs)) out[k.toLowerCase()] = v;
      return this;
    },
    end(chunk?: string | Buffer) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    },
  } as unknown as ServerResponse;
  await handleAnalyticsRequest(store, req, res);
  const text = Buffer.concat(chunks).toString('utf8');
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch { /* not JSON */ }
  return { status, headers: out, json, text };
}

export const paymentHeader = (nonce: string) =>
  Buffer.from(JSON.stringify({ x402Version: 2, payload: { authorization: { nonce } } })).toString('base64');

export function stubFacilitator(settleOutcome: 'ok' | 'fail' | 'pending' = 'ok') {
  const calls: Array<{ url: string; body: any; auth: string | null }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body));
    calls.push({ url, body, auth: new Headers(init?.headers).get('authorization') });
    if (url.endsWith('/verify')) return Response.json({ isValid: true, payer: '0xAbC0000000000000000000000000000000000001' });
    if (settleOutcome === 'fail') return Response.json({ success: false, errorReason: 'insufficient_funds' }, { status: 400 });
    if (settleOutcome === 'pending') return Response.json({ errorReason: 'settlement_pending' }, { status: 500 });
    return Response.json({ success: true, transaction: '0xtx', network: 'eip155:8453', payer: '0xabc' });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

export function withEnv(vars: Record<string, string | undefined>) {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  return () => { for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v); };
}

