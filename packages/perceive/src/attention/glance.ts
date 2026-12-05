// Glances: a scanpath of fixations chosen from an attention map over the viewport.
// A(x) = w_sal · salience + w_pos · positionPrior + w_hab · habitRegion − inhibitionOfReturn + noise.
// Scent enters as skimming's stop (GlanceInput.satisfice) and as a pull towards partly read labels that match the goal
// (GlanceInput.scent).
import type { PerceivedElement } from '../perceive/extract.ts';
import { contrastRatio, parseColor } from '@dxts/core/contrast.ts';
import type { Region as Region9 } from '@dxts/core/types.ts';
import { pxPerDegree, type Viewing } from './visual-field.ts';

export interface Point { x: number; y: number }                  // CSS px, page coordinates
export interface Rect { x: number; y: number; width: number; height: number }

export interface Fixation extends Point {
  reason: 'gist' | 'habit' | 'map' | 'look';
  elementId?: number;
  satisficed?: number;
}

export interface AttentionWeights {
  salience: number;
  position: number;
  habit: number;
  inhibition: number;
  inhibitionSigmaDeg: number;
  objectInhibition: number;        // Tipper 1991
  noise: number;                   // uniform, per cell, per fixation
  cellPx: number;
  proximity: number;
  proximityDeg: number;
  proximityEarly: number;
  guidance: number;
  guidanceDeg: number;
  scent: number;
  scentDeg: number;
}

export const SCENT_FLOOR = 0.3;

// Fitted on UEyes web pages (Jiang et al. 2023) with the proximity term in.
export const ATTENTION: Readonly<AttentionWeights> = {
  salience: 1,
  position: 1,
  habit: 2,
  inhibition: 1.5,
  inhibitionSigmaDeg: 1.5,
  objectInhibition: 0.75,
  noise: 1,
  cellPx: 16,
  // Fitted to UEyes jump sizes: about 0.15, 0.13 and 0.14 of the page diagonal on saccades 1–3, 4–9, 10–19.
  proximity: 2,
  proximityDeg: 6,
  proximityEarly: 0.25,
  // Off until the VSGUI10K fit (src/calibrate/vsgui10k.ts) sets it.
  guidance: 0,
  guidanceDeg: 10,
  // Fitted on VSGUI10K; 2 to 8 and 2° to 4° differ little.
  scent: 4,
  scentDeg: 4,
};

// 0 to 1, regardless of lightness.
export function chroma(css: string): number {
  const [r, g, b] = parseColor(css).rgb;
  return (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
}

// CIELAB chroma at weight 1.5; on UEyes it ties RGB chroma. Change it only through withPop.
export type PopMode = 'rgb' | 'lab' | 'none';
export const POP: { mode: PopMode; weight: number } = { mode: 'lab', weight: 1.5 };

// Calibration checks only: runs fn with another pop-out measure, then puts it back.
export async function withPop<T>(mode: PopMode, fn: () => Promise<T>, weight = 1.5): Promise<T> {
  const saved = { ...POP };
  Object.assign(POP, { mode, weight });
  try { return await fn(); } finally { Object.assign(POP, saved); }
}

// CIELAB C* over 130 (about sRGB blue's), capped at 1.
export function labChroma(css: string): number {
  const lin = parseColor(css).rgb.map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const [r, g, b] = lin as [number, number, number];
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, y = 0.2126 * r + 0.7152 * g + 0.0722 * b, z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const a = 500 * (f(x) - f(y)), bb = 200 * (f(y) - f(z));
  return Math.min(1, Math.hypot(a, bb) / 130);
}

const colourfulness = (css: string) => (POP.mode === 'none' ? 0 : POP.mode === 'lab' ? labChroma(css) : chroma(css));

export function bodyChroma(elements: PerceivedElement[]): number {
  const values = elements.flatMap((e) => e.words.map(() => colourfulness(e.color))).sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)] ?? 0;
}

// 0 to 1, from luminance contrast, size, a filled shape, and colour pop-out against the page's main text.
export function elementSalience(el: PerceivedElement, pageChroma = 0): number {
  const contrast = Math.log(contrastRatio(parseColor(el.color).rgb, parseColor(el.background).rgb)) / Math.log(21);
  const area = el.box.width * el.box.height;
  const size = el.words.length > 0
    ? Math.min(1, Math.max(0, (el.font.sizePx - 10) / 30))
    : Math.min(1, Math.sqrt(area) / 200);
  const pop = el.words.length > 0 ? POP.weight * Math.max(0, colourfulness(el.color) - pageChroma) : 0;
  return Math.min(1, (contrast + size + (el.filled ? 1 : 0) + pop) / 2);
}

export function saliences(elements: PerceivedElement[]): Map<number, number> {
  const page = bodyChroma(elements);
  return new Map(elements.map((e) => [e.id, elementSalience(e, page)]));
}

