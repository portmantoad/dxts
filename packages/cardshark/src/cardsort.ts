// The card sort: how an app's people would group and order its pieces. Open and closed sorts, one model call each per
// archetype, set and seed; the analysis needs no model.
// Cards are shuffled each sort so no order is copied.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parse } from 'yaml';
import { z } from 'zod';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { DEFAULT_MODEL } from '@dxts/core/runners/anthropic.ts';
import { Chances, mulberry32, seedFrom } from '@dxts/core/chance.ts';
import type { Archetype } from '@dxts/core/types.ts';
import { masker } from './ia.ts';

export interface Card { id: string; label: string; hint?: string }
// hidden: the whole group behind "more"; more: those of its cards behind the group's own "More"
export interface CardGroup { group: string; cards: string[]; hidden?: true; more?: string[] }
export interface CardSet { id: string; title: string; context?: string; note?: string; cards: Card[]; current: CardGroup[]; sections?: string[] }
export interface CardsFile { app: string; context?: string; sets: CardSet[]; sections?: string[]; archetypes?: Archetype[] }

export async function loadCards(file: string): Promise<CardsFile> {
  const f = parse(await readFile(file, 'utf8')) as CardsFile;
  if (!f?.sets?.length) throw new Error(`${file}: a cards file needs sets`);
  for (const s of f.sets) {
    const ids = new Set(s.cards.map((c) => c.id));
    if (ids.size !== s.cards.length) throw new Error(`${s.id}: two cards share an id`);
    const placed = s.current.flatMap((g) => g.cards);
    const stray = placed.filter((c) => !ids.has(c));
    if (stray.length) throw new Error(`${s.id}: the current grouping names cards the set doesn't have: ${stray.join(', ')}`);
    if (new Set(placed).size !== placed.length || placed.length !== ids.size) throw new Error(`${s.id}: the current grouping must hold each card once`);
    for (const g of s.current) if (g.more?.some((c) => !g.cards.includes(c))) throw new Error(`${s.id}: ${g.group}'s "more" names cards not in it`);
  }
  return f;
}

export const sectionsOf = (f: CardsFile, s: CardSet): string[] => s.sections ?? f.sections ?? s.current.filter((g) => !g.hidden).map((g) => g.group);

export interface Sort {
  set: string; archetype: string; seed: number; kind: 'open' | 'closed';
  groups: { name: string; cards: string[] }[];
  inView: string[];
  unneeded?: string[];
  missing?: string[];
  unplaced: string[];
  thought: string;
  key: string;
  model?: string;
  cap?: number;
}

const OpenSort = z.object({
  thought: z.string().describe('how you went about it, as this person, in one or two sentences'),
  groups: z.array(z.object({
    name: z.string().describe('your name for the group'),
    cards: z.array(z.number().int()).describe('the numbers of the cards in this group, in the order you would expect them'),
  })).describe('your groups, in the order you would expect them, first to last'),
  inView: z.array(z.number().int()).describe('the numbers of the cards you would want in view without opening anything'),
  unneeded: z.array(z.number().int()).default([]).describe('the numbers of any cards you would never use or that seem pointless here; empty if none'),
  missing: z.array(z.string()).default([]).describe('anything you would look for among these that is not here, each in a few words of your own; empty if nothing'),
});
const closedSchema = (sections: string[]) => z.object({
  thought: z.string().describe('how you went about it, as this person, in one or two sentences'),
  placements: z.array(z.object({ card: z.number().int(), section: z.enum(['not sure', ...sections] as [string, ...string[]]) })),
});

const OPEN_GROUPS = 'Make groups that make sense to you and name them in your own words.';
const OPEN_SYSTEM = 'You are taking part in a card sort for an app. Each card is one thing in the app: a setting, a control or a menu item. ' +
  `Sort the cards as the person described would, with their knowledge and words, not as a designer. ${OPEN_GROUPS} ` +
  'Put the groups in the order you would expect to meet them, and the cards in each group in the order you would expect. Use every card once. ' +
  'Then say which cards you would want to see straight away, without opening anything. ' +
  'Last, say which cards, if any, you would never use, and what you would look for among these cards that is not here: another one of the same kind, ' +
  'not a feature of the rest of the app. Leave either empty if nothing comes to mind.';
