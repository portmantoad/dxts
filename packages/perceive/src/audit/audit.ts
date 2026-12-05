// The deterministic Audit; also "what reads first": the default scanpath and what was legible at each fixation.
// No model, no API key. Per key element: chance of noticing, how close a fixation must come to read it, contrast,
// pointing time and comprehension, by Monte Carlo over scanpath noise and chances.
import type { AbilityProfile, Archetype } from '@dxts/core/types.ts';
import type { ScentLint } from '../scent/lint.ts';
import { ATTENTION, baseMap, glance, type Fixation, type Rect } from '../attention/glance.ts';
import { LEGIBILITY, legibleRadiusDeg, type LegibilityConstants } from '../attention/legibility.ts';
import { radiusPx, sizeDeg, viewingOf, type Viewing } from '../attention/visual-field.ts';
import { contrastRatio, parseColor } from '@dxts/core/contrast.ts';
import { KLM, pointingSec } from '@dxts/core/clock.ts';
import { chanceOf, Chances, mulberry32, POINTS_PER_STAT, seedFrom } from '@dxts/core/chance.ts';
import type { PageExtract, PerceivedElement } from '../perceive/extract.ts';
import { conventionOf, knowsConvention } from '../perceive/icons.ts';
import { legibleUnits, perceiveGlance, UNDERSTAND, type DetectionTable, type PageMemory } from '../perceive/perceive.ts';

export const FIXATION_SEC = KLM.fixation;
export const HORIZON_SEC = 3;

export interface AuditInput {
  page: PageExtract;
  ability: AbilityProfile;
  archetype: Archetype;
  jargon: string[];
  keySelectors: string[];
  seed: string;
  draws?: number;                  // default 1000
  legibility?: LegibilityConstants;
  detection?: DetectionTable;
}

export interface ComprehensionCheck { term: string; stat: 'domainKnowledge' | 'techFluency'; chance: number }

export interface KeyAudit {
  selector: string;
  found: boolean;
  text: string;
  inFirstViewport: boolean;
  draws: number;
  noticedFirstGlance: number;
  readFirstGlance: number;
  noticedWithin3s: number;
  readWithin3s: number;
  readRadiusDeg: number;           // negative: never
  readRadiusPx: number;
  defaultPathReads: number | null; // 1-based
  contrast: number;
  fontSizePx: number;
  pointingSec: number;             // Fitts, from the viewport centre
  targetPx: number;
  comprehension: ComprehensionCheck[];
  keyboard: 'not checked until milestone 7';
}

export interface ReadsFirst {
  fixations: (Pick<Fixation, 'x' | 'y' | 'reason'> & { newlyLegible: string[] })[];
}

export interface AuditResult {
  url: string;
  ability: string;
  viewport: Rect;
  keys: KeyAudit[];
  readsFirst: ReadsFirst;
  scent?: ScentLint;
}

const lookFirstOf = (a: AbilityProfile, arch: Archetype) =>
  [...arch.knowledge.habits, ...(a.habits ?? [])].find((h) => h.lookFirst)?.lookFirst;

// 5 points a step of what the person knows.
const understandChance = (points: number, stat: number) => chanceOf([{ name: 'term', points }, { name: 'knowledge', points: stat * POINTS_PER_STAT }]);

export function fittsSec(from: { x: number; y: number }, box: Rect, input: AbilityProfile['senses']['input']): number {
  return pointingSec(from, box, input);
}

function comprehensionOf(el: PerceivedElement, ability: AbilityProfile, archetype: Archetype, jargon: string[]): ComprehensionCheck[] {
  const norm = (w: string) => w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  const familiar = new Set(archetype.knowledge.familiar.map(norm)), unfamiliar = new Set(archetype.knowledge.unfamiliar.map(norm));
  const jar = new Set(jargon.map(norm));
  const out: ComprehensionCheck[] = [];
  const c = el.icon ? conventionOf(el) : undefined;
  if (el.icon && !(c && knowsConvention(c, archetype.knowledge.software))) {
    out.push({ term: '(icon with no visible text)', stat: 'techFluency', chance: understandChance(UNDERSTAND.icon, ability.stats.techFluency) });
  }
  for (const w of el.words) {
    const t = norm(w.text);
    if (unfamiliar.has(t)) out.push({ term: w.text, stat: 'domainKnowledge', chance: understandChance(UNDERSTAND.unfamiliar, archetype.domainKnowledge) });
    else if (jar.has(t) && !familiar.has(t)) out.push({ term: w.text, stat: 'domainKnowledge', chance: understandChance(UNDERSTAND.jargon, archetype.domainKnowledge) });
  }
  return out;
}

