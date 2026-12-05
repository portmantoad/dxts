// What a persona knows about the page it is on: legible words and detections, marks that keep their numbers while the
// page lasts, the fixations made here.
// Keyed by selector so it survives re-extraction after an action. A new page starts a new view.
import type { AbilityProfile, Archetype, Region as Region9 } from '@dxts/core/types.ts';
import { glance, saliences, type Fixation, type GlanceInput, type Point, type Rect } from './attention/glance.ts';
import type { Viewing } from './attention/visual-field.ts';
import type { Chances } from '@dxts/core/chance.ts';
import type { PageExtract, PerceivedElement } from './perceive/extract.ts';
import type { Motion } from './perceive/motion.ts';
import { region9, sheetObservation, type Observation } from './perceive/observe.ts';
import { contentWords } from '@dxts/core/text-lint.ts';
import type { GoalScent } from './scent/scent.ts';
import { legibleUnits, perceiveGlance, type ElementMemory, type PageMemory, type Perceived } from './perceive/perceive.ts';

export const USEFUL_FIELD_DEG = 5;
export const LOOK_WORDS = 3;

export function aimPoints(el: PerceivedElement, read: Set<number>): Point[] {
  const centre = (b: Rect): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  const unread = el.words.filter((_, i) => !read.has(i)).slice(0, LOOK_WORDS);
  if (unread.length) return unread.map((w) => centre(w.box));
  if (!el.words.length) return [centre(el.box)];
  const x0 = Math.min(...el.words.map((w) => w.box.x)), y0 = Math.min(...el.words.map((w) => w.box.y));
  return [centre({ x: x0, y: y0, width: Math.max(...el.words.map((w) => w.box.x + w.box.width)) - x0,
    height: Math.max(...el.words.map((w) => w.box.y + w.box.height)) - y0 })];
}

// "The left" is the whole left side, not its middle ninth: a side menu sits in the top left.
export function inBand(cell: Region9, named: Region9): boolean {
  switch (named) {
    case 'left': return cell.endsWith('left');
    case 'right': return cell.endsWith('right');
    case 'top': return cell.startsWith('top');
    case 'bottom': return cell.startsWith('bottom');
    default: return cell === named;
  }
}

export function bandOrder(region: Region9, centre: Point, a: PerceivedElement, b: PerceivedElement, sal: Map<number, number>): number {
  if (['left', 'right', 'top', 'bottom'].includes(region)) {
    const d = (e: PerceivedElement) => Math.hypot(e.box.x + e.box.width / 2 - centre.x, e.box.y + e.box.height / 2 - centre.y);
    return d(a) - d(b);
  }
  return sal.get(b.id)! - sal.get(a.id)!;
}

const REGIONS: [RegExp, Region9][] = [
  [/top[\s-]*left|upper[\s-]*left/, 'top-left'], [/top[\s-]*right|upper[\s-]*right/, 'top-right'],
  [/bottom[\s-]*left|lower[\s-]*left/, 'bottom-left'], [/bottom[\s-]*right|lower[\s-]*right/, 'bottom-right'],
  [/\b(top|upper|header)\b/, 'top'], [/\b(bottom|lower|footer)\b/, 'bottom'], [/\bleft\b/, 'left'], [/\bright\b/, 'right'],
  [/\b(middle|cent(er|re))\b/, 'center'],
];

export function regionsFrom(text: string): Region9[] {
  const any = new RegExp(REGIONS.map(([re]) => `(${re.source})`).join('|'), 'g');
  const out: Region9[] = [];
  for (const m of text.toLowerCase().matchAll(any)) {
    const region = REGIONS.find(([re]) => new RegExp(`^(?:${re.source})$`).test(m[0]))?.[1];
    if (region && !out.includes(region)) out.push(region);
  }
  return out.slice(0, 3);
}

export function regionsPhrase(regions: Region9[]): string {
  const named = regions.map((r) => `the ${r.replace('-', ' ').replace('center', 'middle')}`);
  return named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named[0] ?? '';
}

export interface GlanceResult {
  fixations: Fixation[];
  perceived: Perceived[];
  newComprehensionFailures: { selector: string; term: string }[];
  fruitless: boolean;
}