const CLOSED_SYSTEM = 'You are taking part in a card sort for an app. Each card is one thing in the app: a setting, a control or a menu item. ' +
  'Put each card in the section where you, as the person described, would look for it, with their knowledge and words, not as a designer. ' +
  'If no section fits, say "not sure".';

// Caps on the open sort's groups, as shares of the uncapped count. Uncapped, models sort in finer groups than people
// make; capped, they match people's groupings better (Kuric, Demcak & Krajcovic 2026, CC BY-NC 4.0). A panel's sections
// still come from the uncapped sorts.
export const CAP_SHARES = [0.45, 0.55, 0.65, 0.75, 0.85];
export const sortKey = (s: Pick<Sort, 'set' | 'archetype' | 'seed' | 'kind' | 'cap'>) => `${s.set}|${s.archetype}|${s.seed}|${s.kind}${s.cap ? '|capped' : ''}`;
// Never below 3, and none where the uncapped sorts make 3 groups or fewer: the study's caps went no lower than 3.
export function capsFor(uncapped: Sort[]): number[] {
  if (!uncapped.length) return [];
  const n = uncapped.reduce((a, s) => a + s.groups.length, 0) / uncapped.length;
  return n <= 3 ? [] : [...new Set(CAP_SHARES.map((f) => Math.max(3, Math.round(f * n))))];
}

function shuffled<T>(xs: T[], random: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
}

export async function sortCards(o: { file: CardsFile; set: CardSet; archetype: Archetype; seed: number; kind: 'open' | 'closed'; complete: Complete; cache?: Map<string, Sort>; model?: string; cap?: number; sameCards?: boolean }): Promise<Sort> {
  const { set, archetype, seed, kind } = o;
  const shown = masker(archetype, new Chances(seedFrom(`cards/${set.id}/${archetype.id}/${seed}`, 'dice')));
  const order = shuffled(set.cards, mulberry32(seedFrom('cards', set.id, archetype.id, seed, kind)));
  const sections = sectionsOf(o.file, set);
  const user = [`You are: ${archetype.context}`, `You know words like: ${archetype.knowledge.familiar.join(', ')}.`, '',
    `The app: ${o.file.app}${o.file.context ? `. ${o.file.context}` : ''}`, `These cards are ${set.title}${set.context ? `. ${set.context}` : ''}.`, '',
    'The cards:', ...order.map((c, i) => `${i + 1}. ${shown(c.label)}${c.hint ? ` (${shown(c.hint)})` : ''}`),
    ...(kind === 'closed' ? ['', 'The sections:', ...sections.map((s) => `- ${s}`)] : [])].join('\n');
  // The model joins the key only when it isn't the default, so sorts by the default model keep their key.
  const model = o.model && o.model !== DEFAULT_MODEL ? o.model : undefined;
  const cap = kind === 'open' ? o.cap : undefined;
  const system = kind === 'open' ? (cap ? OPEN_SYSTEM.replace(OPEN_GROUPS, `${OPEN_GROUPS} Make no more than ${cap} groups.`) : OPEN_SYSTEM) : CLOSED_SYSTEM;
  const key = createHash('sha256').update(JSON.stringify([system, user, ...(model ? [model] : [])])).digest('hex').slice(0, 16);
  const cacheKey = sortKey({ set: set.id, archetype: archetype.id, seed, kind, ...(cap ? { cap } : {}) });
  const hit = o.cache?.get(cacheKey);
  if (hit?.key === key) return hit;
  if (o.sameCards && hit && !hit.cap === !cap && hit.model === model) {
    const had = new Set([...hit.groups.flatMap((g) => g.cards), ...hit.unplaced]);
    if (had.size === set.cards.length && set.cards.every((c) => had.has(c.id))) return hit;
  }
  const at = (n: number) => order[n - 1]?.id;
  const base = { set: set.id, archetype: archetype.id, seed, kind, key, ...(model ? { model } : {}), ...(cap ? { cap } : {}) };
  if (kind === 'open') {
    const { value } = await o.complete({ system, user, schema: OpenSort });
    const v = OpenSort.parse(value);
    const seen = new Set<string>();
    const groups = v.groups.map((g) => ({ name: g.name.trim(), cards: g.cards.map(at).filter((c): c is string => !!c && !seen.has(c) && !!seen.add(c)) })).filter((g) => g.cards.length);
    const unneeded = [...new Set(v.unneeded.map(at).filter((c): c is string => !!c))], missing = v.missing.map((x) => x.trim()).filter(Boolean);
    return { ...base, groups, inView: [...new Set(v.inView.map(at).filter((c): c is string => !!c))], ...(unneeded.length ? { unneeded } : {}), ...(missing.length ? { missing } : {}), unplaced: set.cards.map((c) => c.id).filter((c) => !seen.has(c)), thought: v.thought };
  }
  const schema = closedSchema(sections);
  const { value } = await o.complete({ system: CLOSED_SYSTEM, user, schema });
  const v = schema.parse(value);
  const placed = new Map<string, string>();
  for (const p of v.placements) { const c = at(p.card); if (c && !placed.has(c)) placed.set(c, p.section); }
  const groups = sections.map((name) => ({ name, cards: order.map((c) => c.id).filter((c) => placed.get(c) === name) }));
  return { ...base, groups, inView: [], unplaced: set.cards.map((c) => c.id).filter((c) => !placed.has(c) || placed.get(c) === 'not sure'), thought: v.thought };
}

