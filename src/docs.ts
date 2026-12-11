import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface DocPage {
  slug: string;
  title: string;
  sidebarPosition: number;
  description: string;
  markdown: string;
}

interface HeadingItem {
  level: number;
  text: string;
  id: string;
}

const docsDirPath = fileURLToPath(new URL('../docs', import.meta.url));

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

function parseFrontmatter(raw: string, fallbackSlug: string): {
  meta: { id: string; title: string; sidebarPosition: number; description: string };
  body: string;
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) {
    return {
      meta: { id: fallbackSlug, title: fallbackSlug, sidebarPosition: 99, description: '' },
      body: raw,
    };
  }

  const yamlLines = match[1].split(/\r?\n/);
  const fields: Record<string, string> = {};
  for (const line of yamlLines) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    fields[key] = val;
  }

  return {
    meta: {
      id: fields.id || fallbackSlug,
      title: fields.title || fallbackSlug,
      sidebarPosition: Number(fields.sidebar_position ?? '99') || 99,
      description: fields.description || '',
    },
    body: match[2],
  };
}

export function loadDocPages(): DocPage[] {
  const files = readdirSync(docsDirPath).filter((f) => f.endsWith('.md') && !f.startsWith('.')).sort();
  const pages: DocPage[] = files.map((file) => {
    const raw = readFileSync(`${docsDirPath}/${file}`, 'utf8');
    const fallbackSlug = file.replace(/^\d+-/, '').replace(/\.md$/, '');
    const { meta, body } = parseFrontmatter(raw, fallbackSlug);
    return {
      slug: meta.id,
      title: meta.title,
      sidebarPosition: meta.sidebarPosition,
      description: meta.description,
      markdown: body,
    };
  });

  return pages.sort((a, b) => a.sidebarPosition - b.sidebarPosition || a.slug.localeCompare(b.slug));
}

function renderInline(text: string): string {
  // Split around inline code first so markdown inside backticks is not parsed
  const parts = text.split(/(`[^`]+`)/g);
  return parts
    .map((part) => {
      if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
        return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
      }
      let out = escapeHtml(part);
      // Markdown links [label](url)
      out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\)/g, '<a href="$2">$1</a>');
      // Bold **text**
      out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      // Italic *text*
      out = out.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
      return out;
    })
    .join('');
}

function renderTable(lines: string[]): string {
  const parseCells = (line: string): string[] =>
    line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());

  const headers = parseCells(lines[0]);
  const bodyLines = lines.slice(2);
  const thead = `<thead><tr>${headers.map((h) => `<th>${renderInline(h)}</th>`).join('')}</tr></thead>`;
  const tbody = `<tbody>${bodyLines
    .map((row) => `<tr>${parseCells(row).map((c) => `<td>${renderInline(c)}</td>`).join('')}</tr>`)
    .join('')}</tbody>`;
  return `<div class="table-wrap"><table>${thead}${tbody}</table></div>`;
}

export function renderMarkdownToHtml(markdown: string): { html: string; headings: HeadingItem[] } {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  const headings: HeadingItem[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block or Mermaid diagram
    // Docusaurus-style info string: ```mermaid title="How events are classified"
    const fenceMatch = line.match(/^```([a-zA-Z0-9_-]*)(?:\s+title="([^"]*)")?\s*$/);
    if (fenceMatch) {
      const lang = (fenceMatch[1] || 'text').toLowerCase();
      const title = fenceMatch[2]?.trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1; // skip closing ```
      const rawCode = codeLines.join('\n');
      if (lang === 'mermaid') {
        const name = escapeHtml(title || 'Diagram');
        out.push(`<figure class="mermaid-card" aria-label="${name}"><figcaption class="code-head"><span>${name}</span></figcaption><pre class="mermaid">${escapeHtml(rawCode)}</pre></figure>`);
      } else {
        out.push(
          `<div class="code-card"><div class="code-head"><span>${escapeHtml(title || lang)}</span><button type="button" class="copy-btn" onclick="copyCode(this)">Copy</button></div><pre><code>${escapeHtml(rawCode)}</code></pre></div>`
        );
      }
      continue;
    }

    // Docusaurus admonition :::tip / :::note / :::info / :::warning
    const admMatch = line.match(/^:::(note|tip|info|warning)(?:\s+(.*))?$/i);
    if (admMatch) {
      const kind = admMatch[1].toLowerCase();
      const title = admMatch[2]?.trim() || kind.toUpperCase();
      const bodyLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^:::\s*$/.test(lines[i])) {
        bodyLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      const inner = renderMarkdownToHtml(bodyLines.join('\n')).html;
      out.push(`<div class="admonition ${kind}"><div class="adm-title">${escapeHtml(title)}</div>${inner}</div>`);
      continue;
    }

    // Heading
    const headMatch = line.match(/^(#{1,4})\s+(.*)$/);
    if (headMatch) {
      const level = headMatch[1].length;
      const rawText = headMatch[2].trim();
      const id = slugifyHeading(rawText);
      if (level >= 2 && level <= 3) {
        headings.push({ level, text: rawText, id });
      }
      out.push(`<h${level} id="${escapeHtml(id)}">${renderInline(rawText)}</h${level}>`);
      i += 1;
      continue;
    }

    // Markdown table
    if (line.trim().startsWith('|') && i + 1 < lines.length && /^\|?[\s:|-]+\|/.test(lines[i + 1].trim())) {
      const tableLines: string[] = [line, lines[i + 1]];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i]);
        i += 1;
      }
      out.push(renderTable(tableLines));
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(`<li>${renderInline(lines[i].replace(/^\s*[-*]\s+/, ''))}</li>`);
        i += 1;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ''))}</li>`);
        i += 1;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Blockquote
    if (line.trim().startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      out.push(`<blockquote>${renderInline(quoteLines.join(' '))}</blockquote>`);
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,4}\s|```|:::|\s*[-*]\s|\s*\d+\.\s|\||>)/.test(lines[i])
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    out.push(`<p>${renderInline(paraLines.join(' '))}</p>`);
  }

  return { html: out.join('\n'), headings };
}

