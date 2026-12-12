import { AGENT_MODE_BANNER, AGENT_MODE_BOOT, AGENT_MODE_SCRIPT, AGENT_MODE_STYLES, AGENT_MODE_TOGGLE } from './agentMode.ts';

export interface PublicPageLinks { repoUrl?: string; contactEmail?: string; cardCheckout?: boolean; trial?: boolean }

export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const formatCount = (n: number) => n.toLocaleString('en-US');

const STYLES = `
:root {
  color-scheme: light;
  --page: #fbfaf8; --surface: #ffffff; --ink: #191919; --ink-2: #5f5f5f; --rule: #e7e5e1; --axis: #c2c2c2;
  --accent: #1f6fd1; --agents: #257de0; --people: #8a8a8a; --unconfirmed: #d9730d; --code: #f3f1ed;
}
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --page: #111111; --surface: #191919; --ink: #efefef; --ink-2: #9c9c9c; --rule: #2b2b2b; --axis: #474747;
    --accent: #6aabf1; --agents: #338ced; --people: #7a7a7a; --unconfirmed: #e08a2c; --code: #1c1c1c;
  }
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--page); color: var(--ink); font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
a { color: var(--accent); text-underline-offset: 2px; text-decoration-thickness: 1px; }
a:hover { text-decoration-thickness: 2px; }
.wrap { max-width: 46rem; margin: 0 auto; padding: 0 1.25rem; }
.wrap.wide { max-width: 64rem; }
header.site { display: flex; align-items: center; gap: 1.5rem; padding: 1.25rem 0; border-bottom: 1px solid var(--rule); margin-bottom: 2.5rem; }
header.site .mark { display: flex; align-items: center; gap: .5rem; color: var(--ink); text-decoration: none; font-weight: 600; }
header.site .mark img { width: 20px; height: 20px; }
header.site nav { display: flex; align-items: center; gap: 1.1rem 1.75rem; margin-left: auto; font-size: .93rem; flex-wrap: wrap; justify-content: flex-end; }
header.site nav .pages, header.site nav .account { display: flex; align-items: center; gap: 1.1rem; flex-wrap: wrap; }
header.site nav .account { padding-left: 1.75rem; border-left: 1px solid var(--rule); }
header.site nav a.try { color: var(--page); background: var(--accent); padding: .3rem .75rem; border-radius: 4px; font-weight: 600; }
header.site nav a.try:hover, header.site nav a.try[aria-current] { color: var(--page); filter: brightness(1.08); }
header.site nav a { color: var(--ink-2); text-decoration: none; }
header.site nav a:hover, header.site nav a[aria-current] { color: var(--ink); }
h1 { font-size: 2rem; line-height: 1.2; letter-spacing: -.015em; font-weight: 650; margin: 0 0 1rem; }
h2 { font-size: 1.2rem; letter-spacing: -.005em; font-weight: 650; margin: 3rem 0 .75rem; }
h3 { font-size: 1rem; font-weight: 650; margin: 1.75rem 0 .5rem; }
p { margin: 0 0 1rem; }
.lede { font-size: 1.15rem; color: var(--ink); max-width: 38rem; }
.muted { color: var(--ink-2); }
.small { font-size: .9rem; }
code, pre { font: .88em/1.55 ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
:not(pre) > code { background: var(--code); padding: .1em .35em; border-radius: 3px; }
pre { background: var(--code); border: 1px solid var(--rule); border-radius: 4px; padding: .9rem 1rem; overflow-x: auto; margin: 0 0 1.25rem; }
table { width: 100%; border-collapse: collapse; margin: 0 0 1.25rem; font-size: .95rem; }
th, td { text-align: left; padding: .45rem .75rem .45rem 0; border-bottom: 1px solid var(--rule); vertical-align: top; }
th { font-weight: 600; color: var(--ink-2); font-size: .85rem; }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; padding-right: 0; }
dl.kinds { display: grid; grid-template-columns: minmax(9rem, max-content) 1fr; gap: .4rem 1.25rem; margin: 0 0 1.25rem; }
dl.kinds dt { font-weight: 600; }
dl.kinds dd { margin: 0; color: var(--ink-2); }
footer.site { margin: 4rem 0 2rem; padding-top: 1.25rem; border-top: 1px solid var(--rule); font-size: .88rem; color: var(--ink-2); display: flex; gap: 1.25rem; flex-wrap: wrap; }
footer.site a { color: var(--ink-2); }
@media (max-width: 720px) { header.site { flex-wrap: wrap; } header.site nav { margin-left: 0; justify-content: flex-start; } header.site nav .account { padding-left: 0; border-left: 0; } }
@media (max-width: 560px) { h1 { font-size: 1.6rem; } dl.kinds { grid-template-columns: 1fr; } dl.kinds dd { margin-bottom: .5rem; } }
`;

const navLink = (href: string, label: string, current: string, cls = '') =>
  `<a href="${escapeHtml(href)}"${cls ? ` class="${cls}"` : ''}${href === current ? ' aria-current="page"' : ''}>${label}</a>`;

// Pages about the product on the left; account actions on the right. llms.txt and the source live in the footer
function nav(current: string, links: PublicPageLinks): string {
  const pages: Array<[string, string]> = [['/demo', 'Live data'], ['/agents', 'Agents'], ['/caught', 'Bot test'], ['/docs', 'Docs']];
  if (links.cardCheckout) pages.push(['/buy', 'Pricing']);
  const account = AGENT_MODE_TOGGLE + navLink('/login', 'Sign in', current) + (links.trial ? navLink('/try', 'Try free', current, 'try') : '');
  return `<span class="pages">${pages.map(([href, label]) => navLink(href, label, current)).join('')}</span><span class="account">${account}</span>`;
}

export function publicPage(opts: {
  title: string;
  description: string;
  current: string;
  body: string;
  head?: string;
  wide?: boolean;
  links: PublicPageLinks;
}): string {
  const contact = opts.links.contactEmail ? `<a href="mailto:${escapeHtml(opts.links.contactEmail)}">${escapeHtml(opts.links.contactEmail)}</a>` : '';
  const source = opts.links.repoUrl ? `<a href="${escapeHtml(opts.links.repoUrl)}">Source (MIT)</a>` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(opts.title)}</title>
<meta name="description" content="${escapeHtml(opts.description)}">
<link rel="icon" href="/favicon.ico">
<link rel="alternate" type="text/markdown" href="/llms.txt" title="For agents">
<style>${STYLES}${AGENT_MODE_STYLES}</style>
${AGENT_MODE_BOOT}
${opts.head ?? ''}
</head>
<body>
<div class="wrap${opts.wide ? ' wide' : ''}">
<header class="site"><a class="mark" href="/"><img src="/favicon.ico" alt="">FetchedBy</a><nav>${nav(opts.current, opts.links)}</nav></header>
${AGENT_MODE_BANNER}
<main>
${opts.body}
</main>
<footer class="site">${source}<a href="/llms.txt">llms.txt</a><a href="/openapi.json">OpenAPI</a><a href="/.well-known/x402">x402</a>${contact}</footer>
</div>
${AGENT_MODE_SCRIPT}
</body>
</html>`;
}
