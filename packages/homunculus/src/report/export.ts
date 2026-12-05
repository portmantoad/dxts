// The handoff as one page to share: a self-contained HTML file, no scripts, that prints.
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { listRuns } from './runs-list.ts';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function inline(s: string): string {
  const codes: string[] = [];
  let t = s.replace(/`([^`]+)`/g, (_, c: string) => `\u0000${codes.push(c) - 1}\u0000`);
  t = esc(t)
    // Web links only: a local replay or screenshot won't open for whoever receives the page.
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text: string, href: string) => /^https?:\/\//.test(href) ? `<a href="${href}">${text}</a>` : text)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  return t.replace(/\u0000(\d+)\u0000/g, (_, i: string) => `<code>${esc(codes[Number(i)]!)}</code>`);
}

export function markdownToHtml(md: string): string {
  const out: string[] = [], lines = md.replace(/\r/g, '').split('\n');
  let para: string[] = [], list: { depth: number; items: string[] }[] = [];
  const flushPara = () => { if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`); para = []; };
  const flushList = () => { while (list.length) { const l = list.pop()!; const html = `<ul>${l.items.map((x) => `<li>${x}</li>`).join('')}</ul>`; if (list.length) list.at(-1)!.items[list.at(-1)!.items.length - 1] += html; else out.push(html); } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    const li = /^(\s*)[-*]\s+(.*)$/.exec(line);
    if (h) { flushPara(); flushList(); out.push(`<h${h[1]!.length}>${inline(h[2]!)}</h${h[1]!.length}>`); continue; }
    if (line.trim().startsWith('|') && lines[i + 1]?.trim().match(/^\|[\s|:-]+\|$/)) {
      flushPara(); flushList();
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
      const head = cells(line); i++;
      const rows: string[][] = [];
      while (lines[i + 1]?.trim().startsWith('|')) rows.push(cells(lines[++i]!));
      out.push(`<table><thead><tr>${head.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (li) {
      flushPara();
      const depth = li[1]!.length;
      while (list.length && list.at(-1)!.depth > depth) { const l = list.pop()!; list.at(-1)!.items[list.at(-1)!.items.length - 1] += `<ul>${l.items.map((x) => `<li>${x}</li>`).join('')}</ul>`; }
      if (!list.length || list.at(-1)!.depth < depth) list.push({ depth, items: [] });
      list.at(-1)!.items.push(inline(li[2]!));
      continue;
    }
    if (!line.trim()) { flushPara(); flushList(); continue; }
    if (list.length && /^\s+\S/.test(line)) { const l = list.at(-1)!; l.items[l.items.length - 1] += ` ${inline(line.trim())}`; continue; }
    flushList(); para.push(line.trim());
  }
  flushPara(); flushList();
  return out.join('\n');
}

export function exportPage(md: string, o: { title?: string; source: string }): string {
  const title = o.title ?? /^#\s+(.*)$/m.exec(md)?.[1] ?? 'Playtest report';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
:root { --fg: #1d1d1f; --muted: #5b5b60; --bg: #fff; --line: #d9d9de; --head: #f4f4f6; --link: #1a5fb4; }
@media (prefers-color-scheme: dark) { :root { --fg: #ececf0; --muted: #a6a6ad; --bg: #161618; --line: #3a3a40; --head: #222226; --link: #78aeed; } }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 52rem; margin: 0 auto; padding: 2rem 1rem 4rem; }
h1 { font-size: 1.75rem; line-height: 1.2; margin: 0 0 1rem; } h2 { font-size: 1.3rem; margin: 2rem 0 .5rem; } h3 { font-size: 1.1rem; margin: 1.5rem 0 .5rem; }
p, li { max-width: 46rem; } a { color: var(--link); } code { font: .9em ui-monospace, Menlo, monospace; overflow-wrap: anywhere; }
table { border-collapse: collapse; margin: .5rem 0 1rem; display: block; overflow-x: auto; max-width: 100%; }
th, td { border: 1px solid var(--line); padding: .3rem .6rem; text-align: left; vertical-align: top; } th { background: var(--head); }
footer { color: var(--muted); font-size: .875rem; border-top: 1px solid var(--line); margin-top: 3rem; padding-top: 1rem; }
@media print { body { font-size: 11pt; } main { max-width: none; padding: 0; } a { color: inherit; } }
</style></head>
<body><main>
${markdownToHtml(md)}
<footer>Made by homunculus from ${esc(o.source)}. Synthetic browser findings under stated limits: simulated people with stated abilities, not user statements or population estimates.</footer>
</main></body></html>
`;
}

export async function exportHandoff(runs: string, source?: string, out?: string): Promise<string> {
  let md = source && source.endsWith('.md') ? source : undefined;
  if (!md && source?.endsWith('.json')) {
    const stem = basename(source).replace(/\.json$/, '');
    md = [`handoff-${stem}.md`, `brief-${stem}.md`].map((f) => join(runs, f)).find((f) => existsSync(f)) ?? join(runs, `handoff-${stem}.md`);
  }
  if (!md) md = (await listRuns(runs)).find((e) => e.kind === 'handoff')?.path;
  if (!md || !existsSync(md)) throw new Error(`no handoff${md ? ` at ${md}` : ` in ${runs}`}: homunc goals writes one when a batch ends, homunc handoff for any results file`);
  const file = out ?? md.replace(/\.md$/, '.html');
  await writeFile(file, exportPage(await readFile(md, 'utf8'), { source: basename(md) }));
  return file;
}
