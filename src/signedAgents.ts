// Web Bot Auth: an agent signs its requests and names, in Signature-Agent, where its public keys live.
// Only known operators get their own name; any other host could be anyone, so it stays generic.
const OPERATORS: Array<{ domain: string; name: string }> = [
  { domain: 'browserbase.com', name: 'Browserbase' },
  { domain: 'kernel.sh', name: 'Kernel' },
  { domain: 'onkernel.com', name: 'Kernel' },
  { domain: 'chatgpt.com', name: 'ChatGPT agent' },
  { domain: 'openai.com', name: 'ChatGPT agent' },
  { domain: 'anchorbrowser.io', name: 'Anchor Browser' },
  { domain: 'cloudflare.com', name: 'Cloudflare Browser Rendering' },
  { domain: 'cloudflare-browser-rendering.com', name: 'Cloudflare Browser Rendering' },
];

export const UNKNOWN_SIGNER = 'Signed agent (other)';

// Accepts the dictionary form (sig1="https://x"), the legacy string form ("https://x") and a bare URL or host
export function signatureAgentHost(header: string | undefined): string | null {
  if (!header) return null;
  const quoted = /"([^"]+)"/.exec(header)?.[1];
  const raw = (quoted ?? header.split(',')[0].replace(/^[\w-]+=/, '')).trim();
  if (!raw) return null;
  try {
    return new URL(raw.includes('://') ? raw : `https://${raw}`).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

export function signedOperator(host: string): string {
  const match = OPERATORS.find(({ domain }) => host === domain || host.endsWith(`.${domain}`));
  return match?.name ?? UNKNOWN_SIGNER;
}