export function cooccurrence(cards: string[], sorts: Sort[]): number[][] {
  const n = cards.length, idx = new Map(cards.map((c, i) => [c, i]));
  const together = cards.map(() => new Array<number>(n).fill(0)), both = cards.map(() => new Array<number>(n).fill(0));
  for (const s of sorts) {
    const groupOf = new Map<number, number>();
    s.groups.forEach((g, gi) => g.cards.forEach((c) => { const i = idx.get(c); if (i !== undefined) groupOf.set(i, gi); }));
    for (const [i, gi] of groupOf) for (const [j, gj] of groupOf) { both[i]![j]!++; if (gi === gj) together[i]![j]!++; }
  }
  return together.map((row, i) => row.map((t, j) => (i === j ? 1 : both[i]![j]! ? t / both[i]![j]! : 0)));
}

// Average-linkage clustering, merging while the two closest clusters average at least `cut`.
export function consensus(m: number[][], cut = 0.5): number[][] {
  let clusters = m.map((_, i) => [i]);
  const link = (a: number[], b: number[]) => a.reduce((s, i) => s + b.reduce((t, j) => t + m[i]![j]!, 0), 0) / (a.length * b.length);
  for (;;) {
    let best = -1, bi = -1, bj = -1;
    for (let i = 0; i < clusters.length; i++) for (let j = i + 1; j < clusters.length; j++) {
      const l = link(clusters[i]!, clusters[j]!);
      if (l > best) { best = l; bi = i; bj = j; }
    }
    if (best < cut || bi < 0) return clusters;
    clusters = [...clusters.filter((_, k) => k !== bi && k !== bj), [...clusters[bi]!, ...clusters[bj]!]];
  }
}

export function rand(a: Sort, b: Sort): number {
  const ga = new Map<string, number>(), gb = new Map<string, number>();
  a.groups.forEach((g, i) => g.cards.forEach((c) => ga.set(c, i)));
  b.groups.forEach((g, i) => g.cards.forEach((c) => gb.set(c, i)));
  const cs = [...ga.keys()].filter((c) => gb.has(c));
  let same = 0, pairs = 0;
  for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
    pairs++;
    if ((ga.get(cs[i]!) === ga.get(cs[j]!)) === (gb.get(cs[i]!) === gb.get(cs[j]!))) same++;
  }
  return pairs ? same / pairs : 1;
}

// Mean Rand index over pairs of sorts, against the same with each sort's cards shuffled among its groups (group sizes
// kept), averaged over `draws` shuffles.
export function agreement(sorts: Sort[], draws = 50, seed = 'agreement'): { observed: number; chance: number } {
  const mean = (ss: Sort[]) => { let t = 0, n = 0; for (let i = 0; i < ss.length; i++) for (let j = i + 1; j < ss.length; j++) { t += rand(ss[i]!, ss[j]!); n++; } return n ? t / n : 1; };
  const random = mulberry32(seedFrom(seed));
  let chance = 0;
  for (let d = 0; d < draws; d++) chance += mean(sorts.map((s) => {
    const cards = shuffled(s.groups.flatMap((g) => g.cards), random);
    let k = 0;
    return { ...s, groups: s.groups.map((g) => ({ name: g.name, cards: g.cards.map(() => cards[k++]!) })) };
  }));
  return { observed: mean(sorts), chance: chance / draws };
}