export class PageView {
  extract!: PageExtract;
  viewport!: Rect;
  readonly memory = new Map<string, ElementMemory>();
  private readonly texts = new Map<string, string>();
  readonly marks = new Map<string, number>();
  private nextMark = 1;
  readonly fixations: Fixation[] = [];
  secondsOnPage = 0;
  glances = 0;
  last: { perceived: Perceived[]; fixations: Fixation[]; firstLegibleAt: Map<number, number> } = { perceived: [], fixations: [], firstLegibleAt: new Map() };
  // An abrupt onset captures attention (Yantis & Jonides 1984).
  onsets: PerceivedElement[] = [];

  constructor(readonly ability: AbilityProfile, readonly archetype: Archetype, readonly jargon: string[], readonly viewing: Viewing,
    private readonly chances: Chances, private readonly random: () => number, extract: PageExtract, readonly scent?: GoalScent) {
    this.update(extract);
  }

  update(extract: PageExtract): void {
    const before = this.extract ? new Set(this.extract.elements.map((e) => e.selector)) : undefined;
    this.extract = extract;
    this.viewport = { x: extract.scroll.x, y: extract.scroll.y, width: extract.viewport.width, height: extract.viewport.height };
    const v = this.viewport;
    this.onsets = before ? extract.elements.filter((e) => !before.has(e.selector) && (e.words.length > 0 || e.kind === 'control')
      && e.box.x < v.x + v.width && e.box.x + e.box.width > v.x && e.box.y < v.y + v.height && e.box.y + e.box.height > v.y) : [];
  }

  // A notice that came with a dialog closing is an onset; the page that was under the dialog is not.
  onsetsSince(previous: PageExtract[]): void {
    const seen = new Set(previous.flatMap((x) => x.elements.map((e) => e.selector)));
    const v = this.viewport;
    this.onsets = this.extract.elements.filter((e) => !seen.has(e.selector) && (e.words.length > 0 || e.kind === 'control')
      && e.box.x < v.x + v.width && e.box.x + e.box.width > v.x && e.box.y < v.y + v.height && e.box.y + e.box.height > v.y);
  }

  onsetPoints(near: Point, n = 2): Point[] {
    const d = (e: PerceivedElement) => Math.hypot(e.box.x + e.box.width / 2 - near.x, e.box.y + e.box.height / 2 - near.y);
    return [...this.onsets].sort((a, b) => d(a) - d(b)).slice(0, n).map((e) => this.aimAt(e)[0]!).filter(Boolean);
  }

  bySelector(selector: string): PerceivedElement | undefined { return this.extract.elements.find((e) => e.selector === selector); }

  // Element ids change with every extraction, so build perceiveGlance's memory map from selectors.
  private idMemory(): PageMemory {
    const m: PageMemory = new Map();
    for (const el of this.extract.elements) {
      let mem = this.memory.get(el.selector);
      if (mem && this.texts.get(el.selector) !== el.text) { mem.legibleWords = new Set(); mem.comprehension = new Map(); }
      this.texts.set(el.selector, el.text);
      if (!mem) { mem = { legibleWords: new Set(), detected: false, comprehension: new Map() }; this.memory.set(el.selector, mem); }
      m.set(el.id, mem);
    }
    return m;
  }

  private known(): number {
    let n = 0;
    for (const m of this.memory.values()) n += m.legibleWords.size + (m.detected ? 1 : 0);
    return n;
  }

  private failedTerms(): Set<string> {
    const s = new Set<string>();
    for (const [sel, m] of this.memory) for (const [term, r] of m.comprehension) if (!r.success) s.add(`${sel}|${term}`);
    return s;
  }

  private soughtWords(seeking: string[], meant?: Set<number>): Map<number, number[]> | undefined {
    const want = new Set(seeking.flatMap((w) => [...contentWords(w)]));
    if (!want.size && !meant?.size) return undefined;
    const out = new Map<number, number[]>();
    for (const el of this.extract.elements) {
      const hits = meant?.has(el.id) ? el.words.map((_, i) => i) : el.words.flatMap((w, i) => ([...contentWords(w.text)].some((s) => want.has(s)) ? [i] : []));
      if (hits.length) out.set(el.id, hits);
    }
    return out.size ? out : undefined;
  }

