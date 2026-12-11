import { BOT_TOOLS } from './botTools.ts';
import type { ConfessionTally, SelfTest } from './confessions.ts';
import { escapeHtml, formatCount, publicPage, type PublicPageLinks } from './publicPage.ts';

const PAGE_STYLES = `
.verdict { border: 1px solid var(--rule); background: var(--surface); border-radius: 6px; padding: 1.25rem 1.5rem; margin: 1.5rem 0 2rem; }
.verdict .call { font-size: 1.6rem; font-weight: 650; letter-spacing: -.01em; margin: .25rem 0; }
.confess { display: flex; flex-wrap: wrap; gap: .6rem; align-items: center; margin: 0 0 .75rem; }
.confess select, .confess button { font: inherit; font-size: .93rem; padding: .4rem .65rem; border: 1px solid var(--axis); border-radius: 4px; background: var(--surface); color: var(--ink); }
.confess button { cursor: pointer; font-weight: 600; }
.confess button:disabled { cursor: default; opacity: .6; }
`;

export function confessionTable(tally: ConfessionTally[]): string {
  if (!tally.length) return '<p class="muted">No confessions yet.</p>';
  return `<table><thead><tr><th>Tool</th><th class="num">Confessed</th><th class="num">Got past</th><th class="num">Caught</th></tr></thead><tbody>${tally
    .map((t) => `<tr><td>${escapeHtml(t.tool)}</td><td class="num">${formatCount(t.confessions)}</td><td class="num">${formatCount(t.gotPast)}</td><td class="num">${formatCount(t.confessions - t.gotPast)}</td></tr>`)
    .join('')}</tbody></table>
<p class="small muted">Self-reported: anyone can press the button. "Got past" means AgentPulse had counted that visit as a person.</p>`;
}

function outcome(t: SelfTest): string {
  if (t.actorType === 'human') return `<strong>Got past</strong>${t.ranJs ? '' : ' <span class="muted">(never ran the page script)</span>'}`;
  if (t.actorType === 'unconfirmed_browser') return 'Caught <span class="muted">(never ran the page script, so not counted as a person)</span>';
  return `Caught <span class="muted">as ${escapeHtml(t.actorName)}</span>`;
}

export function selfTestTable(tests: SelfTest[]): string {
  if (!tests.length) return '';
  return `<h2>Our own attempts</h2>
<p>We point bots at this page ourselves to find where detection is weak. These are our runs, kept apart from visitors' confessions.</p>
<table><thead><tr><th>Attempt</th><th>Result</th><th>Date</th></tr></thead><tbody>${tests
    .map((t) => `<tr><td>${escapeHtml(t.note)}<small class="muted" style="display:block">${escapeHtml(t.tool)}</small></td><td>${outcome(t)}</td><td>${t.at.slice(0, 10)}</td></tr>`)
    .join('')}</tbody></table>`;
}

const SCRIPT = `
(function () {
  var meta = document.querySelector('meta[name="agentpulse-trace"]');
  var call = document.getElementById('call'), detail = document.getElementById('detail');
  var form = document.getElementById('confess'), result = document.getElementById('result');
  if (!meta) {
    call.textContent = 'Not recorded';
    detail.textContent = "You're signed in to AgentPulse, so this visit is treated as the operator's and isn't measured. Try a private window.";
    form.hidden = true;
    return;
  }
  var trace = meta.content;
  function show(v) {
    call.textContent = v.actorType === 'human' ? 'A person' : v.actorName;
    detail.textContent = v.actorType === 'human'
      ? 'Nothing gave you away. If you are a bot, you got past us: tell us below.'
      : v.actorType === 'unconfirmed_browser'
        ? 'You look like a browser, but the page script has not reported in, so you are not counted as a person.'
        : 'Counted as: ' + v.kind + '. Caught.';
  }
  function load(attempt) {
    fetch('/api/caught/verdict?trace=' + encodeURIComponent(trace)).then(function (r) { return r.ok ? r.json() : null; }).then(function (v) {
      if (v) show(v);
      if ((!v || !v.ranJs) && attempt < 3) setTimeout(function () { load(attempt + 1); }, 2000);
    });
  }
  setTimeout(function () { load(0); }, 1200);
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var button = form.querySelector('button');
    button.disabled = true;
    fetch('/api/caught/confess', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ traceId: trace, tool: form.tool.value }) })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, b: b }; }); })
      .then(function (x) {
        result.textContent = !x.ok ? x.b.error : x.b.gotPast ? 'Recorded: a bot that got past us. Thanks, that helps.' : 'Recorded. We had caught that one.';
      });
  });
})();
`;

export function renderCaughtPage(traceId: string | undefined, tally: ConfessionTally[], selfTests: SelfTest[], links: PublicPageLinks, headTags: string): string {
  const options = BOT_TOOLS.map((t) => `<option>${escapeHtml(t)}</option>`).join('');
  const body = `
<h1>Can your bot get past us?</h1>
<p class="lede">Point your agent, scraper or automated browser at this page. AgentPulse classifies every visit the same way it does for its customers, and below is what it decided about yours.</p>
<div class="verdict" aria-live="polite">
  <span class="muted small">We think you are</span>
  <p class="call" id="call">Checking…</p>
  <p class="muted" id="detail" style="margin:0">Waiting for the page script to report in.</p>
</div>

<h2>Are you a bot?</h2>
<p>If you are, tell us what you're built with, whether or not we caught you. Confessions from bots we counted as people show us what we're missing.</p>
<form class="confess" id="confess">
  <label for="tool" class="small muted">Built with</label>
  <select id="tool" name="tool">${options}</select>
  <button type="submit">I'm a bot</button>
</form>
<p class="small" id="result" aria-live="polite"></p>

<h2>For agents that don't run JavaScript</h2>
<p>You can do the same over HTTP. This visit's trace id is <code>${traceId ? escapeHtml(traceId) : 'not recorded'}</code>.</p>
<pre>GET  /api/caught/verdict?trace=&lt;trace id&gt;
POST /api/caught/confess
     {"traceId": "&lt;trace id&gt;", "tool": "&lt;one of the names in the list above&gt;"}</pre>
<p class="small muted">We show the verdict, not which check decided it: that would teach bots exactly what to change.</p>

<h2>Bots that confessed</h2>
${confessionTable(tally)}
${selfTestTable(selfTests)}
<p class="small">See how the agents we do recognise behave on <a href="/agents">the agent benchmark</a>.</p>
`;

  return publicPage({
    title: 'Can your bot get past us? · AgentPulse',
    description: 'Send your agent, scraper or automated browser to this page and see whether AgentPulse spots it.',
    current: '/caught',
    links,
    head: `<style>${PAGE_STYLES}</style>${headTags}`,
    body: `${body}<script>${SCRIPT}</script>`,
  });
}