export interface ConsensusGroup { names: string[]; cards: string[]; agreement: number; at: number }
export interface CardReading {
  id: string; label: string; current: string; hidden: boolean;
  fit: number;
  inView: number;
  unneeded: number;
  closed?: { top: string; share: number; home: number };
  misgrouped: boolean; buried: boolean; ambiguous: boolean;
  at: number;                      // 0 (first) to 1 (last)
  currentAt: number;               // 0 to 1
}
export interface SetReading {
  set: string; title: string; sorts: number; closedSorts: number;
  agreement: { observed: number; chance: number };
  groups: ConsensusGroup[];
  broad?: ConsensusGroup[];
  cards: CardReading[];
  matchesCurrent: number;
  missing: { words: string; archetype: string; seed: number }[];
}

function placeIn(s: Sort, card: string): number | undefined {
  const flat = s.groups.flatMap((g) => g.cards);
  const i = flat.indexOf(card);
  return i < 0 ? undefined : flat.length > 1 ? i / (flat.length - 1) : 0;
}

const tidy = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

export function readSet(file: CardsFile, set: CardSet, sorts: Sort[]): SetReading {
  const open = sorts.filter((s) => s.set === set.id && s.kind === 'open'), closed = sorts.filter((s) => s.set === set.id && s.kind === 'closed');
  // Place, in view and unneeded come from the uncapped sorts: the caps were fitted on groups only.
  const capped = open.filter((s) => s.cap), grouping = capped.length < open.length ? open.filter((s) => !s.cap) : open;
  const ids = set.cards.map((c) => c.id);
  const m = cooccurrence(ids, grouping);
  const clusters = open.length ? consensus(m) : ids.map((_, i) => [i]);
  const currentOrder = set.current.flatMap((g) => g.cards);
  const at = (c: string) => { const ps = grouping.map((s) => placeIn(s, c)).filter((p): p is number => p !== undefined); return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : currentOrder.indexOf(c) / Math.max(1, currentOrder.length - 1); };
  const build = (cls: number[][], mm: number[][], from: Sort[]): ConsensusGroup[] => cls.map((cl) => {
    const cards = cl.map((i) => ids[i]!).sort((a, b) => at(a) - at(b));
    let t = 0, n = 0;
    for (const i of cl) for (const j of cl) if (i < j) { t += mm[i]![j]!; n++; }
    const names = new Map<string, number>();
    for (const s of from) for (const g of s.groups) if (g.cards.filter((c) => cards.includes(c)).length > cards.length / 2) names.set(tidy(g.name), (names.get(tidy(g.name)) ?? 0) + 1);
    return { names: [...names].sort((a, b) => b[1] - a[1]).map(([nm]) => nm).slice(0, 3), cards, agreement: n ? t / n : 1, at: cards.reduce((a, c) => a + at(c), 0) / cards.length };
  }).sort((a, b) => a.at - b.at);
  const groups = build(clusters, m, grouping);
  const mb = capped.length && capped.length < open.length ? cooccurrence(ids, capped) : undefined;
  const broad = mb ? build(consensus(mb), mb, capped) : undefined;
  const groupOfCurrent = new Map(set.current.flatMap((g) => g.cards.map((c) => [c, g] as const)));
  const sections = sectionsOf(file, set);
  const cards: CardReading[] = set.cards.map((c, i) => {
    const cl = clusters.find((x) => x.includes(i))!;
    const others = cl.filter((j) => j !== i);
    const fit = others.length ? others.reduce((a, j) => a + m[i]![j]!, 0) / others.length : 1;
    const cur = groupOfCurrent.get(c.id)!;
    const inView = grouping.length ? grouping.filter((s) => s.inView.includes(c.id)).length / grouping.length : 0;
    const unneeded = grouping.length ? grouping.filter((s) => s.unneeded?.includes(c.id)).length / grouping.length : 0;
    let closedReading: CardReading['closed'];
    if (closed.length) {
      const counts = new Map<string, number>();
      for (const s of closed) { const g = s.groups.find((x) => x.cards.includes(c.id)); counts.set(g?.name ?? 'not sure', (counts.get(g?.name ?? 'not sure') ?? 0) + 1); }
      const [top, n] = [...counts].sort((a, b) => b[1] - a[1])[0]!;
      closedReading = { top, share: n / closed.length, home: (counts.get(cur.group) ?? 0) / closed.length };
    }
    const misgrouped = !!closedReading && sections.includes(cur.group) && closedReading.top !== cur.group && closedReading.top !== 'not sure' && closedReading.share >= 0.5;
    const hidden = !!cur.hidden || !!cur.more?.includes(c.id);
    return { id: c.id, label: c.label, current: cur.group, hidden, fit, inView, unneeded, ...(closedReading ? { closed: closedReading } : {}),
      misgrouped, buried: hidden && inView >= 0.5, ambiguous: open.length > 0 && fit < 0.5 && (closedReading ? closedReading.share < 0.5 : true),
      at: at(c.id), currentAt: currentOrder.indexOf(c.id) / Math.max(1, currentOrder.length - 1) };
  });
  let same = 0, pairs = 0;
  const clusterOf = new Map(clusters.flatMap((cl, k) => cl.map((i) => [ids[i]!, k] as const)));
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    pairs++;
    if ((clusterOf.get(ids[i]!) === clusterOf.get(ids[j]!)) === (groupOfCurrent.get(ids[i]!) === groupOfCurrent.get(ids[j]!))) same++;
  }
  return { set: set.id, title: set.title, sorts: open.length, closedSorts: closed.length, agreement: agreement(grouping, 50, set.id), groups, ...(broad ? { broad } : {}), cards, matchesCurrent: pairs ? same / pairs : 1,
    missing: open.flatMap((s) => (s.missing ?? []).map((words) => ({ words, archetype: s.archetype, seed: s.seed }))) };
}