export interface GlanceInput {
  elements: PerceivedElement[];
  viewport: Rect;                  // page coordinates
  viewing: Viewing;
  count: number;
  newPage: boolean;
  previous: Point[];
  read?: number[];
  isRead?: (el: PerceivedElement, fixations: Point[]) => boolean;
  lookFirst?: Region9;
  random: () => number;
  weights?: AttentionWeights;
  // 0 to 1, from what the periphery shows without reading (word length, colour). Wolfe's Guided Search.
  guidance?: Map<number, number>;
  satisfice?: { candidates: PerceivedElement[]; reads: (el: PerceivedElement, fixations: Point[]) => boolean };
  // A label pulls only once a word of it is legible. What was legible from earlier fixations (`previous`) pulls from
  // the start.
  scent?: { of: Map<number, number>; legible: (el: PerceivedElement, fixation: Point) => boolean };
}

interface Grid { cols: number; rows: number; cell: number; base: Float64Array; owner: Int32Array }

export function baseMap(elements: PerceivedElement[], viewport: Rect, firstGlance: boolean, last: Point | undefined,
  w: AttentionWeights = ATTENTION): Grid {
  const cell = w.cellPx;
  const cols = Math.ceil(viewport.width / cell), rows = Math.ceil(viewport.height / cell);
  const sal = new Float64Array(cols * rows);
  const owner = new Int32Array(cols * rows).fill(-1);
  const salienceOf = saliences(elements);
  for (const el of elements) {
    const s = salienceOf.get(el.id)!;
    // Text draws attention where its ink is; a filled control, an image or a wordless control, over its whole box.
    const areas = el.words.length > 0 && !el.filled ? el.words.map((w) => w.box) : [el.box];
    for (const box of areas) {
      const c0 = Math.max(0, Math.floor((box.x - viewport.x) / cell)), c1 = Math.min(cols - 1, Math.floor((box.x + box.width - viewport.x) / cell));
      const r0 = Math.max(0, Math.floor((box.y - viewport.y) / cell)), r1 = Math.min(rows - 1, Math.floor((box.y + box.height - viewport.y) / cell));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const i = r * cols + c;
        if (s >= sal[i]!) { sal[i] = s; owner[i] = el.id; }
      }
    }
  }
  const maxSal = Math.max(1e-9, ...sal);
  const base = new Float64Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const fx = (c + 0.5) / cols, fy = (r + 0.5) / rows;            // 0..1 across the viewport
    let prior: number;
    if (firstGlance || !last) {
      // Centre bias and a top-left bias, as in eye tracking on interfaces.
      prior = 0.6 * Math.exp(-((fx - 0.5) ** 2 + (fy - 0.5) ** 2) / (2 * 0.35 ** 2)) + 0.4 * (1 - 0.5 * fx - 0.5 * fy);
    } else {
      // Reading order: further along the current line, then lines below; little pull back up.
      const lx = (last.x - viewport.x) / viewport.width, ly = (last.y - viewport.y) / viewport.height;
      const dy = fy - ly;
      if (Math.abs(dy) < 0.04) prior = fx >= lx ? Math.exp(-(fx - lx) / 0.5) : 0.2;
      else if (dy > 0) prior = Math.exp(-dy / 0.5) * (1 - 0.5 * fx);
      else prior = 0.1;
    }
    base[r * cols + c] = w.salience * (sal[r * cols + c]! / maxSal) + w.position * prior;
  }
  return { cols, rows, cell, base, owner };
}

function regionOf(fx: number, fy: number): Region9 {
  const col = fx < 1 / 3 ? 0 : fx < 2 / 3 ? 1 : 2, row = fy < 1 / 3 ? 0 : fy < 2 / 3 ? 1 : 2;
  return ([['top-left', 'top', 'top-right'], ['left', 'center', 'right'], ['bottom-left', 'bottom', 'bottom-right']] as const)[row]![col]!;
}

// Eyes land on words: the aimed point moves into the nearest word of the owning element, on its midline.
function landOn(el: PerceivedElement, p: Point): Point {
  const boxes = el.words.length > 0 ? el.words.map((w) => w.box) : [el.box];
  const dist = (b: Rect) => Math.hypot(Math.max(b.x - p.x, 0, p.x - b.x - b.width), Math.max(b.y - p.y, 0, p.y - b.y - b.height));
  const b = boxes.reduce((best, x) => (dist(x) < dist(best) ? x : best));
  return { x: Math.min(b.x + b.width, Math.max(b.x, p.x)), y: b.y + b.height / 2 };
}

