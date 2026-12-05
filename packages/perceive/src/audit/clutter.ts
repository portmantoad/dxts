// Clutter cost and priority order, from the Audit's scanpaths (no model).
// Clutter: an element on no known goal's path whose removal helps a key element, or that takes more of the first 3 s of
// fixations than the key element it competes with. "Justify or remove", never "unused". Headings are never clutter.
import type { AbilityProfile, Archetype } from '@dxts/core/types.ts';
import { ATTENTION, baseMap, glance, type Fixation, type Rect } from '../attention/glance.ts';
import { LEGIBILITY } from '../attention/legibility.ts';
import { viewingOf, type Viewing } from '../attention/visual-field.ts';
import { Chances, seedFrom, mulberry32 } from '@dxts/core/chance.ts';
import type { PageExtract, PerceivedElement } from '../perceive/extract.ts';
import { legibleUnits, perceiveGlance, type PageMemory } from '../perceive/perceive.ts';
import { audit, FIXATION_SEC, HORIZON_SEC, type KeyAudit } from './audit.ts';

export const NOT_EARNING_FLOOR = 0.02;
export const MIN_GAIN = 0.05;

const contains = (outer: Rect, inner: Rect) => inner.x >= outer.x - 1 && inner.y >= outer.y - 1
  && inner.x + inner.width <= outer.x + outer.width + 1 && inner.y + inner.height <= outer.y + outer.height + 1;

export function onNoPath(page: PageExtract, keySelectors: string[]): PerceivedElement[] {
  const keys = page.elements.filter((e) => keySelectors.includes(e.selector));
  return page.elements.filter((e) => !keySelectors.includes(e.selector)
    && !keys.some((k) => contains(e.box, k.box) || contains(k.box, e.box))
    && e.kind !== 'heading' && (e.kind === 'control' || e.words.length > 0) && e.box.width > 0 && e.box.height > 0);
}

export function scanTally(o: { page: PageExtract; ability: AbilityProfile; archetype: Archetype; jargon: string[]; seed: string; draws?: number; seconds?: number }):
  { landed: Map<number, number>; total: number; firstRead: Map<number, number> } {
  const { page, ability, archetype, jargon } = o;
  const draws = o.draws ?? 300, horizon = Math.round((o.seconds ?? HORIZON_SEC) / FIXATION_SEC);
  const viewing = viewingOf(ability);
  const viewport: Rect = { x: page.scroll.x, y: page.scroll.y, width: page.viewport.width, height: page.viewport.height };
  const perGlance = ability.attention.fixationsPerGlance;
  const inView = page.elements.filter((e) => e.box.x < viewport.x + viewport.width && e.box.x + e.box.width > viewport.x
    && e.box.y < viewport.y + viewport.height && e.box.y + e.box.height > viewport.y);
  const isRead = (el: PerceivedElement, fx: { x: number; y: number }[]) => legibleUnits(el, inView, fx, viewing, ability.senses.acuity, LEGIBILITY).length >= Math.max(1, el.words.length);
  const fullyRead = (m: PageMemory) => [...m].flatMap(([id, x]) => (x.legibleWords.size >= Math.max(1, page.elements[id]!.words.length) ? [id] : []));
  const landed = new Map<number, number>();
  let total = 0;
  const firstGrid = baseMap(page.elements, viewport, true, undefined);
  const path = (random: () => number, chances: Chances, noise: boolean, onFixation: (f: Fixation, n: number, memory: PageMemory) => void) => {
    const memory: PageMemory = new Map(), fixations: Fixation[] = [];
    let g = 0;
    do {
      const count = perGlance === 0 ? 0 : Math.min(perGlance, horizon - fixations.length);
      const fx = glance({ elements: page.elements, viewport, viewing, count, newPage: g === 0, previous: fixations, read: fullyRead(memory), isRead, random,
        ...(noise ? {} : { weights: { ...ATTENTION, noise: 0 } }) }, g === 0 && noise ? firstGrid : undefined);
      for (const f of fx) {
        fixations.push(f);
        perceiveGlance({ elements: page.elements, fixations: [f], viewport, viewing, ability, archetype, jargon, chances, memory });
        onFixation(f, fixations.length, memory);
      }
      g++;
    } while (perGlance > 0 && fixations.length < horizon);
  };
  for (let d = 0; d < draws; d++) {
    path(mulberry32(seedFrom(o.seed, 'clutter', d)), new Chances(seedFrom(o.seed, 'clutter-chances', d)), true, (f) => {
      total++;
      if (f.elementId !== undefined) landed.set(f.elementId, (landed.get(f.elementId) ?? 0) + 1);
    });
  }
  const firstRead = new Map<number, number>();
  path(() => 0, new Chances(0), false, (_, n, memory) => {
    for (const [id, m] of memory) if (!firstRead.has(id) && m.legibleWords.size >= Math.max(1, page.elements[id]!.words.length)) firstRead.set(id, n);
  });
  return { landed, total, firstRead };
}

