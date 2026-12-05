// The paper test: a settings panel or page as text, only the rows in view, timed on the Director's clock (reading,
// Hick, Fitts, scrolling).
// No foveation: every label in view is read, so it is kinder than a real screen to a long block.
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { z } from 'zod';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { Chances, seedFrom } from '@dxts/core/chance.ts';
import { BACKSTOP, Clock, KLM, SCROLL_SEC, choiceSec, pointingSec, readingSec } from '@dxts/core/clock.ts';
import { Patience } from '@dxts/core/patience.ts';
import { NECESSITY, type AbilityProfile, type Archetype, type Necessity } from '@dxts/core/types.ts';
import { masker } from './ia.ts';
import type { Card, CardGroup, CardSet, CardsFile } from './cardsort.ts';

export const ROW_PX = 28;            // one panel row, CSS px, when a set has no rowPx
export const PANEL_PX = 280;         // CSS px
export const WATCH_SEC = 1;          // setting a control and looking at the picture: a starting value, not measured
export const DEFAULT_VIEWPORT = 24;  // rows on screen when a set doesn't say

export type PaperCard = Card & { rows?: number; static?: true };
export type PaperSet = Omit<CardSet, 'cards'> & { cards: PaperCard[]; viewport?: number; rowPx?: number; headerRows?: number; moreRows?: number };
export type PaperFile = Omit<CardsFile, 'sets'> & { sets: PaperSet[] };

export interface PaperTask {
  id: string; set: string; prompt: string;
  cards: string[];
  necessity?: Necessity;
  maxActions?: number;               // a target; the run stops at BACKSTOP times it
  archetypes?: string[];
}
export interface TasksFile { tasks: PaperTask[] }

export async function loadPaperTasks(file: string): Promise<TasksFile> {
  const f = parse(await readFile(file, 'utf8')) as TasksFile;
  if (!f?.tasks?.length) throw new Error(`${file}: a tasks file needs tasks`);
  return f;
}

export interface Row { kind: 'header' | 'fold' | 'more' | 'card'; group: number; label: string; rows: number; card?: PaperCard; open?: boolean; top: number }

const folded = (g: CardGroup) => !!g.hidden || (!!g.more?.length && g.more.length === g.cards.length);

export function layout(set: PaperSet, open: Set<string>): Row[] {
  const byId = new Map(set.cards.map((c) => [c.id, c]));
  const out: Row[] = [];
  let top = 0;
  const push = (r: Omit<Row, 'top'>) => { out.push({ ...r, top }); top += r.rows; };
  set.current.forEach((g, gi) => {
    const card = (id: string) => { const c = byId.get(id)!; push({ kind: 'card', group: gi, label: c.label, rows: c.rows ?? 1, card: c }); };
    if (folded(g)) {
      const isOpen = open.has(`g${gi}`);
      push({ kind: 'fold', group: gi, label: g.group, rows: set.headerRows ?? 1, open: isOpen });
      if (isOpen) g.cards.forEach(card);
      return;
    }
    if (g.group) push({ kind: 'header', group: gi, label: g.group, rows: set.headerRows ?? 1 });
    g.cards.filter((c) => !g.more?.includes(c)).forEach(card);
    if (g.more?.length) {
      const isOpen = open.has(`m${gi}`);
      push({ kind: 'more', group: gi, label: `More in ${g.group || 'this section'}`, rows: set.moreRows ?? 1, open: isOpen });
      if (isOpen) g.more.forEach(card);
    }
  });
  return out;
}

export const inView = (rows: Row[], scroll: number, viewport: number) => rows.filter((r) => r.top + r.rows > scroll && r.top < scroll + viewport);
const height = (rows: Row[]) => rows.reduce((n, r) => Math.max(n, r.top + r.rows), 0);
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

const Turn = z.object({
  thought: z.string().describe('what you make of what you see, as this person, in one or two sentences'),
  action: z.enum(['open', 'set', 'scroll_down', 'scroll_up', 'give_up']).describe('open (or close) a folded row, set or use a control, scroll, or give up'),
  item: z.number().int().optional().describe('for open and set: the number of the row'),
});

const SYSTEM = 'You are taking part in a usability test of an app. You see the screen as text: only the rows that fit on it, top to bottom. ' +
  'A row marked ▸ is folded: open it to see what is in it. "More below" means it goes on if you scroll. ' +
  'Act as the person described would, with their knowledge and words, not as an expert, and one step at a time. ' +
  'When you see the control you would use for what you came to do, set or use it. If nothing fits and you have had enough, give up.';