export function glance(input: GlanceInput, grid?: Grid): Fixation[] {
  const w = input.weights ?? ATTENTION;
  const { viewport, viewing, random } = input;
  const g = grid ?? baseMap(input.elements, viewport, input.newPage, input.previous.at(-1), w);
  const byId = new Map(input.elements.map((e) => [e.id, e]));
  const sigmaPx = w.inhibitionSigmaDeg * pxPerDegree(viewing);
  const proxPx = Math.max(1e-6, w.proximityDeg * pxPerDegree(viewing));
  const seen: Point[] = [...input.previous];
  const read = new Set<number>(input.read ?? []);
  const out: Fixation[] = [];
  const guide = input.guidance && w.guidance > 0 ? Float64Array.from(g.owner, (id) => (id >= 0 ? input.guidance!.get(id) ?? 0 : 0)) : undefined;
  const guidePx = Math.max(1e-6, w.guidanceDeg * pxPerDegree(viewing));
  const scentPx = Math.max(1e-6, w.scentDeg * pxPerDegree(viewing));
  const pullMap = input.scent && w.scent > 0 ? new Float64Array(g.base.length) : undefined;
  const pulling = new Set<number>();
  const scented = pullMap ? input.elements.filter((e) => (input.scent!.of.get(e.id) ?? 0) > SCENT_FLOOR) : [];
  const addPull = (el: PerceivedElement) => {
    pulling.add(el.id);
    const amp = w.scent * (input.scent!.of.get(el.id)! - SCENT_FLOOR) / (1 - SCENT_FLOOR), b = el.box, reach = 3 * scentPx;
    const c0 = Math.max(0, Math.floor((b.x - reach - viewport.x) / g.cell)), c1 = Math.min(g.cols - 1, Math.floor((b.x + b.width + reach - viewport.x) / g.cell));
    const r0 = Math.max(0, Math.floor((b.y - reach - viewport.y) / g.cell)), r1 = Math.min(g.rows - 1, Math.floor((b.y + b.height + reach - viewport.y) / g.cell));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const x = viewport.x + (c + 0.5) * g.cell, y = viewport.y + (r + 0.5) * g.cell;
      const d = Math.hypot(Math.max(b.x - x, 0, x - b.x - b.width), Math.max(b.y - y, 0, y - b.y - b.height));
      pullMap![r * g.cols + c]! += amp * Math.exp(-d / scentPx);
    }
  };
  const notePull = (p: Point) => { for (const el of scented) if (!pulling.has(el.id) && input.scent!.legible(el, p)) addPull(el); };
  for (const p of input.previous) notePull(p);
  const mine: Point[] = [];
  const satisficed = (f: Fixation): boolean => {
    mine.push(f);
    const el = input.satisfice?.candidates.find((c) => input.satisfice!.reads(c, mine));
    if (el) f.satisficed = el.id;
    return !!el;
  };

  for (let k = 0; k < input.count; k++) {
    if (input.newPage && k === 0) {
      const gist = { x: viewport.x + viewport.width / 2, y: viewport.y + viewport.height / 2 };
      const f: Fixation = { ...gist, reason: 'gist' };
      out.push(f);
      seen.push(gist);
      if (pullMap) notePull(gist);
      if (satisficed(f)) break;
      continue;
    }
    const habitTurn = input.newPage && k === 1 && input.lookFirst !== undefined;
    const here = seen.at(-1);
    const pull = w.proximity * (input.newPage && k <= 3 ? w.proximityEarly : 1);
    let best = -Infinity, bestIdx = 0;
    for (let i = 0; i < g.base.length; i++) {
      const c = i % g.cols, r = Math.floor(i / g.cols);
      const x = viewport.x + (c + 0.5) * g.cell, y = viewport.y + (r + 0.5) * g.cell;
      let a = g.base[i]!;
      if (read.has(g.owner[i]!)) a -= w.objectInhibition;
      if (habitTurn && regionOf((c + 0.5) / g.cols, (r + 0.5) / g.rows) === input.lookFirst) a += w.habit;
      for (const s of seen) {
        const d2 = (x - s.x) ** 2 + (y - s.y) ** 2;
        if (d2 < 9 * sigmaPx * sigmaPx) a -= w.inhibition * Math.exp(-d2 / (2 * sigmaPx * sigmaPx));
      }
      if (pull > 0 && here) a += pull * Math.exp(-Math.hypot(x - here.x, y - here.y) / proxPx);
      if (pullMap) a += pullMap[i]!;
      if (guide && guide[i]! > 0) a += w.guidance * guide[i]! * (here ? Math.exp(-Math.hypot(x - here.x, y - here.y) / guidePx) : 1);
      a += w.noise * random();
      if (a > best) { best = a; bestIdx = i; }
    }
    const c = bestIdx % g.cols, r = Math.floor(bestIdx / g.cols);
    const chosen: Point = { x: viewport.x + (c + 0.5) * g.cell, y: viewport.y + (r + 0.5) * g.cell };
    const ownerId = g.owner[bestIdx]!;
    const el = ownerId >= 0 ? byId.get(ownerId) : undefined;
    const p = el ? landOn(el, chosen) : chosen;
    const f: Fixation = { ...p, reason: habitTurn ? 'habit' : 'map', ...(el ? { elementId: el.id } : {}) };
    out.push(f);
    seen.push(p);
    if (p.x !== chosen.x || p.y !== chosen.y) seen.push(chosen);    // suppress where the map pointed, too
    if (el && input.isRead?.(el, seen)) read.add(el.id);
    if (pullMap) notePull(p);
    if (satisficed(f)) break;
  }
  return out;
}
