// CDP's bearer JWT for one request (EdDSA, 2 minutes): https://docs.cdp.coinbase.com/api-reference/v2/authentication
const b64url = (b: Uint8Array) => Buffer.from(b).toString('base64url');

export async function cdpJwt(keyId: string, secret: string, method: string, url: string, now = Date.now()): Promise<string> {
  // A CDP Secret API key is the 32-byte Ed25519 seed followed by the 32-byte public key
  const raw = Buffer.from(secret.trim(), 'base64');
  if (raw.length !== 64) throw new Error('CDP_API_KEY_SECRET should be an Ed25519 key: 64 bytes, base64');
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: 'OKP', crv: 'Ed25519', d: b64url(raw.subarray(0, 32)), x: b64url(raw.subarray(32)) },
    { name: 'Ed25519' },
    false,
    ['sign']
  );
  const u = new URL(url);
  const t = Math.floor(now / 1000);
  const part = (o: object) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const header = part({ alg: 'EdDSA', typ: 'JWT', kid: keyId, nonce: crypto.randomUUID().replaceAll('-', '') });
  const claims = part({ sub: keyId, iss: 'cdp', aud: ['cdp_service'], nbf: t, exp: t + 120, uri: `${method} ${u.host}${u.pathname}` });
  const body = `${header}.${claims}`;
  const signature = await crypto.subtle.sign('Ed25519', key, new TextEncoder().encode(body));
  return `${body}.${b64url(new Uint8Array(signature))}`;
}