  // A deliberate look's fixations always happen; the glance after them stops once a candidate reads in full.
  private satisfice(read: number[], looked: Point[]): { candidates: PerceivedElement[]; reads: (el: PerceivedElement, f: Point[]) => boolean } | undefined {
    const at = this.ability.attention.satisficeAt;
    if (at === undefined || !this.scent) return undefined;
    const v = this.viewport, done = new Set(read);
    const inView = this.extract.elements.filter((e) => e.box.x < v.x + v.width && e.box.x + e.box.width > v.x && e.box.y < v.y + v.height && e.box.y + e.box.height > v.y);
    const candidates = inView.filter((e) => e.kind === 'control' && e.words.length && !done.has(e.id) && (this.scent!.of(e.text) ?? 0) >= at)
      .sort((a, b) => this.scent!.of(b.text)! - this.scent!.of(a.text)!);
    if (!candidates.length) return undefined;
    return { candidates, reads: (el, f) => legibleUnits(el, inView, [...looked, ...f], this.viewing, this.ability.senses.acuity).length >= el.words.length };
  }

  private scentPull(): GlanceInput['scent'] {
    if (!this.scent) return undefined;
    const v = this.viewport;
    const inView = this.extract.elements.filter((e) => e.box.x < v.x + v.width && e.box.x + e.box.width > v.x && e.box.y < v.y + v.height && e.box.y + e.box.height > v.y);
    const of = new Map(this.extract.elements.flatMap((e) => (e.words.length ? [[e.id, this.scent!.of(e.text) ?? 0] as const] : [])));
    return { of, legible: (el, p) => legibleUnits(el, inView, [p], this.viewing, this.ability.senses.acuity).length > 0 };
  }

  glance(opts: { newPage: boolean; count: number; flustered: boolean; lookAt?: Point[]; seeking?: string[]; meant?: Set<number> }): GlanceResult {
    const before = this.known(), failedBefore = this.failedTerms();
    const memory = this.idMemory();
    const read = [...memory].flatMap(([id, mem]) => (mem.legibleWords.size >= Math.max(1, this.extract.elements[id]!.words.length) ? [id] : []));
    const lookFirst = [...this.archetype.knowledge.habits, ...(this.ability.habits ?? [])].find((h) => h.lookFirst)?.lookFirst;
    const fixations: Fixation[] = [];
    for (const p of opts.lookAt ?? []) fixations.push({ ...p, reason: 'look' });
    const satisfice = this.satisfice(read, fixations);
    const stopped = satisfice?.candidates.find((c) => satisfice.reads(c, []));
    if (stopped && fixations.length) fixations.at(-1)!.satisficed = stopped.id;
    const scent = this.scentPull();
    if (!stopped) fixations.push(...glance({ elements: this.extract.elements, viewport: this.viewport, viewing: this.viewing, count: opts.count,
      newPage: opts.newPage && !opts.lookAt?.length, previous: [...this.fixations, ...fixations], read,
      ...(opts.newPage && lookFirst ? { lookFirst } : {}), random: this.random, ...(satisfice ? { satisfice } : {}), ...(scent ? { scent } : {}) }));
    const legibleBefore = new Set([...memory].flatMap(([id, mem]) => (mem.legibleWords.size ? [id] : [])));
    const sought = opts.seeking?.length ? this.soughtWords(opts.seeking, opts.meant) : undefined;
    const perceived = perceiveGlance({ elements: this.extract.elements, fixations, viewport: this.viewport, viewing: this.viewing,
      ability: this.ability, archetype: this.archetype, jargon: this.jargon, chances: this.chances, memory, flustered: opts.flustered,
      ...(opts.lookAt?.length ? { secondChanceNear: { point: opts.lookAt[0]!, radiusDeg: USEFUL_FIELD_DEG } } : {}),
      ...(sought ? { seeking: sought } : {}) });
    const inView = this.extract.elements.filter((e) => perceived[e.id]!.zone !== 'offscreen');
    const firstLegibleAt = new Map<number, number>();
    fixations.forEach((f, i) => {
      for (const el of inView) {
        if (!firstLegibleAt.has(el.id) && !legibleBefore.has(el.id) && legibleUnits(el, inView, [f], this.viewing, this.ability.senses.acuity).length) firstLegibleAt.set(el.id, i);
      }
    });
    this.fixations.push(...fixations);
    this.glances++;
    this.last = { perceived, fixations, firstLegibleAt };
    const failedNow = [...this.failedTerms()].filter((t) => !failedBefore.has(t)).map((t) => { const i = t.indexOf('|'); return { selector: t.slice(0, i), term: t.slice(i + 1) }; });
    return { fixations, perceived, newComprehensionFailures: failedNow, fruitless: this.known() === before };
  }

