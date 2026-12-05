// Perceive one glance: which words became legible, which elements were detected or missed, and which legible terms the
// persona failed to understand.
import type { AbilityProfile, Archetype } from '@dxts/core/types.ts';
import { isLegible, legibleRadiusDeg, LEGIBILITY, type LegibilityConstants } from '../attention/legibility.ts';
import { eccentricityDeg, sizeDeg, type Viewing } from '../attention/visual-field.ts';
import { saliences, type Point, type Rect } from '../attention/glance.ts';
import { contrastRatio, parseColor } from '@dxts/core/contrast.ts';
import { conventionOf, knowsConvention } from './icons.ts';
import { POINTS_PER_STAT, type Chances, type Check, type Effect, type Tries } from '@dxts/core/chance.ts';
import type { PerceivedElement } from './extract.ts';

export type Zone = 'legible' | 'partial' | 'detected' | 'missed' | 'offscreen';

export interface ElementMemory {
  legibleWords: Set<number>;
  detected: boolean;
  comprehension: Map<string, Check>;                             // decided once per page
}
export type PageMemory = Map<number, ElementMemory>;

export interface Perceived {
  id: number;
  zone: Zone;
  legibleWords: number[];
  redacted: string[];
  check?: Check;
}

export interface PerceiveInput {
  elements: PerceivedElement[];
  fixations: Point[];
  viewport: Rect;
  viewing: Viewing;
  ability: AbilityProfile;
  archetype: Archetype;
  jargon: string[];
  chances: Chances;
  memory: PageMemory;
  flustered?: boolean;
  legibility?: LegibilityConstants;
  detection?: DetectionTable;
  secondChanceNear?: { point: Point; radiusDeg: number };
  seeking?: Map<number, number[]>;
}

const normalize = (word: string) => word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function nearestPointDistance(box: Rect, p: Point): { dx: number; dy: number } {
  const dx = Math.max(box.x - p.x, 0, p.x - (box.x + box.width));
  const dy = Math.max(box.y - p.y, 0, p.y - (box.y + box.height));
  return { dx, dy };
}

const centre = (b: Rect): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

// 0 (the least salient) to 1 (the most); ties share the middle.
function salienceRanks(values: number[]): (v: number) => number {
  const sorted = [...values].sort((x, y) => x - y), n = sorted.length;
  return (v) => {
    if (n <= 1) return 0.5;
    let lo = 0; while (lo < n && sorted[lo]! < v) lo++;
    let hi = lo; while (hi < n && sorted[hi] === v) hi++;
    return ((lo + hi - 1) / 2) / (n - 1);
  };
}

// In percentage points. The Audit can take another table for a calibration sweep.
export const DETECTION = {
  start: 65,
  perDegree: -2.5,          // per degree from the nearest fixation
  contrastAt25: -30,        // at 2.5:1, rising on a log scale to 0 at 4.5:1
  contrastFloor: -45,       // never lower, however faint
  bottom: -10,              // in the footer or the bottom third of the viewport
  salienceSpan: 20,         // from −10 for the least salient thing in view to +10 for the most
  crowdFrom: 20, perExtra: -0.5,   // per element in view beyond 20
  large: 10,                // text from 14 px (0) to 20 px (+10); a wordless box from 40 to 63 px a side
  filled: 15,
} as const;
export type DetectionTable = { -readonly [K in keyof typeof DETECTION]: number };

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const round = (x: number) => Math.round(x * 10) / 10;

import { UNDERSTAND } from '@dxts/core/chance.ts';
export { UNDERSTAND };

export function detectionEffects(el: PerceivedElement, eccentricity: number, viewport: Rect, inViewCount: number,
  salienceRank: number, d: DetectionTable = DETECTION): Effect[] {
  const f: Effect[] = [{ name: 'to start', points: d.start }];
  if (eccentricity > 0) f.push({ name: `${eccentricity.toFixed(1)}° from the nearest fixation`, points: round(d.perDegree * eccentricity) });
  const contrast = contrastRatio(parseColor(el.color).rgb, parseColor(el.background).rgb);
  if (contrast < 4.5) {
    const points = Math.max(d.contrastFloor, d.contrastAt25 * Math.log(4.5 / contrast) / Math.log(4.5 / 2.5));
    f.push({ name: `contrast ${contrast.toFixed(1)}:1`, points: round(points) });
  }
  if (el.landmarks.includes('footer') || centre(el.box).y > viewport.y + (2 / 3) * viewport.height) {
    f.push({ name: el.landmarks.includes('footer') ? 'in the footer' : 'bottom third of the viewport', points: d.bottom });
  }
  const sal = round(d.salienceSpan * (salienceRank - 0.5));
  if (sal) f.push({ name: `salience, ${Math.round(salienceRank * 100)}th percentile in view`, points: sal });
  if (inViewCount > d.crowdFrom) f.push({ name: `${inViewCount} elements in view`, points: round(d.perExtra * (inViewCount - d.crowdFrom)) });
  const big = el.words.length > 0 ? clamp01((el.font.sizePx - 14) / 6) : clamp01((Math.sqrt(el.box.width * el.box.height) - 40) / 23);
  if (big > 0) f.push({ name: el.words.length ? `${el.font.sizePx} px text` : 'a large target', points: round(d.large * big) });
  if (el.filled) f.push({ name: 'filled button', points: d.filled });
  return f;
}

