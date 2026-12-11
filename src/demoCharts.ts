import { escapeHtml, formatCount } from './publicPage.ts';

export interface BarRow { label: string; value: number; agent: boolean; unconfirmed?: boolean; detail?: string }

export const CHART_STYLES = `
.bars { list-style: none; margin: 0 0 1rem; padding: 0; }
.bars li { display: grid; grid-template-columns: minmax(8rem, 15rem) 1fr; gap: .25rem 1rem; align-items: center; padding: .3rem 0; outline-offset: 2px; }
.bars .name { font-size: .93rem; }
.bars .name small { display: block; color: var(--ink-2); font-size: .8rem; line-height: 1.3; }
.bars .track { display: flex; align-items: center; gap: .5rem; min-width: 0; }
.bars .bar { height: 12px; border-radius: 0 4px 4px 0; min-width: 2px; flex: none; transition: opacity .1s; }
.bars .value { font-size: .88rem; font-variant-numeric: tabular-nums; color: var(--ink); white-space: nowrap; }
.bars li:hover .bar, .bars li:focus .bar { opacity: .75; }
.is-agent { background: var(--agents); }
.is-people { background: var(--people); }
.is-unconfirmed { background: var(--unconfirmed); }
.legend { display: flex; gap: 1.25rem; font-size: .85rem; color: var(--ink-2); margin: 0 0 .5rem; }
.legend span { display: inline-flex; align-items: center; gap: .4rem; }
.key-line { display: inline-block; width: 14px; height: 2px; border-radius: 1px; }
.key-box { display: inline-block; width: 10px; height: 10px; border-radius: 0 2px 2px 0; }
.chart { position: relative; }
.chart svg { display: block; width: 100%; height: auto; overflow: visible; }
.chart text { fill: var(--ink-2); font: 11px system-ui, -apple-system, "Segoe UI", sans-serif; font-variant-numeric: tabular-nums; }
.chart text.end { fill: var(--ink); font-size: 12px; }
.chart .grid { stroke: var(--rule); stroke-width: 1; }
.chart .base { stroke: var(--axis); stroke-width: 1; }
.chart .cross { stroke: var(--axis); stroke-width: 1; visibility: hidden; }
.tip { position: absolute; pointer-events: none; background: var(--surface); border: 1px solid var(--rule); border-radius: 4px; padding: .4rem .6rem;
  font-size: .82rem; line-height: 1.45; box-shadow: 0 2px 8px rgba(0,0,0,.08); white-space: nowrap; z-index: 2; visibility: hidden; }
.tip strong { font-variant-numeric: tabular-nums; }
.tip .row { display: flex; align-items: center; gap: .45rem; }
.tip .when { color: var(--ink-2); font-size: .78rem; }
details.table-view { margin: -.25rem 0 1.5rem; font-size: .9rem; }
details.table-view summary { color: var(--ink-2); cursor: pointer; font-size: .85rem; }
`;

export function rankedBars(rows: BarRow[], total: number): string {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return `<ul class="bars">${rows
    .map((r) => {
      const share = total ? Math.round((r.value / total) * 1000) / 10 : 0;
      const tip = `${formatCount(r.value)} · ${share}% of visits`;
      return `<li tabindex="0" data-tip-title="${escapeHtml(r.label)}" data-tip-value="${escapeHtml(tip)}">
<span class="name">${escapeHtml(r.label)}${r.detail ? `<small>${escapeHtml(r.detail)}</small>` : ''}</span>
<span class="track"><span class="bar ${r.unconfirmed ? 'is-unconfirmed' : r.agent ? 'is-agent' : 'is-people'}" style="width:calc((100% - 4rem) * ${(r.value / max).toFixed(4)})"></span><span class="value">${formatCount(r.value)}</span></span>
</li>`;
    })
    .join('')}</ul>`;
}

export function tableView(caption: string, headers: string[], rows: Array<Array<string | number>>): string {
  const head = headers.map((h, i) => `<th${i > 0 ? ' class="num"' : ''}>${escapeHtml(h)}</th>`).join('');
  const body = rows
    .map((r) => `<tr>${r.map((c, i) => (i > 0 ? `<td class="num">${formatCount(Number(c))}</td>` : `<td>${escapeHtml(String(c))}</td>`)).join('')}</tr>`)
    .join('');
  return `<details class="table-view"><summary>${escapeHtml(caption)} as a table</summary><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></details>`;
}