export function audit(input: AuditInput): AuditResult {
  const { page, ability, archetype, jargon } = input;
  const draws = input.draws ?? 1000;
  const c = input.legibility ?? LEGIBILITY;
  const viewing = viewingOf(ability);
  const viewport: Rect = { x: page.scroll.x, y: page.scroll.y, width: page.viewport.width, height: page.viewport.height };
  const lookFirst = lookFirstOf(ability, archetype);
  const perGlance = ability.attention.fixationsPerGlance;
  const horizon = Math.round(HORIZON_SEC / FIXATION_SEC);
  const keys = input.keySelectors.map((s) => page.elements.find((e) => e.selector === s));
  const firstGrid = baseMap(page.elements, viewport, true, undefined);
  const inView = page.elements.filter((e) => e.box.x < viewport.x + viewport.width && e.box.x + e.box.width > viewport.x
    && e.box.y < viewport.y + viewport.height && e.box.y + e.box.height > viewport.y);
  const isRead = (el: PerceivedElement, fx: { x: number; y: number }[]) =>
    legibleUnits(el, inView, fx, viewing, ability.senses.acuity, c).length >= Math.max(1, el.words.length);
  const fullyRead = (memory: PageMemory) => [...memory].flatMap(([id, m]) =>
    m.legibleWords.size >= Math.max(1, page.elements[id]!.words.length) ? [id] : []);

  const counts = keys.map(() => ({ nf: 0, rf: 0, n3: 0, r3: 0 }));
  for (let d = 0; d < draws; d++) {
    const random = mulberry32(seedFrom(input.seed, 'scanpath', d));
    const chances = new Chances(seedFrom(input.seed, 'dice', d));
    const memory: PageMemory = new Map();
    const fixations: Fixation[] = [];
    const seenAfterFirst = keys.map(() => ({ noticed: false, read: false }));
    let glances = 0;
    do {
      const count = perGlance === 0 ? 0 : Math.min(perGlance, horizon - fixations.length);
      const fx = glance({
        elements: page.elements, viewport, viewing, count, newPage: glances === 0, previous: fixations,
        read: fullyRead(memory), isRead,
        ...(lookFirst ? { lookFirst } : {}), random,
      }, glances === 0 ? firstGrid : undefined);
      fixations.push(...fx);
      const seen = perceiveGlance({ elements: page.elements, fixations: fx, viewport, viewing, ability, archetype, jargon, chances, memory, legibility: c, ...(input.detection ? { detection: input.detection } : {}) });
      keys.forEach((k, i) => {
        if (!k) return;
        const z = seen.find((p) => p.id === k.id)!.zone;
        const noticed = z === 'legible' || z === 'partial' || z === 'detected';
        if (glances === 0) { if (noticed) counts[i]!.nf++; if (z === 'legible') counts[i]!.rf++; }
        if (noticed) seenAfterFirst[i]!.noticed = true;
        if (z === 'legible') seenAfterFirst[i]!.read = true;
      });
      glances++;
    } while (perGlance > 0 && fixations.length < horizon);
    seenAfterFirst.forEach((s, i) => { if (s.noticed) counts[i]!.n3++; if (s.read) counts[i]!.r3++; });
  }

  // No noise, no chances, three seconds of fixations.
  const quiet = { ...ATTENTION, noise: 0 };
  const zero = () => 0;
  const path: Fixation[] = [];
  const pathMemory: PageMemory = new Map();
  const readsFirst: ReadsFirst = { fixations: [] };
  const firstReadAt = new Map<number, number>();
  const pathChances = new Chances(0);
  let g = 0;
  do {
    const count = perGlance === 0 ? 0 : Math.min(perGlance, horizon - path.length);
    const fx = glance({ elements: page.elements, viewport, viewing, count, newPage: g === 0, previous: path,
      read: fullyRead(pathMemory), isRead,
      ...(lookFirst ? { lookFirst } : {}), random: zero, weights: quiet });
    for (const f of fx) {
      path.push(f);
      const before = new Map([...pathMemory].map(([id, m]) => [id, m.legibleWords.size]));
      const seen = perceiveGlance({ elements: page.elements, fixations: [f], viewport, viewing, ability, archetype, jargon, chances: pathChances, memory: pathMemory, legibility: c, ...(input.detection ? { detection: input.detection } : {}) });
      const newly: string[] = [];
      for (const p of seen) {
        const el = page.elements[p.id]!;
        if (p.legibleWords.length > (before.get(p.id) ?? 0)) newly.push(el.words.length ? p.legibleWords.map((i) => el.words[i]!.text).join(' ') : `(${el.role})`);
        if (p.zone === 'legible' && !firstReadAt.has(p.id)) firstReadAt.set(p.id, path.length);
      }
      readsFirst.fixations.push({ x: f.x, y: f.y, reason: f.reason, newlyLegible: newly });
    }
    g++;
  } while (perGlance > 0 && path.length < horizon);
  if (perGlance === 0) {
    const seen = perceiveGlance({ elements: page.elements, fixations: [], viewport, viewing, ability, archetype, jargon, chances: pathChances, memory: pathMemory, legibility: c, ...(input.detection ? { detection: input.detection } : {}) });
    for (const p of seen) if (p.zone === 'legible') firstReadAt.set(p.id, 0);
  }

  const centre = { x: viewport.x + viewport.width / 2, y: viewport.y + viewport.height / 2 };
  const result: KeyAudit[] = input.keySelectors.map((selector, i) => {
    const el = keys[i];
    const blank = { selector, found: false, text: '', inFirstViewport: false, draws, noticedFirstGlance: 0, readFirstGlance: 0,
      noticedWithin3s: 0, readWithin3s: 0, readRadiusDeg: -Infinity, readRadiusPx: 0, defaultPathReads: null, contrast: 0,
      fontSizePx: 0, pointingSec: 0, targetPx: 0, comprehension: [], keyboard: 'not checked until milestone 7' as const };
    if (!el) return blank;
    const radius = el.words.length
      ? Math.min(...el.words.map((w) => legibleRadiusDeg({ spacingDeg: sizeDeg(w.box.width / Math.max(1, [...w.text].length), viewing),
        capHeightDeg: sizeDeg(el.font.capHeightPx, viewing) }, ability.senses.acuity, c)))
      : legibleRadiusDeg({ spacingDeg: sizeDeg(Math.max(el.box.width, el.box.height), viewing), capHeightDeg: sizeDeg(el.box.height, viewing) }, ability.senses.acuity, c);
    const inView = el.box.x < viewport.x + viewport.width && el.box.x + el.box.width > viewport.x
      && el.box.y < viewport.y + viewport.height && el.box.y + el.box.height > viewport.y;
    return {
      ...blank,
      found: true,
      text: el.text,
      inFirstViewport: inView,
      noticedFirstGlance: counts[i]!.nf,
      readFirstGlance: counts[i]!.rf,
      noticedWithin3s: counts[i]!.n3,
      readWithin3s: counts[i]!.r3,
      readRadiusDeg: radius,
      readRadiusPx: radius > 0 ? radiusPx(radius, viewing) : 0,
      defaultPathReads: firstReadAt.get(el.id) ?? null,
      contrast: contrastRatio(parseColor(el.color).rgb, parseColor(el.background).rgb),
      fontSizePx: el.font.sizePx,
      pointingSec: fittsSec(centre, el.box, ability.senses.input),
      targetPx: Math.min(el.box.width, el.box.height),
      comprehension: comprehensionOf(el, ability, archetype, jargon),
    };
  });
  return { url: page.url, ability: ability.id, viewport, keys: result, readsFirst };
}

export const MAJOR_NOTICED = 500;