const unitIndices = (el: PerceivedElement): number[] => (el.words.length > 0 ? el.words.map((_, i) => i) : [0]);

// Words the persona is looking for (its expectSee) are recognised out to RECOGNISE times the radius at which an unknown
// word can be read. Fitted on VSGUI10K (people searching GUIs for a named target): a stand-in for size, place and word
// shape, not letter-by-letter vision.
export const RECOGNISE = 6;

// What counts as a word the persona is looking for. 'words': a content word of its expectSee, stemmed. 'embedding'
// (experimental): also labels scoring EXPECT_MATCH_AT or more against an expectSee phrase on all-MiniLM-L6-v2. Off by
// default; HOMUNCULUS_EXPECT_MATCH=embedding switches it on, and the attention hash records it.
export const EXPECT_MATCH: 'words' | 'embedding' = process.env.HOMUNCULUS_EXPECT_MATCH === 'embedding' ? 'embedding' : 'words';
export const EXPECT_MATCH_AT = 0.6;

// The fit's screenshots are ordinary interfaces: nothing in it says a word's shape can be made out far from the eye at
// 2.5:1. On noticing's log contrast scale: the full k at 4.5:1 and above, k = 1 (reading distance only) at 2.5:1 and
// below.
export function recognitionReach(contrast: number, k = RECOGNISE): number {
  const share = Math.min(1, Math.max(0, Math.log(contrast / 2.5) / Math.log(4.5 / 2.5)));
  return 1 + (k - 1) * share;
}

export function recognisedUnits(el: PerceivedElement, indices: number[], fixations: Point[], viewing: Viewing,
  acuity: number, k = RECOGNISE, c: LegibilityConstants = LEGIBILITY): number[] {
  if (fixations.length === 0 || el.words.length === 0) return [];
  k = recognitionReach(contrastRatio(parseColor(el.color).rgb, parseColor(el.background).rgb), k);
  const cap = sizeDeg(el.font.capHeightPx, viewing);
  return indices.filter((i) => {
    const w = el.words[i];
    if (!w) return false;
    const word = { spacingDeg: sizeDeg(w.box.width / Math.max(1, [...w.text].length), viewing), capHeightDeg: cap };
    const r = k * legibleRadiusDeg(word, acuity, c);
    const at = centre(w.box);
    return fixations.some((f) => eccentricityDeg(at.x - f.x, at.y - f.y, viewing) <= r);
  });
}

// An element without words is one glyph: its height for acuity, its nearest neighbour for crowding; index 0 stands for
// it.
export function legibleUnits(el: PerceivedElement, inView: PerceivedElement[], fixations: Point[], viewing: Viewing,
  acuity: number, c: LegibilityConstants = LEGIBILITY): number[] {
  if (fixations.length === 0) return [];
  if (el.words.length > 0) {
    const cap = sizeDeg(el.font.capHeightPx, viewing);
    return el.words.flatMap((w, i) => {
      const word = { spacingDeg: sizeDeg(w.box.width / Math.max(1, [...w.text].length), viewing), capHeightDeg: cap };
      const at = centre(w.box);
      return fixations.some((f) => isLegible(word, eccentricityDeg(at.x - f.x, at.y - f.y, viewing), acuity, c)) ? [i] : [];
    });
  }
  const at = centre(el.box);
  const neighbour = Math.min(Infinity, ...inView.filter((o) => o.id !== el.id).map((o) => {
    const d = nearestPointDistance(o.box, at); return Math.hypot(d.dx, d.dy) + Math.min(el.box.width, el.box.height) / 2;
  }));
  const glyph = { spacingDeg: sizeDeg(Number.isFinite(neighbour) ? neighbour : 1e4, viewing), capHeightDeg: sizeDeg(el.box.height, viewing) };
  return fixations.some((f) => isLegible(glyph, eccentricityDeg(at.x - f.x, at.y - f.y, viewing), acuity, c)) ? [0] : [];
}