// A phrase joins a group when it shares two content words with one already in it, or one when either phrase has only
// one.
const MISS_STOP = new Set('a an the of to for in on or and by as at with my own this that it its your from into over per each how what where when vs like'.split(' '));
const missWords = (s: string) => new Set(s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2 && !MISS_STOP.has(w)).map((w) => w.replace(/(ing|ed|es|s)$/, '').slice(0, 6)));
export function groupMissing(missing: SetReading['missing']): { words: string[]; sorts: number; archetypes: string[] }[] {
  const groups: { items: SetReading['missing']; words: Set<string>[] }[] = [];
  for (const m of missing) {
    const w = missWords(m.words);
    const g = groups.find((x) => x.words.some((v) => { const shared = [...w].filter((y) => v.has(y)).length; return shared >= Math.min(2, w.size, v.size) && shared > 0; }));
    if (g) { g.items.push(m); g.words.push(w); } else groups.push({ items: [m], words: [w] });
  }
  return groups.map((g) => ({ words: [...new Set(g.items.map((m) => m.words))], sorts: new Set(g.items.map((m) => `${m.archetype}/${m.seed}`)).size, archetypes: [...new Set(g.items.map((m) => m.archetype))] }))
    .sort((a, b) => b.sorts - a.sorts);
}

export function acrossSets(file: CardsFile): { id: string; label: string; places: { set: string; at: number }[]; spread: number }[] {
  const by = new Map<string, { label: string; places: { set: string; at: number }[] }>();
  for (const s of file.sets) {
    const order = s.current.flatMap((g) => g.cards);
    for (const c of s.cards) {
      const e = by.get(c.id) ?? { label: c.label, places: [] };
      e.places.push({ set: s.id, at: order.indexOf(c.id) / Math.max(1, order.length - 1) });
      by.set(c.id, e);
    }
  }
  return [...by].filter(([, e]) => e.places.length > 1).map(([id, e]) => {
    const ats = e.places.map((p) => p.at);
    return { id, label: e.label, places: e.places, spread: Math.max(...ats) - Math.min(...ats) };
  }).sort((a, b) => b.spread - a.spread);
}

const pct = (x: number) => `${Math.round(x * 100)} %`;


export interface CardTemplate {
  sections: string[];
  first?: string[];
  last?: string[];
  key?: { group: string; max: number };
  places?: Record<string, string>;
  spread?: number;                 // a share of the panel; 1/3 if unset
}
export interface TemplateFinding { kind: 'unknown section' | 'sections out of order' | 'not first' | 'not last' | 'key block over its cap' | 'out of place' | 'spread'; set?: string; card?: string; detail: string }