export interface PaperRun {
  variation: string; task: string; archetype: string; seed: number;
  found: boolean; gaveUp: boolean; ranOut: boolean; seconds: number; steps: number;
  scrolls: number; opens: number; wrongOpens: number; wrongSets: number; first: string; patienceLeft: number;
  path: string[]; thoughts: string[]; time: Record<string, number>;
}

export async function paperRun(o: { variation: string; file: PaperFile; task: PaperTask; archetype: Archetype; ability: AbilityProfile; seed: number; complete: Complete }): Promise<PaperRun> {
  const { task, archetype, ability } = o;
  const set = o.file.sets.find((s) => s.id === task.set);
  if (!set) throw new Error(`${o.variation}: no set ${task.set} for task ${task.id}`);
  for (const c of task.cards) if (!set.cards.some((x) => x.id === c)) throw new Error(`${o.variation}: task ${task.id} names ${c}, which ${set.id} hasn't`);
  const viewport = set.viewport ?? DEFAULT_VIEWPORT;
  // The same words go unread in every variation: the chances are the task's, archetype's and seed's, not the panel's.
  const shown = masker(archetype, new Chances(seedFrom(`paper/${task.id}/${archetype.id}/${o.seed}`, 'dice')));
  const clock = new Clock();
  const patience = new Patience({ max: Math.round(ability.stats.patience * NECESSITY[task.necessity ?? 'want']), secondsPerPatience: ability.attention.secondsPerPatience,
    timePressure: archetype.timePressure, errorMultiplier: ability.temperament.errorMultiplier, waitMultiplier: ability.temperament.waitMultiplier });
  const input = ability.senses.input === 'touch' ? 'touch' : 'mouse';
  const target = new Set(task.cards);
  const holds = new Set<string>();
  set.current.forEach((g, gi) => {
    if (folded(g) && g.cards.some((c) => target.has(c))) holds.add(`g${gi}`);
    if (!folded(g) && g.more?.some((c) => target.has(c))) holds.add(`m${gi}`);
  });
  const open = new Set<string>(), read = new Set<string>(), path: string[] = [], thoughts: string[] = [], said: string[] = [];
  let scroll = 0, pointer = { x: PANEL_PX / 2, y: (viewport * (set.rowPx ?? ROW_PX)) / 2 };
  let scrolls = 0, opens = 0, wrongOpens = 0, wrongSets = 0, steps = 0, found = false, gaveUp = false;
  const limit = BACKSTOP * (task.maxActions ?? 10);
  const brief = [`You are: ${archetype.context}`, `You know words like: ${archetype.knowledge.familiar.join(', ')}.`, '',
    `The app: ${o.file.app}${o.file.context ? `. ${o.file.context}` : ''}`, `On screen: ${set.title}.`, '', `What you came to do: ${task.prompt}`].join('\n');
  while (steps < limit && !patience.exhausted) {
    const rows = layout(set, open);
    const total = height(rows);
    scroll = Math.max(0, Math.min(scroll, Math.max(0, total - viewport)));
    const view = inView(rows, scroll, viewport);
    const fresh = view.filter((r) => !read.has(`${r.kind}:${r.group}:${r.card?.id ?? r.label}`));
    for (const r of fresh) read.add(`${r.kind}:${r.group}:${r.card?.id ?? r.label}`);
    const freshWords = fresh.reduce((n, r) => n + words(shown(r.label)), 0);
    if (freshWords) clock.add(readingSec(freshWords, ability.readingMode, ability.readingWpm), `reading: ${freshWords} words`);
    const lines = view.map((r, i) => {
      const n = `${i + 1}.`;
      if (r.kind === 'header') return `${n} ${shown(r.label).toUpperCase()}`;
      if (r.kind === 'fold' || r.kind === 'more') return `${n} ${r.open ? '▾' : '▸'} ${shown(r.label)}${r.open ? ' (open)' : ''}`;
      return `${n}    ${shown(r.label)}${r.card?.static ? '' : ' [control]'}`;
    });
    const user = [brief, '', `How you feel: ${patience.feeling()}`, '',
      scroll > 0 ? '(more above)' : '(top of the panel)', ...lines, scroll + viewport < total ? '(more below)' : '(end of the panel)',
      ...(said.length ? ['', 'What you have done so far:', ...said.slice(-8).map((s) => `- ${s}`)] : [])].join('\n');
    const { value } = await o.complete({ system: SYSTEM, user, schema: Turn });
    const turn = Turn.parse(value);
    steps++;
    thoughts.push(turn.thought);
    clock.add(KLM.decide, 'deciding');
    const actionable = view.filter((r) => r.kind === 'fold' || r.kind === 'more' || (r.kind === 'card' && !r.card?.static)).length;
    clock.add(choiceSec(actionable), `choosing: ${actionable} in view`);
    const row = turn.item !== undefined ? view[turn.item - 1] : undefined;
    const point = (r: Row) => {
      const px = set.rowPx ?? ROW_PX;
      const box = { x: 0, y: (r.top - scroll) * px, width: PANEL_PX, height: r.rows * px };
      clock.add(pointingSec(pointer, box, input), `pointing: ${r.label}`);
      pointer = { x: box.width / 2, y: box.y + box.height / 2 };
    };
    if (turn.action === 'give_up') { gaveUp = true; path.push('give up'); break; }
    if (turn.action === 'scroll_down' || turn.action === 'scroll_up') {
      const up = turn.action === 'scroll_up';
      const step = Math.max(1, Math.floor(0.9 * viewport));
      const before = scroll;
      scroll = Math.max(0, Math.min(scroll + (up ? -step : step), Math.max(0, total - viewport)));
      clock.add(SCROLL_SEC, `scroll: ${up ? 'up' : 'down'}`);
      scrolls++;
      path.push(`scroll ${up ? 'up' : 'down'}`);
      said.push(before === scroll ? `You tried to scroll ${up ? 'up' : 'down'}; the panel doesn't go further.` : `You scrolled ${up ? 'up' : 'down'}.`);
    } else if (turn.action === 'open' && row && (row.kind === 'fold' || row.kind === 'more')) {
      point(row);
      const key = `${row.kind === 'fold' ? 'g' : 'm'}${row.group}`;
      if (open.has(key)) { open.delete(key); path.push(`close ${row.label}`); said.push(`You closed ${row.label}.`); patience.damage('backtrack', `closed ${row.label}`, clock.seconds); }
      else {
        open.add(key); opens++; path.push(`open ${row.label}`); said.push(`You opened ${row.label}.`);
        if (!holds.has(key)) wrongOpens++;
      }
    } else if (turn.action === 'set' && row?.kind === 'card' && !row.card?.static) {
      point(row);
      clock.add(WATCH_SEC, `setting: ${row.label}`);
      path.push(`set ${row.card!.id}`);
      if (target.has(row.card!.id)) { found = true; break; }
      wrongSets++;
      said.push(`You tried ${row.label}: it didn't do what you came for.`);
      patience.damage('expectation_unmet', `set ${row.card!.id}`, clock.seconds);
    } else {
      path.push(`nothing (${turn.action}${turn.item ? ` ${turn.item}` : ''})`);
      said.push(`You tried to ${turn.action.replace('_', ' ')}${row ? ` "${row.label}"` : ''}; nothing happened.`);
      patience.damage('dead_click', `${turn.action} ${turn.item ?? ''}`, clock.seconds);
    }
    patience.tick(clock.seconds);
  }
  patience.tick(clock.seconds);
  return { variation: o.variation, task: task.id, archetype: archetype.id, seed: o.seed, found, gaveUp, ranOut: !found && !gaveUp && patience.exhausted,
    seconds: Number(clock.seconds.toFixed(2)), steps, scrolls, opens, wrongOpens, wrongSets, first: path[0] ?? '', patienceLeft: Math.max(0, patience.current),
    path, thoughts, time: clock.totals() };
}