export function perceiveGlance(input: PerceiveInput): Perceived[] {
  const { elements, fixations, viewport, viewing, ability, archetype, chances, memory } = input;
  const c = input.legibility ?? LEGIBILITY;
  const fovea = ability.attention.fovea !== false;
  const inView = elements.filter((e) => intersects(e.box, viewport));
  const all = saliences(elements);
  const sal = new Map(inView.map((e) => [e.id, all.get(e.id)!]));
  const rankOf = salienceRanks([...sal.values()]);
  const familiar = new Set(archetype.knowledge.familiar.map(normalize));
  const unfamiliar = new Set(archetype.knowledge.unfamiliar.map(normalize));
  const jargon = new Set(input.jargon.map(normalize));
  const tries: Tries = input.flustered ? 'both needed' : 'one';

  const out: Perceived[] = [];
  for (const el of elements) {
    if (!intersects(el.box, viewport)) { out.push({ id: el.id, zone: 'offscreen', legibleWords: [], redacted: [] }); continue; }
    let mem = memory.get(el.id);
    if (!mem) { mem = { legibleWords: new Set(), detected: false, comprehension: new Map() }; memory.set(el.id, mem); }

    // Without a fovea everything in view is legible.
    const units = fovea ? legibleUnits(el, inView, fixations, viewing, ability.senses.acuity, c) : unitIndices(el);
    for (const i of units) mem.legibleWords.add(i);
    const sought = fovea ? input.seeking?.get(el.id) : undefined;
    if (sought) for (const i of recognisedUnits(el, sought, fixations, viewing, ability.senses.acuity, RECOGNISE, c)) mem.legibleWords.add(i);

    const total = Math.max(1, el.words.length);
    let zone: Zone;
    let check: Check | undefined;
    if (mem.legibleWords.size >= total) zone = 'legible';
    else if (mem.legibleWords.size > 0) zone = 'partial';
    else if (mem.detected) zone = 'detected';
    else {
      const nearest = Math.min(...fixations.map((f) => { const d = nearestPointDistance(el.box, f); return eccentricityDeg(d.dx, d.dy, viewing); }));
      const near = input.secondChanceNear && !input.flustered && (() => {
        const d = nearestPointDistance(el.box, input.secondChanceNear!.point);
        return eccentricityDeg(d.dx, d.dy, viewing) <= input.secondChanceNear!.radiusDeg;
      })();
      const stat = ability.stats.perception * POINTS_PER_STAT;
      check = chances.check({
        check: 'noticing', subject: el.selector, tries: near ? 'second chance' : tries,
        effects: [...detectionEffects(el, Number.isFinite(nearest) ? nearest : 90, viewport, inView.length, rankOf(sal.get(el.id)!), input.detection),
          ...(stat ? [{ name: 'the profile\'s eyesight', points: stat }] : [])],
      });
      mem.detected = check.success;
      zone = check.success ? 'detected' : 'missed';
    }

    const redacted: string[] = [];
    const understand = (term: string, points: number, stat: number, why: string) => {
      let r = mem.comprehension.get(term) ?? chances.understood.get(term);
      if (!r) {
        r = chances.check({ check: 'understanding', subject: term, effects: [{ name: why, points }, ...(stat ? [{ name: 'what the person knows', points: stat * POINTS_PER_STAT }] : [])] });
        chances.understood.set(term, r);
      }
      mem.comprehension.set(term, r);
      if (!r.success) redacted.push(term);
    };
    if (el.words.length > 0) {
      for (const i of mem.legibleWords) {
        const term = normalize(el.words[i]?.text ?? '');
        if (!term) continue;
        if (unfamiliar.has(term)) understand(term, UNDERSTAND.unfamiliar, archetype.domainKnowledge, 'on the unfamiliar list');
        else if (jargon.has(term) && !familiar.has(term)) understand(term, UNDERSTAND.jargon, archetype.domainKnowledge, 'product jargon');
      }
    } else if (el.icon && mem.legibleWords.has(0)) {
      const c = conventionOf(el);
      if (!c || !knowsConvention(c, archetype.knowledge.software))
        understand(`icon:${el.icon}`, UNDERSTAND.icon, ability.stats.techFluency, c ? `a convention of ${c.software}s` : 'icon with no visible text');
    }

    out.push({ id: el.id, zone, legibleWords: [...mem.legibleWords].sort((a, b) => a - b), redacted, ...(check ? { check } : {}) });
  }
  return out;
}
