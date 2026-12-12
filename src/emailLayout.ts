import { escapeHtml } from './publicPage.ts';

export const e = escapeHtml;

// Email clients ignore stylesheets, so every style is inline
export const P = 'margin:0 0 14px;font-size:15px;line-height:1.5;color:#1f2328;';
export const H2 = 'margin:26px 0 10px;font-size:17px;color:#1f2328;';
export const MUTED = 'color:#59636e;font-size:13px;';
export const CELL = 'padding:6px 10px 6px 0;font-size:14px;border-bottom:1px solid #e6e8eb;';

export function emailPage(title: string, inner: string, footer: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${e(title)}</title></head>
<body style="margin:0;background:#f6f7f9;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;">
<div style="max-width:600px;margin:0 auto;padding:28px 22px;background:#ffffff;">
<p style="margin:0 0 18px;font-weight:700;font-size:15px;color:#1f2328;">AgentPulse</p>
${inner}
<p style="margin:30px 0 0;${MUTED}">${footer}</p>
</div></body></html>`;
}

export const table = (head: string[], rows: string[][]) =>
  `<table style="border-collapse:collapse;width:100%;margin:0 0 8px;"><tr>${head.map((h) => `<th align="left" style="${CELL}${MUTED}font-weight:600;">${e(h)}</th>`).join('')}</tr>${rows
    .map((r) => `<tr>${r.map((c) => `<td style="${CELL}">${c}</td>`).join('')}</tr>`)
    .join('')}</table>`;
