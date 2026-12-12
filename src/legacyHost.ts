// Tags, agents and API clients already point at the old domain, so these keep answering there; only pages move
const STAYS = [/^\/api\//, /^\/mcp$/, /^\/tracker\.js$/, /^\/\.well-known\//, /^\/openapi\.json$/, /^\/reports\//, /^\/buy\/done$/, /^\/credit\/done$/];

// Old doc addresses from before the rename
const MOVED_PATHS: Record<string, string> = { '/docs/why-agentpulse': '/docs/why-fetchedby' };

export function legacyHostsFromEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.AGENTPULSE_LEGACY_HOSTS ?? 'useagentpulse.com,www.useagentpulse.com,www.fetchedby.com')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

// Where a GET should be sent instead, or null to answer it here
export function movedTo(method: string, host: string | undefined, path: string, search: string, publicUrl: string, legacyHosts: string[]): string | null {
  if (method !== 'GET' && method !== 'HEAD') return null;
  const moved = MOVED_PATHS[path];
  const fromLegacy = legacyHosts.includes((host ?? '').split(':')[0].toLowerCase()) && !STAYS.some((p) => p.test(path));
  if (!moved && !fromLegacy) return null;
  return `${fromLegacy ? publicUrl : ''}${moved ?? path}${search}`;
}