function niceMax(value: number): { max: number; step: number } {
  if (value <= 4) return { max: 4, step: 1 };
  const rough = value / 4;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= rough)!;
  return { max: Math.ceil(value / step) * step, step };
}

const compact = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}K` : formatCount(n));

export interface TimelinePoint { bucket: string; people: number; agents: number; unconfirmed: number }

type SeriesKey = 'agents' | 'people' | 'unconfirmed';
const SERIES: Array<{ key: SeriesKey; label: string; end: string; color: string }> = [
  { key: 'agents', label: 'Agents and bots', end: 'Agents', color: 'var(--agents)' },
  { key: 'people', label: 'People', end: 'People', color: 'var(--people)' },
  { key: 'unconfirmed', label: 'Unconfirmed browsers', end: 'Unconfirmed', color: 'var(--unconfirmed)' },
];

export function timelineChart(points: TimelinePoint[], byHour: boolean): string {
  const W = 680, H = 230, left = 40, right = 64, top = 10, bottom = 26;
  const plotW = W - left - right, plotH = H - top - bottom;
  const { max, step } = niceMax(Math.max(...points.map((p) => Math.max(p.people, p.agents, p.unconfirmed)), 0));
  const x = (i: number) => left + (points.length === 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);
  const y = (v: number) => top + plotH - (v / max) * plotH;

  const grid: string[] = [];
  for (let v = 0; v <= max; v += step) {
    grid.push(`<line class="${v === 0 ? 'base' : 'grid'}" x1="${left}" x2="${left + plotW}" y1="${y(v)}" y2="${y(v)}"/>`);
    grid.push(`<text x="${left - 8}" y="${y(v) + 4}" text-anchor="end">${compact(v)}</text>`);
  }
  const labelEvery = Math.ceil(points.length / 7);
  const xLabels = points
    .map((p, i) => {
      if (i % labelEvery !== 0 && i !== points.length - 1) return '';
      const d = new Date(byHour ? `${p.bucket}:00:00Z` : `${p.bucket}T00:00:00Z`);
      const text = i === points.length - 1 ? (byHour ? 'Now' : 'Today') : byHour ? `${String(d.getUTCHours()).padStart(2, '0')}:00` : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
      return `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${text}</text>`;
    })
    .join('');

  const last = points.length - 1;
  const coords = (key: SeriesKey, from: number, to: number) =>
    points.slice(from, to + 1).map((p, i) => `${x(from + i)},${y(p[key])}`).join(' ');
  // The current bucket is still filling, so its segment is dashed rather than read as a drop
  const line = (key: SeriesKey, color: string) =>
    `<polyline fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${coords(key, 0, Math.max(0, last - 1))}"/>` +
    (last > 0 ? `<polyline fill="none" stroke="${color}" stroke-width="2" stroke-dasharray="3 4" stroke-linecap="round" points="${coords(key, last - 1, last)}"/>` : '');
  const endDot = (key: SeriesKey, color: string) =>
    `<circle cx="${x(last)}" cy="${y(points[last][key])}" r="4" fill="${color}" stroke="var(--surface)" stroke-width="2"/>`;
  // Lines that end close together get their labels nudged apart, never dropped; kept inside the plot's height
  const GAP = 14;
  const labels = SERIES.map((s) => ({ s, at: y(points[last][s.key]) })).sort((a, b) => a.at - b.at);
  labels.forEach((l, i) => { if (i > 0) l.at = Math.max(l.at, labels[i - 1].at + GAP); });
  const overflow = labels[labels.length - 1].at - (top + plotH);
  if (overflow > 0) labels.forEach((l) => { l.at -= overflow; });
  labels.forEach((l, i) => { if (i < labels.length - 1) l.at = Math.min(l.at, labels[i + 1].at - GAP); });
  const endLabels = labels.map(({ s, at }) => `<text class="end" x="${x(last) + 10}" y="${at + 4}">${s.end}</text>`).join('');
  // Drawn back to front, so the agents line, the one this page is about, sits on top
  const drawn = [...SERIES].reverse();

  const data = escapeHtml(JSON.stringify({ byHour, points }));
  return `<div class="legend">${SERIES.map((s) => `<span><i class="key-line" style="background:${s.color}"></i>${s.label}</span>`).join('')}</div>
<div class="chart" data-timeline="${data}" data-left="${left}" data-plotw="${plotW}" data-w="${W}">
<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Visits per ${byHour ? 'hour' : 'day'}: agents and bots, people, and unconfirmed browsers">
${grid.join('')}${xLabels}
<line class="cross" x1="0" x2="0" y1="${top}" y2="${top + plotH}"/>
${drawn.map((s) => line(s.key, s.color)).join('')}${drawn.map((s) => endDot(s.key, s.color)).join('')}${endLabels}
<rect class="hit" x="${left}" y="${top}" width="${plotW}" height="${plotH}" fill="transparent"/>
</svg></div>`;
}