export function renderDocsPageHtml(slug?: string, isAuthenticated = false): { status: number; html: string } {
  const pages = loadDocPages();
  const targetSlug = slug || pages[0]?.slug || 'intro';
  const index = pages.findIndex((p) => p.slug === targetSlug);
  if (index === -1) {
    return {
      status: 404,
      html: `<!doctype html><html><body style="font-family:sans-serif;background:#0b0e14;color:#e6edf3;padding:40px"><h1>Doc page not found</h1><p><a href="/docs" style="color:#58a6ff">Return to Docs</a></p></body></html>`,
    };
  }

  const page = pages[index];
  const prevPage = index > 0 ? pages[index - 1] : null;
  const nextPage = index < pages.length - 1 ? pages[index + 1] : null;
  const { html: contentHtml, headings } = renderMarkdownToHtml(page.markdown);

  const sidebarLinks = pages
    .map(
      (p) =>
        `<a class="nav-item${p.slug === page.slug ? ' active' : ''}" href="/docs/${escapeHtml(p.slug)}">${escapeHtml(p.title)}</a>`
    )
    .join('');

  const tocLinks = headings
    .map(
      (h) =>
        `<a class="toc-item lvl-${h.level}" href="#${escapeHtml(h.id)}">${escapeHtml(h.text)}</a>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(page.title)} — AgentPulse Docs</title>
  <meta name="description" content="${escapeHtml(page.description)}" />
  <style>
    :root { color-scheme: dark; --bg: #0b0e14; --surface: #111622; --card: #161d2c; --border: #242e42; --text: #e6edf3; --muted: #8b949e; --accent: #38bdf8; --accent-soft: rgba(56,189,248,.12); --green: #3fb950; --amber: #d29922; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: var(--bg); color: var(--text); line-height: 1.65; }
    a { color: var(--accent); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .topbar { position: sticky; top: 0; z-index: 20; display: flex; justify-content: space-between; align-items: center; height: 58px; padding: 0 24px; background: rgba(11,14,20,.92); backdrop-filter: blur(8px); border-bottom: 1px solid var(--border); }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; color: var(--text); font-size: 15px; }
    .badge { font-size: 11px; padding: 2px 7px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); border: 1px solid rgba(56,189,248,.35); }
    .top-links { display: flex; align-items: center; gap: 16px; font-size: 13px; }
    .btn-link { padding: 6px 12px; border-radius: 6px; border: 1px solid var(--border); background: var(--surface); color: var(--text); }
    .btn-link:hover { border-color: var(--accent); text-decoration: none; }
    .layout { max-width: 1380px; margin: 0 auto; display: grid; grid-template-columns: 260px minmax(0, 1fr) 220px; gap: 28px; padding: 24px; }
    .sidebar { position: sticky; top: 82px; align-self: start; display: flex; flex-direction: column; gap: 4px; border-right: 1px solid var(--border); padding-right: 16px; }
    .sidebar-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); padding: 6px 10px; }
    .nav-item { display: block; padding: 8px 10px; border-radius: 6px; color: var(--muted); font-size: 14px; font-weight: 500; }
    .nav-item:hover { background: var(--surface); color: var(--text); text-decoration: none; }
    .nav-item.active { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
    .article { min-width: 0; max-width: 840px; }
    .crumb { font-size: 12px; color: var(--muted); margin-bottom: 10px; }
    .article h1 { font-size: 32px; line-height: 1.25; margin: 0 0 16px 0; letter-spacing: -0.02em; }
    .article h2 { font-size: 22px; margin: 32px 0 12px 0; padding-bottom: 6px; border-bottom: 1px solid var(--border); }
    .article h3 { font-size: 17px; margin: 24px 0 8px 0; }
    .article p { margin: 0 0 14px 0; color: #d5dde7; }
    .article ul, .article ol { margin: 0 0 16px 0; padding-left: 22px; color: #d5dde7; }
    .article li { margin-bottom: 6px; }
    .article code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.88em; background: var(--card); padding: 2px 6px; border-radius: 4px; border: 1px solid var(--border); }
    .code-card, .mermaid-card { margin: 16px 0 20px 0; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); overflow: hidden; }
    .code-head { display: flex; justify-content: space-between; align-items: center; padding: 7px 12px; background: var(--card); border-bottom: 1px solid var(--border); font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }
    .copy-btn { background: transparent; color: var(--muted); border: 1px solid var(--border); border-radius: 5px; padding: 2px 8px; font-size: 11px; cursor: pointer; }
    .copy-btn:hover { color: var(--text); border-color: var(--accent); }
    .code-card pre { margin: 0; padding: 14px 16px; overflow-x: auto; font-size: 13px; line-height: 1.5; }
    .code-card pre code { background: none; border: none; padding: 0; }
    .mermaid-card .code-head { text-transform: none; letter-spacing: 0; font-size: 13px; font-weight: 600; color: var(--text); }
    .mermaid-card .mermaid { margin: 0; padding: 18px; overflow-x: auto; display: flex; justify-content: center; font-size: 13px; }
    .table-wrap { overflow-x: auto; margin: 16px 0 20px 0; border: 1px solid var(--border); border-radius: 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    th, td { padding: 10px 12px; border-bottom: 1px solid var(--border); text-align: left; }
    th { background: var(--card); font-weight: 600; color: var(--text); }
    tr:last-child td { border-bottom: none; }
    .admonition { margin: 18px 0; padding: 12px 16px; border-radius: 8px; border-left: 4px solid var(--accent); background: var(--accent-soft); }
    .admonition.tip { border-left-color: var(--green); background: rgba(63,185,80,.1); }
    .admonition.warning { border-left-color: var(--amber); background: rgba(210,153,34,.1); }
    .adm-title { font-size: 12px; font-weight: 700; letter-spacing: .05em; margin-bottom: 4px; }
    .admonition p:last-child { margin-bottom: 0; }
    .pager { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-top: 38px; padding-top: 20px; border-top: 1px solid var(--border); }
    .pager a { display: block; padding: 12px 14px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); }
    .pager a:hover { border-color: var(--accent); text-decoration: none; }
    .pager .dir { font-size: 11px; color: var(--muted); text-transform: uppercase; }
    .pager .ptitle { font-size: 14px; font-weight: 600; color: var(--text); }
    .pager .next { text-align: right; }
    .toc { position: sticky; top: 82px; align-self: start; border-left: 1px solid var(--border); padding-left: 14px; }
    .toc-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); margin-bottom: 8px; }
    .toc-item { display: block; font-size: 13px; color: var(--muted); padding: 4px 0; }
    .toc-item.lvl-3 { padding-left: 12px; font-size: 12px; }
    @media (max-width: 1080px) { .layout { grid-template-columns: 220px minmax(0, 1fr); } .toc { display: none; } }
    @media (max-width: 760px) { .layout { grid-template-columns: 1fr; } .sidebar { position: static; border-right: none; border-bottom: 1px solid var(--border); padding-bottom: 12px; } }
  </style>
</head>
<body>
  <header class="topbar">
    <a class="brand" href="/docs">
      <span>AgentPulse</span>
      <span class="badge">Docs</span>
    </a>
    <nav class="top-links">
      <a href="/docs/why-agentpulse">Why AgentPulse</a>
      <a href="/docs/setup-tracking">Setup</a>
      <a href="/docs/mcp-and-api">MCP &amp; API</a>
      <a class="btn-link" href="${isAuthenticated ? '/' : '/login'}">${isAuthenticated ? 'Dashboard' : 'Sign In'}</a>
    </nav>
  </header>
  <div class="layout">
    <aside class="sidebar">
      <div class="sidebar-label">Documentation</div>
      ${sidebarLinks}
    </aside>
    <main class="article">
      <div class="crumb">Docs / ${escapeHtml(page.title)}</div>
      ${contentHtml}
      <div class="pager">
        <div>${prevPage ? `<a href="/docs/${escapeHtml(prevPage.slug)}"><div class="dir">← Previous</div><div class="ptitle">${escapeHtml(prevPage.title)}</div></a>` : ''}</div>
        <div>${nextPage ? `<a class="next" href="/docs/${escapeHtml(nextPage.slug)}"><div class="dir">Next →</div><div class="ptitle">${escapeHtml(nextPage.title)}</div></a>` : ''}</div>
      </div>
    </main>
    <aside class="toc">
      <div class="toc-title">On This Page</div>
      ${tocLinks || '<span class="toc-item">Overview</span>'}
    </aside>
  </div>
  <script>
    function copyCode(btn) {
      const code = btn.closest('.code-card').querySelector('pre code').textContent;
      navigator.clipboard?.writeText(code).then(() => {
        btn.textContent = 'Copied';
        setTimeout(() => { btn.textContent = 'Copy'; }, 1400);
      });
    }
  </script>
  <script type="module">
    import mermaid from 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs';
    mermaid.initialize({ startOnLoad: true, theme: 'dark', securityLevel: 'strict' });
  </script>
</body>
</html>`;

  return { status: 200, html };
}