export function lintTemplate(file: CardsFile, t: CardTemplate): TemplateFinding[] {
  const out: TemplateFinding[] = [];
  const label = (s: CardSet, id: string) => s.cards.find((c) => c.id === id)?.label ?? id;
  for (const s of file.sets) {
    const groups = s.current.map((g) => g.group);
    for (const g of groups) if (!t.sections.includes(g)) out.push({ kind: 'unknown section', set: s.id, detail: `${s.id}: "${g}" isn't one of the template's sections` });
    const known = groups.filter((g) => t.sections.includes(g)).map((g) => t.sections.indexOf(g));
    if (known.some((x, i) => i > 0 && x < known[i - 1]!)) out.push({ kind: 'sections out of order', set: s.id, detail: `${s.id}: ${groups.join(', ')}` });
    const order = s.current.flatMap((g) => g.cards);
    const firsts = (t.first ?? []).filter((c) => order.includes(c));
    if (firsts.some((c, i) => order[i] !== c)) out.push({ kind: 'not first', set: s.id, detail: `${s.id}: ${firsts.map((c) => label(s, c)).join(', ')} should open the panel; it opens with ${order.slice(0, firsts.length).map((c) => label(s, c)).join(', ')}` });
    const lasts = (t.last ?? []).filter((c) => order.includes(c));
    if (lasts.some((c, i) => order[order.length - lasts.length + i] !== c)) out.push({ kind: 'not last', set: s.id, detail: `${s.id}: ${lasts.map((c) => label(s, c)).join(', ')} should close the panel; it ends with ${order.slice(-lasts.length).map((c) => label(s, c)).join(', ')}` });
    const key = t.key && s.current.find((g) => g.group === t.key!.group);
    if (key && t.key) { const shown = key.cards.filter((c) => !key.more?.includes(c)); if (shown.length > t.key.max) out.push({ kind: 'key block over its cap', set: s.id, detail: `${s.id}: ${shown.length} in ${key.group}, the cap is ${t.key.max}` }); }
    for (const g of s.current) for (const c of g.cards) {
      const want = t.places?.[c];
      // a shared setting may also sit in the key block
      if (want && want !== g.group && g.group !== t.key?.group) out.push({ kind: 'out of place', set: s.id, card: c, detail: `${s.id}: ${label(s, c)} is in ${g.group}; the template puts it in ${want}` });
    }
  }
  for (const a of acrossSets(file)) if (a.spread >= (t.spread ?? 1 / 3) - 1e-9)
    out.push({ kind: 'spread', card: a.id, detail: `${a.label}: from ${pct(Math.min(...a.places.map((p) => p.at)))} to ${pct(Math.max(...a.places.map((p) => p.at)))} of the panel across ${a.places.length} sets` });
  return out;
}