// One-sided Mann-Whitney U: the chance that b's values sit this far above a's or more, if both come from one
// distribution. Exact up to 20 values in all, else the normal approximation with ties.
export function mannWhitneyGreater(a: number[], b: number[]): number {
  const all = [...a.map((v) => ({ v, g: 0 })), ...b.map((v) => ({ v, g: 1 }))].sort((x, y) => x.v - y.v);
  const ranks: number[] = new Array(all.length);
  for (let i = 0; i < all.length;) { let j = i; while (j + 1 < all.length && all[j + 1]!.v === all[i]!.v) j++; for (let k = i; k <= j; k++) ranks[k] = (i + j) / 2 + 1; i = j + 1; }
  const rb = all.reduce((s, x, i) => s + (x.g === 1 ? ranks[i]! : 0), 0);
  const n = all.length, nb = b.length;
  if (!a.length || !nb) return 1;
  if (n <= 20) {
    let hits = 0, total = 0;
    const pick = (start: number, left: number, sum: number) => {
      if (left === 0) { total++; if (sum >= rb - 1e-9) hits++; return; }
      for (let i = start; i <= n - left; i++) pick(i + 1, left - 1, sum + ranks[i]!);
    };
    pick(0, nb, 0);
    return hits / total;
  }
  const na = a.length, u = rb - (nb * (nb + 1)) / 2, mu = (na * nb) / 2;
  const ties = (() => { const c = new Map<number, number>(); for (const x of all) c.set(x.v, (c.get(x.v) ?? 0) + 1); return [...c.values()].reduce((s, t) => s + t ** 3 - t, 0); })();
  const sigma = Math.sqrt((na * nb / 12) * ((n + 1) - ties / (n * (n - 1))));
  if (sigma === 0) return 1;
  const zv = (u - mu - 0.5) / sigma;
  return 0.5 * erfc(zv / Math.SQRT2);
}
function erfc(x: number): number {
  const t = 1 / (1 + 0.5 * Math.abs(x));
  const y = t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? y : 2 - y;
}

