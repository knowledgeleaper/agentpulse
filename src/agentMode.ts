// Agent mode restyles a page as an AI fetcher reads it: plain Markdown-ish text, links spelled out, pictures gone, buttons as API calls

const A = 'html[data-mode="agent"]';

export const AGENT_MODE_STYLES = `
.mode-toggle { font: inherit; font-size: .88rem; color: var(--ink-2); background: none; border: 1px solid var(--rule); border-radius: 999px; padding: .15rem .65rem; cursor: pointer; white-space: nowrap; }
.mode-toggle:hover { color: var(--ink); border-color: var(--ink-2); }
.mode-toggle .to-human, #agent-request { display: none; }
${A} .mode-toggle .to-human { display: inline; }
${A} .mode-toggle .to-agent { display: none; }
${A} {
  color-scheme: dark;
  --page: #0a0d0a; --surface: #0a0d0a; --ink: #c9f5c4; --ink-2: #7fa97b; --rule: #1d331c; --axis: #2c4a2b;
  --accent: #7ee787; --agents: #7ee787; --people: #6b8f68; --unconfirmed: #d6ad4f; --code: #101810;
}
${A} body { font: 14px/1.65 ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
${A} * { border-radius: 0 !important; box-shadow: none !important; }
${A} h1, ${A} h2, ${A} h3, ${A} .lede, ${A} .hero { font-size: 1em !important; letter-spacing: 0; line-height: 1.65; }
${A} h1, ${A} h2, ${A} h3 { font-weight: 700; }
${A} .lede, ${A} .hero { font-weight: 400 !important; }
${A} h1::before { content: "# "; }
${A} h2::before { content: "## "; }
${A} h3::before { content: "### "; }
${A} strong::before, ${A} strong::after, ${A} b::before, ${A} b::after { content: "**"; }
${A} em::before, ${A} em::after { content: "_"; }
${A} li::marker { content: "- "; }
${A} main a::before { content: "["; }
${A} main a::after { content: "](" attr(href) ")"; color: var(--ink-2); word-break: break-all; }
${A} img, ${A} svg { display: none !important; }
${A} header.site .mark { white-space: nowrap; }
${A} header.site .mark::before { content: "[image: FetchedBy logo] "; color: var(--ink-2); font-weight: 400; }
${A} :not(pre) > code { background: none; padding: 0; }
${A} :not(pre) > code::before, ${A} :not(pre) > code::after { content: "\`"; }
${A} button[type="submit"]::before { content: "[ "; }
${A} button[type="submit"]::after { content: " ]"; }
${A} a.button, ${A} a.try { font-size: 0 !important; background: none !important; padding: 0 !important; }
${A} a.button::before, ${A} a.try::before { content: none; }
${A} a.button::after, ${A} a.try::after { font-size: 14px; color: var(--accent); }
${A} a.try::after { content: "POST /api/trial"; }
${A} a.button[href^="/try"]::after { content: "POST /api/trial {\\"siteId\\":\\"my-site\\"} → 201 + token"; }
${A} a.button[href^="/buy"]::after { content: "POST /api/sites → 402 Payment Required (x402)"; }
${A} #agent-request { display: block; white-space: pre-wrap; word-break: break-all; margin: 0 0 2rem; padding: .9rem 1rem; border: 1px dashed var(--rule); color: var(--ink-2); }
`;

// Runs in <head> before anything paints, so a saved choice never flashes the human design first
export const AGENT_MODE_BOOT = `<script>(function(){try{var q=new URLSearchParams(location.search).get('mode');var m=q==='agent'||q==='human'?q:localStorage.getItem('fetchedby-mode');if(m==='agent')document.documentElement.setAttribute('data-mode','agent');}catch(e){}})();</script>`;

export const AGENT_MODE_TOGGLE =
  '<button type="button" class="mode-toggle" aria-pressed="false" title="See this page the way an AI agent reads it"><span class="to-agent">🤖 Agent mode</span><span class="to-human">🧑 Human mode</span></button>';

export const AGENT_MODE_BANNER = '<pre id="agent-request" aria-live="polite"></pre>';

export const AGENT_MODE_SCRIPT = `<script>(function(){
var root=document.documentElement,btn=document.querySelector('.mode-toggle');if(!btn)return;
function banner(){var el=document.getElementById('agent-request');if(!el||el.getAttribute('data-filled'))return;
var bot=Boolean(navigator.webdriver);
el.textContent='GET '+location.pathname+location.search+' HTTP/1.1\\nHost: '+location.host+'\\nUser-Agent: '+navigator.userAgent+'\\nAccept: text/html\\n\\n→ FetchedBy\\'s verdict on you: '+(bot?'browser agent (navigator.webdriver is set)':'person (you ran this page\\'s script and nothing says automated)')+'\\n→ An AI fetcher would get the same page, read it as text like this, and never run the script.';
el.setAttribute('data-filled','1');}
function apply(m){if(m==='agent'){root.setAttribute('data-mode','agent');banner();document.querySelectorAll('details').forEach(function(d){d.open=true;});}else{root.removeAttribute('data-mode');}btn.setAttribute('aria-pressed',String(m==='agent'));}
apply(root.getAttribute('data-mode')==='agent'?'agent':'human');
btn.addEventListener('click',function(){var m=root.getAttribute('data-mode')==='agent'?'human':'agent';apply(m);
try{localStorage.setItem('fetchedby-mode',m);}catch(e){}
var fb=window.fetchedby;if(fb&&fb.track)fb.track('mode_toggle',{to:m});});
})();</script>`;