export interface NotEarning { selector: string; text: string; kind: string; share: number }

export function attentionClutter(o: Parameters<typeof scanTally>[0] & { keySelectors: string[]; keys?: string[] }):
  { pageShare: number; keyShare: number | null; notEarning: NotEarning[] } {
  const { landed, total } = scanTally(o);
  const candidates = onNoPath(o.page, o.keySelectors);
  const share = (e: PerceivedElement) => (total ? (landed.get(e.id) ?? 0) / total : 0);
  const pageShare = candidates.reduce((s, e) => s + share(e), 0);
  const keyEls = o.page.elements.filter((e) => (o.keys ?? o.keySelectors).includes(e.selector));
  const keyShare = keyEls.length ? Math.min(...keyEls.map(share)) : null;
  const bar = keyShare === null ? Infinity : Math.max(NOT_EARNING_FLOOR, keyShare);
  const notEarning = candidates.map((e) => ({ selector: e.selector, text: e.text.slice(0, 60), kind: e.kind, share: Number(share(e).toFixed(3)) }))
    .filter((x) => x.share > bar).sort((a, b) => b.share - a.share);
  return { pageShare: Number(pageShare.toFixed(3)), keyShare: keyShare === null ? null : Number(keyShare.toFixed(3)), notEarning };
}

export function hiddenInPlace(page: PageExtract, selector: string): PageExtract {
  return { ...page, elements: page.elements.map((e) => (e.selector !== selector ? e : {
    ...e, box: { ...e.box, x: -100_000, y: -100_000 }, words: e.words.map((w) => ({ ...w, box: { ...w.box, x: -100_000, y: -100_000 } })),
  })) };
}

export interface InTheWay {
  selector: string; text: string; share: number;
  keys: { selector: string; removed: Gain; hidden: Gain }[];
  best: number;
}
interface Gain { noticedWithin3s: number; readWithin3s: number; aboveFold: boolean; tabStopsBefore?: number }

