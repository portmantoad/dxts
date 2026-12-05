// Layouts: every order (or every single move) of a screen's movable blocks, scored by where a decision model's first
// click lands for each goal and profile, then ranked; language-model personas confirm the best few.
// The decision model narrows, personas decide: it underrates typing into a text box first.
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { parse } from 'yaml';

export interface Block { name: string; sel: string }
export interface LayoutGoal { id: string; prompt: string; keys: string[] }
export interface LayoutsFile {
  url: string;
  profiles?: string[];
  archetype?: string;
  prepare?: string;
  waitFor?: string;             // up to 8 s
  goals: LayoutGoal[];
  blocks: (string | Block)[];
  generate?: 'moves' | 'orders';
  max?: number;                 // orders: at most this many (120)
  layouts?: { id: string; patch: string }[];
  seeds?: number;               // glances per goal and profile (3)
}
export interface Layout { id: string; order?: number[]; patch: string }

export function loadLayouts(file: string): LayoutsFile & { dir: string } {
  const f = parse(readFileSync(file, 'utf8')) as LayoutsFile;
  const problems: string[] = [];
  if (!f.url) problems.push('url: missing');
  if (!f.goals?.length) problems.push('goals: at least one, each with an id, a prompt and keys');
  for (const g of f.goals ?? []) if (!g.id || !g.prompt || !g.keys?.length) problems.push(`goal ${g.id ?? '?'}: needs id, prompt and keys`);
  if ((f.blocks?.length ?? 0) < 2 && !f.layouts?.length) problems.push('blocks: two or more, or layouts written by hand');
  if (problems.length) throw new Error(`${file}:\n  ${problems.join('\n  ')}`);
  return { ...f, dir: dirname(file) };
}

export const blocksOf = (f: Pick<LayoutsFile, 'blocks'>): Block[] => (f.blocks ?? []).map((b) => (typeof b === 'string' ? { name: b, sel: b } : b));

// Each block's place is marked first, so blocks needn't share a parent or sit next to each other. Waits up to 8 s: an
// app may draw its screen after the page has settled.
export function orderPatch(blocks: Block[], order: number[]): string {
  return `(async () => { const sels = ${JSON.stringify(blocks.map((b) => b.sel))};
  let els = sels.map((s) => document.querySelector(s));
  for (const t0 = Date.now(); els.some((e) => !e) && Date.now() - t0 < 8000; els = sels.map((s) => document.querySelector(s))) await new Promise((r) => setTimeout(r, 100));
  const gone = els.findIndex((e) => !e); if (gone >= 0) throw new Error('layout: no ' + sels[gone]);
  for (const a of els) for (const b of els) if (a !== b && a.contains(b)) throw new Error('layout: one block holds another');
  const places = els.map((e) => { const m = document.createComment('place'); e.before(m); return m; });
  ${JSON.stringify(order)}.forEach((j, i) => places[i].replaceWith(els[j])); })()`;
}

// Wait for what the app draws late, else prepare can run before a welcome card appears.
export function layoutScript(f: Pick<LayoutsFile, 'prepare' | 'waitFor'>, l: Pick<Layout, 'patch'>): string {
  return `(async () => {
  ${f.waitFor ? `for (const t0 = Date.now(); !document.querySelector(${JSON.stringify(f.waitFor)}) && Date.now() - t0 < 8000;) await new Promise((r) => setTimeout(r, 100));` : ''}
  ${f.prepare ? `await (async () => { ${f.prepare} })(); await new Promise((r) => setTimeout(r, 400));` : ''}
  ${l.patch ? `await ${l.patch};` : ''}
})()`;
}

const describe = (blocks: Block[], order: number[]) => order.map((j) => blocks[j]!.name).join(' · ');

function permutations(n: number, max: number): number[][] {
  const out: number[][] = [];
  const go = (rest: number[], acc: number[]) => {
    if (out.length >= max) return;
    if (!rest.length) { out.push(acc); return; }
    for (let i = 0; i < rest.length; i++) go([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, rest[i]!]);
  };
  go([...Array(n).keys()], []);
  return out;
}