const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export interface PaperSummary { variation: string; task: string; runs: number; found: number; seconds: number; scrolls: number; opens: number; wrongOpens: number; wrongSets: number;
  pSlower?: number; pWrongOpens?: number }

export function summarise(runs: PaperRun[], variations: string[]): PaperSummary[] {
  const out: PaperSummary[] = [];
  for (const task of [...new Set(runs.map((r) => r.task))]) {
    const base = runs.filter((r) => r.task === task && r.variation === variations[0]);
    for (const v of variations) {
      const rs = runs.filter((r) => r.task === task && r.variation === v);
      if (!rs.length) continue;
      const s: PaperSummary = { variation: v, task, runs: rs.length, found: rs.filter((r) => r.found).length, seconds: median(rs.map((r) => r.seconds)),
        scrolls: mean(rs.map((r) => r.scrolls)), opens: mean(rs.map((r) => r.opens)), wrongOpens: mean(rs.map((r) => r.wrongOpens)), wrongSets: mean(rs.map((r) => r.wrongSets)) };
      if (v !== variations[0] && base.length) {
        s.pSlower = mannWhitneyGreater(base.map((r) => r.seconds), rs.map((r) => r.seconds));
        s.pWrongOpens = mannWhitneyGreater(base.map((r) => r.wrongOpens), rs.map((r) => r.wrongOpens));
      }
      out.push(s);
    }
  }
  return out;
}

export function paperMarkdown(title: string, variations: string[], runs: PaperRun[], made: string): string {
  const sum = summarise(runs, variations);
  const p = (x?: number) => (x === undefined ? '' : x < 0.001 ? '< 0.001' : x.toFixed(3));
  const L = [`# The paper test: ${title}`, '', made, '',
    'A text test of a panel: only the rows in view, folds opened by hand, scrolling as an action, every action on the simulated clock. ' +
    'No foveation: every label in view is read and paid for, so it is kinder than a real screen to a long block in view. ' +
    `p is one-sided Mann-Whitney against ${variations[0]}: the chance of being this much slower (or opening this many wrong folds) by luck.`, ''];
  for (const task of [...new Set(sum.map((s) => s.task))]) {
    L.push(`## ${task}`, '', '| Variation | Found | Median s | Scrolls | Opens | Wrong opens | Wrong sets | p slower | p wrong opens |', '|---|---|---|---|---|---|---|---|---|');
    for (const s of sum.filter((x) => x.task === task))
      L.push(`| ${s.variation} | ${s.found}/${s.runs} | ${s.seconds.toFixed(1)} | ${s.scrolls.toFixed(1)} | ${s.opens.toFixed(1)} | ${s.wrongOpens.toFixed(1)} | ${s.wrongSets.toFixed(1)} | ${p(s.pSlower)} | ${p(s.pWrongOpens)} |`);
    const firsts = new Map<string, Map<string, number>>();
    for (const r of runs.filter((x) => x.task === task)) { const m = firsts.get(r.variation) ?? new Map(); m.set(r.first, (m.get(r.first) ?? 0) + 1); firsts.set(r.variation, m); }
    L.push('', ...variations.filter((v) => firsts.has(v)).map((v) => `- ${v}, first moves: ${[...firsts.get(v)!].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join('; ')}`), '');
  }
  return L.join('\n');
}
