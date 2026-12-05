// What's in the results folder: goals batches (rechecks among them), handoffs, findings and the MCP server's jobs,
// newest first.
import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';

export interface RunEntry { kind: 'goals' | 'handoff' | 'findings' | 'job'; path: string; when: string; summary: string }

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function summarise(kind: RunEntry['kind'], path: string): Promise<string> {
  try {
    if (kind === 'goals') {
      const r = JSON.parse(await readFile(path, 'utf8')) as { rows?: { goal: string; ability: string; outcome: string }[]; made?: { model?: string; batch?: string } };
      const rows = r.rows ?? [];
      const ok = rows.filter((x) => x.outcome === 'success').length;
      const goals = new Set(rows.map((x) => x.goal)).size, abilities = [...new Set(rows.map((x) => x.ability))];
      return `${plural(rows.length, 'run')} of ${plural(goals, 'goal')} (${abilities.join(', ')}): ${ok} succeeded` +
        (r.made?.model ? `; ${r.made.model}` : '') + (r.made?.batch ? `; batch ${r.made.batch}` : '');
    }
    if (kind === 'findings') {
      const f = JSON.parse(await readFile(path, 'utf8')) as { severity?: string }[];
      const by = new Map<string, number>();
      for (const x of f) by.set(x.severity ?? '?', (by.get(x.severity ?? '?') ?? 0) + 1);
      return `${plural(f.length, 'finding')}${f.length ? ` (${[...by].map(([k, n]) => `${n} ${k}`).join(', ')})` : ''}`;
    }
    if (kind === 'handoff') return (await readFile(path, 'utf8')).split('\n').find((l) => l.startsWith('# '))?.slice(2) ?? 'the handoff';
    const lines = (await readFile(path, 'utf8')).trim().split('\n').filter(Boolean);
    return lines.at(-1)?.slice(0, 160) ?? '(no output)';
  } catch (e) { return `(unreadable: ${(e as Error).message.slice(0, 80)})`; }
}

export async function listRuns(dir: string, o: { limit?: number } = {}): Promise<RunEntry[]> {
  if (!existsSync(dir)) return [];
  const found: { kind: RunEntry['kind']; path: string }[] = [];
  for (const f of await readdir(dir)) {
    if (/^goals-.*\.json$/.test(f)) found.push({ kind: 'goals', path: join(dir, f) });
    else if (/^(handoff|brief)-.*\.md$/.test(f)) found.push({ kind: 'handoff', path: join(dir, f) });
    else if (f === 'findings.json') found.push({ kind: 'findings', path: join(dir, f) });
  }
  if (existsSync(join(dir, 'jobs'))) for (const f of await readdir(join(dir, 'jobs'))) if (f.endsWith('.log')) found.push({ kind: 'job', path: join(dir, 'jobs', f) });
  const dated = await Promise.all(found.map(async (x) => ({ ...x, mtime: (await stat(x.path)).mtimeMs })));
  dated.sort((a, b) => b.mtime - a.mtime);
  const shown = dated.slice(0, o.limit ?? dated.length);
  return Promise.all(shown.map(async (x) => ({ kind: x.kind, path: x.path, when: new Date(x.mtime).toISOString().slice(0, 16).replace('T', ' '), summary: await summarise(x.kind, x.path) })));
}

export function runsMarkdown(entries: RunEntry[], dir: string, total?: number): string {
  if (!entries.length) return `Nothing in ${dir} yet.`;
  const L = [`${dir}${total && total > entries.length ? ` (the newest ${entries.length} of ${total}; --all for every one)` : ''}:`, ''];
  for (const e of entries) L.push(`${e.when}  ${e.kind.padEnd(8)}  ${basename(e.path)}`, `                    ${e.summary}`);
  return L.join('\n');
}