export function layoutsFor(f: LayoutsFile & { dir?: string }): Layout[] {
  const blocks = blocksOf(f), n = blocks.length;
  const orders: number[][] = [];
  const seen = new Set<string>();
  const add = (o: number[]) => { const k = o.join(','); if (!seen.has(k)) { seen.add(k); orders.push(o); } };
  add([...Array(n).keys()]);
  if (n >= 2) {
    if ((f.generate ?? 'moves') === 'orders') for (const o of permutations(n, f.max ?? 120)) add(o);
    else for (let from = 0; from < n; from++) for (let to = 0; to < n; to++) {
      if (from === to) continue;
      const o = [...Array(n).keys()].filter((i) => i !== from);
      o.splice(to, 0, from);
      add(o);
    }
  }
  const out: Layout[] = n >= 2 ? orders.map((o, i) => ({ id: i === 0 ? 'as it is' : describe(blocks, o), order: o, patch: orderPatch(blocks, o) })) : [{ id: 'as it is', patch: '' }];
  for (const l of f.layouts ?? []) {
    const p = /\.js$/.test(l.patch) ? readFileSync(isAbsolute(l.patch) ? l.patch : join(f.dir ?? '.', l.patch), 'utf8') : l.patch;
    out.push({ id: l.id, patch: p });
  }
  return out;
}

// keyP: the decision model's chance of a first click on a key element (its last spread, after any looks)
export interface LayoutScore { layout: string; goal: string; ability: string; seed: number; keyP: number; error?: string }
export interface LayoutRank { layout: string; mean: number; byGoal: Record<string, number>; worst: { goal: string; change: number }; errors: number }

// Each goal's change from the current layout shows a layout that helps one goal by hurting another.
export function rankLayouts(scores: LayoutScore[], goals: string[]): LayoutRank[] {
  const layouts = [...new Set(scores.map((s) => s.layout))];
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
  const byGoal = (l: string) => Object.fromEntries(goals.map((g) => [g, mean(scores.filter((s) => s.layout === l && s.goal === g && !s.error).map((s) => s.keyP))]));
  const base = byGoal(layouts[0]!);
  const runs = (l: string) => scores.filter((s) => s.layout === l).length;
  const broken = (r: { layout: string; errors: number }) => r.errors > 0.1 * runs(r.layout);
  return layouts.map((l) => {
    const bg = byGoal(l);
    const changes = goals.map((g) => ({ goal: g, change: bg[g]! - base[g]! }));
    return { layout: l, mean: mean(goals.map((g) => bg[g]!).filter((x) => !Number.isNaN(x))), byGoal: bg,
      worst: changes.reduce((a, b) => (b.change < a.change ? b : a)), errors: scores.filter((s) => s.layout === l && s.error).length };
  // A layout with more than a tenth of its runs failed isn't compared on what's left: it goes last.
  }).sort((a, b) => (broken(a) !== broken(b) ? (broken(a) ? 1 : -1) : Number.isNaN(b.mean) ? -1 : Number.isNaN(a.mean) ? 1 : b.mean - a.mean));
}

const pct = (x: number) => (Number.isNaN(x) ? '?' : `${Math.round(100 * x)} %`);
export function layoutsMarkdown(ranks: LayoutRank[], goals: string[], confirmed?: Record<string, Record<string, { key: number; n: number }>>): string {
  const head = ['Layout', 'Mean', ...goals, 'Worst change', ...(confirmed ? ['Personas'] : [])];
  const lines = [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`];
  for (const r of ranks) {
    const c = confirmed?.[r.layout];
    const opus = c ? goals.map((g) => (c[g] ? `${c[g]!.key}/${c[g]!.n}` : '–')).join(', ') : confirmed ? '' : undefined;
    lines.push(`| ${r.layout}${r.errors ? ` (${r.errors} failed)` : ''} | ${pct(r.mean)} | ${goals.map((g) => pct(r.byGoal[g]!)).join(' | ')} | ${r.layout === 'as it is' || Number.isNaN(r.worst.change) ? '' : `${r.worst.goal} ${r.worst.change >= 0 ? '+' : ''}${Math.round(100 * r.worst.change)}`} |${opus !== undefined ? ` ${opus} |` : ''}`);
  }
  return [
    '# Layouts', '',
    'Each layout scored by the chance a decision model\'s first click lands on each goal\'s key elements, averaged over',
    'profiles and glances. It narrows; the personas column, where there is one, is what decides.', '',
    ...lines, '',
  ].join('\n');
}