export function cardsMarkdown(file: CardsFile, readings: SetReading[], across: ReturnType<typeof acrossSets>, sorts: Sort[], when: string): string {
  const capped = sorts.filter((s) => s.cap), caps = [...new Set(capped.map((s) => s.cap!))].sort((a, b) => a - b);
  const L = [`# ${file.app}: card sort`, '', `${when}. Synthetic sorts under stated limits: a language model sorting as each archetype, not people.` +
    (capped.length ? ` The groups come from the uncapped open sorts; the broad groups above them from the ${capped.length} capped at ${caps.join(', ')} groups (below the uncapped sorts' own count), the grain people group at; what's wanted in view and unneeded from the uncapped too, what's missing from every open sort.` : ''), ''];
  for (const r of readings) {
    const set = file.sets.find((s) => s.id === r.set)!;
    L.push(`## ${r.title}`, '', `${r.sorts} open sorts, ${r.closedSorts} closed. Agreement between open sorts ${pct(r.agreement.observed)}, against ${pct(r.agreement.chance)} by chance. ` +
      `The consensus agrees with the current grouping on ${pct(r.matchesCurrent)} of card pairs.`, '');
    if (r.sorts) {
      L.push('**The groups people would make, in the order they expect them**', '', '| # | Their names | Cards, in order | Agreement |', '|---|---|---|---|');
      r.groups.forEach((g, i) => L.push(`| ${i + 1} | ${g.names.join('; ') || '—'} | ${g.cards.map((c) => set.cards.find((x) => x.id === c)!.label).join(', ')} | ${g.cards.length > 1 ? pct(g.agreement) : '—'} |`));
      if (r.broad) {
        L.push('', '**The broad groups above them** (the capped sorts)', '', '| # | Their names | Cards, in order | Agreement |', '|---|---|---|---|');
        r.broad.forEach((g, i) => L.push(`| ${i + 1} | ${g.names.join('; ') || '—'} | ${g.cards.map((c) => set.cards.find((x) => x.id === c)!.label).join(', ')} | ${g.cards.length > 1 ? pct(g.agreement) : '—'} |`));
      }
      const names = (ids: string[]) => ids.map((c) => set.cards.find((x) => x.id === c)!.label).join(', ');
      L.push('', '**As it is now**', '', ...set.current.map((g) => {
        const shown = g.cards.filter((c) => !g.more?.includes(c));
        return `- ${g.group}${g.hidden ? ' (behind "more")' : ''}: ${names(shown)}${g.more?.length ? `; behind its "More": ${names(g.more)}` : ''}`;
      }), '');
    }
    const flag = (title: string, rows: CardReading[], why: (c: CardReading) => string) => { if (rows.length) L.push(`**${title}**`, '', ...rows.map((c) => `- ${c.label}: ${why(c)}`), ''); };
    flag('Buried: wanted in view, behind "more"', r.cards.filter((c) => c.buried).sort((a, b) => b.inView - a.inView), (c) => `${pct(c.inView)} of open sorts want it in view`);
    flag('Misgrouped: most closed sorts put it elsewhere', r.cards.filter((c) => c.misgrouped), (c) => `in ${c.current}; ${pct(c.closed!.share)} put it in ${c.closed!.top}, ${pct(c.closed!.home)} in ${c.current}`);
    flag('Ambiguous: no grouping holds it', r.cards.filter((c) => c.ambiguous), (c) => `fits its consensus group at ${pct(c.fit)}${c.closed ? `; the closed sorts' top is ${c.closed.top} at ${pct(c.closed.share)}` : ''}`);
    const moved = r.cards.filter((c) => Math.abs(c.at - c.currentAt) >= 0.3).sort((a, b) => Math.abs(b.at - b.currentAt) - Math.abs(a.at - a.currentAt));
    flag('Expected much earlier or later than it is', moved, (c) => `expected at ${pct(c.at)} of the way down, now at ${pct(c.currentAt)}`);
    // A third or more of open sorts: a sorter asked for pointless cards names some, so one in a few is noise.
    flag('Unneeded: open sorts that would never use it', r.cards.filter((c) => c.unneeded >= 1 / 3 - 1e-9).sort((a, b) => b.unneeded - a.unneeded),
      (c) => `${pct(c.unneeded)} of open sorts${c.inView ? `; ${pct(c.inView)} want it in view` : ''}`);
    if (r.missing.length) L.push('**Missing: what open sorts looked for and didn\'t find**, alike wishes together', '', ...groupMissing(r.missing).map((g) =>
      `- ${g.sorts} of ${r.sorts} sorts (${g.archetypes.join(', ')}): "${g.words[0]}"${g.words.length > 1 ? `; also ${g.words.slice(1, 4).map((w) => `"${w}"`).join(', ')}${g.words.length > 4 ? ` and ${g.words.length - 4} more` : ''}` : ''}`), '');
  }
  const spread = across.filter((a) => a.spread >= 0.3);
  if (spread.length) {
    L.push('## The same card in different places across sets', '', '| Card | Places (share of the way down) | Spread |', '|---|---|---|');
    for (const a of spread) L.push(`| ${a.label} | ${a.places.map((p) => `${p.set} ${pct(p.at)}`).join(', ')} | ${pct(a.spread)} |`);
    L.push('');
  }
  const thoughts = sorts.filter((s) => s.kind === 'open').slice(0, 12);
  if (thoughts.length) L.push('## How they went about it', '', ...thoughts.map((s) => `- ${s.set}, ${s.archetype}, seed ${s.seed}: "${s.thought}"`), '');
  return L.join('\n');
}
