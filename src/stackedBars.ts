import { escapeHtml, formatCount } from './publicPage.ts';

export interface StackedRow { label: string; detail?: string; agents: number; people: number; unconfirmed: number }

export const STACKED_STYLES = `
.bars .stack { display: flex; gap: 2px; flex: none; }
.bars .stack span { height: 12px; min-width: 2px; }
.bars .stack span:last-child { border-radius: 0 4px 4px 0; }
.bars li:hover .stack, .bars li:focus .stack { opacity: .75; }
`;

const SEGMENTS = [['agents', 'is-agent', 'agents and bots'], ['people', 'is-people', 'people'], ['unconfirmed', 'is-unconfirmed', 'unconfirmed']] as const;

export function stackedBars(rows: StackedRow[]): string {
  const total = (r: StackedRow) => r.agents + r.people + r.unconfirmed;
  const max = Math.max(1, ...rows.map(total));
  return `<ul class="bars">${rows
    .map((r) => {
      const parts = SEGMENTS.filter(([key]) => r[key] > 0);
      const tip = parts.map(([key, , words]) => `${formatCount(r[key])} ${words}`).join(' · ');
      const segments = parts
        .map(([key, cls]) => `<span class="${cls}" style="flex:${r[key]} 1 0"></span>`)
        .join('');
      return `<li tabindex="0" data-tip-title="${escapeHtml(r.label)}" data-tip-value="${escapeHtml(tip)}">
<span class="name">${escapeHtml(r.label)}${r.detail ? `<small>${escapeHtml(r.detail)}</small>` : ''}</span>
<span class="track"><span class="stack" style="width:calc((100% - 4rem) * ${(total(r) / max).toFixed(4)})">${segments}</span><span class="value">${formatCount(total(r))}</span></span>
</li>`;
    })
    .join('')}</ul>`;
}
