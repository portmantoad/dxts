// changes.yaml: what goes in the pull request and what's left for the app's owner (decisions not taken, with what each
// option did).
// The page states decisions; it isn't a ballot.
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { parse } from 'yaml';

export type Side = 'top' | 'bottom' | 'left' | 'right';
// a tap mark draws the area that takes a tap, not the element's box
export interface Mark { sel: string; label?: string; side?: Side; kind?: 'ring' | 'tap'; pad?: number }
export type Step =
  | { click: string } | { tap: string } | { type: string; into?: string } | { press: string }
  | { scroll: string; block?: 'start' | 'center' | 'end' } | { wait: number } | { eval: string }
  | { keyboard: true } | { block: string } | { reload: true };
// x, w and h override the element's own
export type Crop = 'viewport' | { x: number; y: number; w: number; h: number }
  | { around: string; top?: number; bottom?: number; left?: number; right?: number; x?: number; w?: number; h?: number };
export interface ShotSpec {
  id: string; side: 'before' | 'after';
  profile: string;
  url?: string;
  steps?: Step[]; setup?: boolean;
  crop?: Crop; marks?: Mark[];
}
export interface NumberSpec {
  was?: string; now?: string; label?: string;
  runs?: { before: string | string[]; after: string | string[]; ability?: string; goal?: string };
}
export interface Item {
  id: string; title: string;
  text: string;
  why?: string;
  commits?: string[];
  shots?: string[];
  numbers?: NumberSpec[];
}
export interface Group { title: string; text?: string; items: Item[] }
export interface ChangesSpec {
  title: string; eyebrow?: string; lead?: string; who?: string[];
  before: { url: string; ref?: string }; after: { url: string; ref?: string };
  repo?: string;
  setup?: Step[];
  microphone?: boolean;
  fixes: Item[]; left?: Item[]; groups?: Group[]; notes?: { title: string; text: string }[];
  tested?: string;
  pr?: { title?: string; intro?: string; page?: string; checks?: { run: string; cwd?: string }[]; links?: string[] };
  shots?: ShotSpec[];
  dir: string;
}

export function loadChanges(file: string): ChangesSpec {
  const raw = parse(readFileSync(file, 'utf8')) as Omit<ChangesSpec, 'dir'>;
  const spec: ChangesSpec = { ...raw, dir: dirname(resolve(file)) };
  const problems = checkChanges(spec);
  if (problems.length) throw new Error(`${file}:\n  ${problems.join('\n  ')}`);
  return spec;
}

// relative to the file, ~ for home
export function pathIn(spec: ChangesSpec, p: string): string {
  const q = p.startsWith('~/') ? join(process.env.HOME ?? '', p.slice(2)) : p;
  return isAbsolute(q) ? q : join(spec.dir, q);
}

export function allItems(spec: ChangesSpec): Item[] {
  return [...spec.fixes, ...(spec.left ?? []), ...(spec.groups ?? []).flatMap((g) => g.items)];
}

export function checkChanges(spec: ChangesSpec): string[] {
  const out: string[] = [];
  if (!spec.title) out.push('title: missing');
  if (!spec.before?.url || !spec.after?.url) out.push('before and after: each needs a url');
  if (!Array.isArray(spec.fixes)) out.push('fixes: missing (a list, possibly empty)');
  const shots = new Set((spec.shots ?? []).map((s) => s.id)), ids = new Set<string>();
  for (const s of spec.shots ?? []) {
    if (s.side !== 'before' && s.side !== 'after') out.push(`shot ${s.id}: side is before or after`);
    if (!s.profile) out.push(`shot ${s.id}: profile missing`);
  }
  for (const it of allItems(spec)) {
    if (!it.id || !it.title || !it.text) out.push(`${it.id ?? it.title ?? 'an item'}: needs id, title and text`);
    if (ids.has(it.id)) out.push(`${it.id}: used twice`);
    ids.add(it.id);
    for (const s of it.shots ?? []) if (!shots.has(s)) out.push(`${it.id}: no shot "${s}" under shots`);
    if ((it.shots?.length ?? 0) > 2) out.push(`${it.id}: one shot, or a before and an after`);
    for (const n of it.numbers ?? []) if (!n.runs && (n.was === undefined || n.now === undefined)) out.push(`${it.id}: a number needs was and now, or runs`);
  }
  for (const f of spec.fixes ?? []) if (!f.commits?.length) out.push(`${f.id}: a fix needs its commits`);
  return out;
}