// Hover and focus readouts; every value is also in the table views, so this only enhances
export const CHART_SCRIPT = `
(() => {
  const tip = document.createElement('div');
  tip.className = 'tip';
  document.body.appendChild(tip);
  const place = (x, y) => {
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.min(window.scrollX + document.documentElement.clientWidth - w - 8, x + 14) + 'px';
    tip.style.top = (y - h - 10) + 'px';
  };
  const hide = () => { tip.style.visibility = 'hidden'; };
  const row = (color, value, label) => {
    const r = document.createElement('div'); r.className = 'row';
    const k = document.createElement('i'); k.className = 'key-line'; k.style.background = color;
    const s = document.createElement('strong'); s.textContent = value;
    const l = document.createElement('span'); l.textContent = label;
    r.append(k, s, l); return r;
  };
  for (const el of document.querySelectorAll('[data-tip-title]')) {
    const show = (x, y) => {
      tip.replaceChildren();
      const s = document.createElement('strong'); s.textContent = el.dataset.tipValue;
      const l = document.createElement('div'); l.className = 'when'; l.textContent = el.dataset.tipTitle;
      tip.append(s, l); tip.style.visibility = 'visible'; place(x, y);
    };
    el.addEventListener('pointermove', (e) => show(e.pageX, e.pageY));
    el.addEventListener('pointerleave', hide);
    el.addEventListener('focus', () => { const r = el.getBoundingClientRect(); show(r.left + window.scrollX + r.width / 2, r.top + window.scrollY); });
    el.addEventListener('blur', hide);
  }
  for (const chart of document.querySelectorAll('[data-timeline]')) {
    const { byHour, points } = JSON.parse(chart.dataset.timeline);
    const svg = chart.querySelector('svg'), cross = chart.querySelector('.cross'), hit = chart.querySelector('.hit');
    const left = +chart.dataset.left, plotW = +chart.dataset.plotw, W = +chart.dataset.w;
    const fmt = (b) => byHour
      ? new Date(b + ':00:00Z').toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })
      : new Date(b + 'T00:00:00Z').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
    hit.addEventListener('pointermove', (e) => {
      const box = svg.getBoundingClientRect();
      const sx = (e.clientX - box.left) * (W / box.width);
      const i = Math.max(0, Math.min(points.length - 1, Math.round(((sx - left) / plotW) * (points.length - 1))));
      const cx = left + (points.length === 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);
      cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.style.visibility = 'visible';
      const p = points[i];
      const when = document.createElement('div'); when.className = 'when'; when.textContent = fmt(p.bucket) + (i === points.length - 1 ? ' (so far)' : '');
      tip.replaceChildren(when, row('var(--agents)', p.agents.toLocaleString(), 'agents and bots'), row('var(--people)', p.people.toLocaleString(), 'people'),
        row('var(--unconfirmed)', p.unconfirmed.toLocaleString(), 'unconfirmed browsers'));
      tip.style.visibility = 'visible';
      place(box.left + window.scrollX + cx * (box.width / W), e.pageY);
    });
    hit.addEventListener('pointerleave', () => { hide(); cross.style.visibility = 'hidden'; });
  }
})();
`;