  describeTerm(selector: string, term: string): string {
    if (!term.startsWith('icon:')) return `"${term}"`;
    const el = this.bySelector(selector);
    if (!el) return 'an icon';
    const cy = el.box.y + el.box.height / 2;
    const row = this.extract.elements.filter((e) => e !== el && e.words.length && Math.abs(e.box.y + e.box.height / 2 - cy) < Math.max(el.box.height, 24));
    const gap = (e: PerceivedElement) => Math.max(e.box.x - (el.box.x + el.box.width), el.box.x - (e.box.x + e.box.width), 0);
    const near = row.sort((a, b) => gap(a) - gap(b))[0];
    return near ? `an icon next to "${near.words.slice(0, 3).map((w) => w.text).join(' ')}"` : `an icon, ${region9({ x: el.box.x + el.box.width / 2, y: cy }, this.viewport).replace('-', ' ')}`;
  }

  learn(selector: string, wordIndices: number[]): void {
    this.idMemory();
    const mem = this.memory.get(selector);
    if (mem) for (const i of wordIndices) mem.legibleWords.add(i);
  }

  private movedBefore = new Set<string>();

  observation(feeling: string): Observation {
    const ids = new Map<number, number>();
    for (const el of this.extract.elements) { const m = this.marks.get(el.selector); if (m !== undefined) ids.set(el.id, m); }
    const marks = { next: this.nextMark, byElement: ids };
    const motion = this.extract.motion ?? [];
    const key = (m: Motion) => m.element ?? `${m.kind}@${region9({ x: m.box.x + m.box.width / 2, y: m.box.y + m.box.height / 2 }, this.viewport)}`;
    const o = sheetObservation({ title: this.extract.title, elements: this.extract.elements, perceived: this.last.perceived,
      fixations: this.last.fixations, firstLegibleAt: this.last.firstLegibleAt, viewport: this.viewport, marks,
      secondsOnPage: this.secondsOnPage, feeling,
      // a phone's browser shows no scrollbar until the page moves: only the cut-off edge says there is more
      ...(this.extract.scrolls ? { scrolls: { ...this.extract.scrolls, sized: this.ability.senses.device?.kind !== 'phone' } } : {}),
      motion: motion.map((m) => ({ ...m, still: this.movedBefore.has(key(m)) })) });
    this.movedBefore = new Set(motion.map(key));
    for (const [id, m] of marks.byElement) this.marks.set(this.extract.elements[id]!.selector, m);
    this.nextMark = marks.next;
    return o;
  }

  selectorOfMark(mark: number): string | undefined {
    for (const [sel, m] of this.marks) if (m === mark) return sel;
    return undefined;
  }

  visibleMarks(): Map<number, PerceivedElement> {
    const out = new Map<number, PerceivedElement>();
    for (const p of this.last.perceived) {
      if (p.zone === 'offscreen' || p.zone === 'missed') continue;
      const el = this.extract.elements[p.id]!;
      const m = this.marks.get(el.selector);
      if (m !== undefined) out.set(m, el);
    }
    return out;
  }

  aimAt(el: PerceivedElement): Point[] {
    return aimPoints(el, this.memory.get(el.selector)?.legibleWords ?? new Set<number>());
  }

  regionPoint(region: Region9): Point {
    const v = this.viewport;
    const col = region.endsWith('left') || region === 'left' ? 0 : region.endsWith('right') || region === 'right' ? 2 : 1;
    const row = region.startsWith('top') ? 0 : region.startsWith('bottom') ? 2 : 1;
    const centre = { x: v.x + (col + 0.5) * v.width / 3, y: v.y + (row + 0.5) * v.height / 3 };
    const sal = saliences(this.extract.elements);
    const inRegion = this.extract.elements.filter((e) => {
      const c = { x: e.box.x + e.box.width / 2, y: e.box.y + e.box.height / 2 };
      return c.y >= v.y && c.y < v.y + v.height && inBand(region9(c, v), region);
    });
    const unread = (e: PerceivedElement) => ((this.memory.get(e.selector)?.legibleWords.size ?? 0) < Math.max(1, e.words.length) ? 1 : 0);
    const pick = inRegion.sort((a, b) => unread(b) - unread(a) || bandOrder(region, centre, a, b, sal))[0];
    return pick ? this.aimAt(pick)[0]! : centre;
  }
}