// `removed` re-extracts the page with one element display: none (needs a browser); hiding in place is computed here, so
// a gain splits into attention and position.
export async function inTheWay(o: Parameters<typeof scanTally>[0] & { keySelectors: string[]; path?: string[]; top?: number;
  removed: (selector: string) => Promise<{ page: PageExtract; tabStops?: Record<string, number> }>; baselineTabStops?: Record<string, number> }): Promise<InTheWay[]> {
  const { landed, total } = scanTally(o);
  const base = audit({ page: o.page, ability: o.ability, archetype: o.archetype, jargon: o.jargon, keySelectors: o.keySelectors, seed: `${o.seed}/base`, draws: o.draws ?? 300 }).keys;
  const ranked = onNoPath(o.page, o.path ?? o.keySelectors).sort((a, b) => (landed.get(b.id) ?? 0) - (landed.get(a.id) ?? 0)).slice(0, o.top ?? 10);
  const gain = (k: KeyAudit, b: KeyAudit | undefined, stops?: number): Gain => ({ noticedWithin3s: k.noticedWithin3s - (b?.noticedWithin3s ?? 0),
    readWithin3s: k.readWithin3s - (b?.readWithin3s ?? 0), aboveFold: k.inFirstViewport, ...(stops !== undefined ? { tabStopsBefore: stops } : {}) });
  const out: InTheWay[] = [];
  for (const c of ranked) {
    const hidden = audit({ page: hiddenInPlace(o.page, c.selector), ability: o.ability, archetype: o.archetype, jargon: o.jargon, keySelectors: o.keySelectors, seed: `${o.seed}/base`, draws: o.draws ?? 300 }).keys;
    const r = await o.removed(c.selector);
    const removed = audit({ page: r.page, ability: o.ability, archetype: o.archetype, jargon: o.jargon, keySelectors: o.keySelectors, seed: `${o.seed}/base`, draws: o.draws ?? 300 }).keys;
    const keys = o.keySelectors.map((s, i) => ({ selector: s, removed: gain(removed[i]!, base[i], r.tabStops?.[s]), hidden: gain(hidden[i]!, base[i]) }));
    out.push({ selector: c.selector, text: c.text.slice(0, 60), share: Number(((landed.get(c.id) ?? 0) / Math.max(1, total)).toFixed(3)), keys,
      best: Math.max(0, ...keys.map((k) => k.removed.noticedWithin3s)) });
  }
  // A gain under 5 % of the draws is Monte Carlo noise, not a cost.
  return out.filter((x) => x.best >= MIN_GAIN * (o.draws ?? 300)).sort((a, b) => b.best - a.best);
}

// Importance per selector: necessity × frequency over the goals that use it; controls no goal uses weigh 0 ("no known
// need", not "unimportant").
export interface OrderFinding {
  group: string;
  members: { selector: string; text: string; importance: number; readAt: number | null; position: number }[];
  agreement: number | null;        // Kendall's tau; 1: most needed read first
  misplaced: { needed: string; readAt: number | null; before: string[] }[];
}

// Grouped by landmarks: selectors can't say, since an element with an id gets "#export", not its path.
const groupOf = (e: PerceivedElement) => e.landmarks.join(' > ') || 'page';

export function priorityOrder(o: Parameters<typeof scanTally>[0] & { importance: Map<string, number>; seconds?: number }): OrderFinding[] {
  const { firstRead } = scanTally({ ...o, draws: 1, seconds: o.seconds ?? 7 });
  const groups = new Map<string, PerceivedElement[]>();
  for (const e of o.page.elements.filter((x) => x.kind === 'control')) {
    const g = groupOf(e);
    groups.set(g, [...(groups.get(g) ?? []), e]);
  }
  const out: OrderFinding[] = [];
  for (const [group, els] of groups) {
    if (els.length < 3 || !els.some((e) => (o.importance.get(e.selector) ?? 0) > 0)) continue;
    const members = els.map((e, i) => ({ selector: e.selector, text: e.text.slice(0, 40), importance: o.importance.get(e.selector) ?? 0,
      readAt: firstRead.get(e.id) ?? null, position: i + 1 }));
    const order = (m: typeof members[number]) => m.readAt ?? 1e6 + m.position;     // never read within the window: after all that were
    let concordant = 0, discordant = 0;
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) {
      const a = members[i]!, b = members[j]!;
      const di = Math.sign(b.importance - a.importance), dr = Math.sign(order(a) - order(b));
      if (di === 0 || dr === 0) continue;
      if (di === dr) concordant++; else discordant++;
    }
    const pairs = concordant + discordant;
    const misplaced = members.filter((m) => m.importance > 0).map((m) => ({ needed: m.text || m.selector, readAt: m.readAt,
      before: members.filter((x) => x.importance < m.importance && order(x) < order(m)).map((x) => x.text || x.selector) })).filter((x) => x.before.length);
    out.push({ group, members, agreement: pairs ? Number(((concordant - discordant) / pairs).toFixed(2)) : null, misplaced });
  }
  return out;
}
