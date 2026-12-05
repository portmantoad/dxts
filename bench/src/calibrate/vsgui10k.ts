// The search fit. UEyes is free viewing, so it can't check search for a named control; VSGUI10K can: 84 people, a
// Gazepoint GP3 at 150 Hz, a 1920 × 1200 monitor at 94.3 ppi, 50–65 cm away.
// Data: Putkonen, Jiang, Zeng, Tammilehto, Jokinen and Oulasvirta, "Understanding visual search in graphical user
// interfaces", IJHCS 199 (2025) 103483; OSF hmg9b, CC BY 4.0.
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { glance, type AttentionWeights, type Fixation } from '@dxts/perceive/attention/glance.ts';
import { LEGIBILITY, legibleRadiusDeg } from '@dxts/perceive/attention/legibility.ts';
import { eccentricityDeg, sizeDeg, type Viewing } from '@dxts/perceive/attention/visual-field.ts';
import { mulberry32, seedFrom } from '@dxts/core/chance.ts';
import { parseColor } from '@dxts/core/contrast.ts';
import type { PerceivedElement } from '@dxts/perceive/perceive/extract.ts';
import { legibleUnits } from '@dxts/perceive/perceive/perceive.ts';
import type { Region } from '@dxts/core/types.ts';
import { coloursFromBitmap, decodeImage } from '@dxts/perceive/bitmap.ts';
import { CELL, elementsFromOcr, nss, type Box, type OcrResult } from './ueyes.ts';

const run = promisify(execFile);

export const MONITOR = { width: 1920, height: 1200, ppi: 94.3 };
export const DISTANCE_CM = 57.5;          // the middle of the 50–65 cm people were asked to sit at
export const FIXATIONS_PER_GLANCE = 5;    // the typical profile's
export const MAX_FIXATIONS = 90;          // about 30 s at 0.33 s a fixation

export interface SearchFixation { x: number; y: number; start: number; duration: number }
export interface Trial {
  pid: string; image: string; category: 'web' | 'mobile' | 'desktop'; cue: 't' | 'tc' | 'i'; absent: boolean;
  targetId: string; text: string; color: string; target: Box;       // screenshot pixels
  width: number; height: number; scale: number;                     // screenshot size; monitor px per screenshot px
  fixations: SearchFixation[]; duration: number;                     // seconds
}

function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') quoted = false; else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

// Fixations outside the screenshot are dropped; the target's box goes from fractions to pixels.
export async function loadTrials(csvPath: string): Promise<Trial[]> {
  const rl = createInterface({ input: createReadStream(csvPath), crlfDelay: Infinity });
  let head: string[] | undefined;
  const trials = new Map<string, Trial>();
  for await (const line of rl) {
    const f = splitCsv(line);
    if (!head) { head = f; continue; }
    const r = Object.fromEntries(head.map((h, i) => [h, f[i] ?? '']));
    if (r.img_type !== '2') continue;
    const key = `${r.pid}/${r.new_img_name}`;
    let t = trials.get(key);
    if (!t) {
      const width = Number(r.original_width), height = Number(r.original_height);
      const absent = r.absent === 'True';
      t = {
        pid: r.pid!, image: r.img_name!, category: r.category as Trial['category'], cue: r.cue as Trial['cue'], absent,
        targetId: r.tgt_id!, text: r.tgt_text!, color: r.tgt_color!,
        target: absent ? { x: 0, y: 0, width: 0, height: 0 } : { x: Number(r.tgt_x) * width, y: Number(r.tgt_y) * height, width: Number(r.tgt_width) * width, height: Number(r.tgt_height) * height },
        width, height, scale: (Number(r.scale_x) * MONITOR.width) / width, fixations: [], duration: 0,
      };
      trials.set(key, t);
    }
    const x = Number(r.FPOGX_scaled), y = Number(r.FPOGY_scaled);
    const start = Number(r.FPOGS), duration = Number(r.FPOGD);
    t.duration = Math.max(t.duration, start + duration);
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) t.fixations.push({ x: x * t.width, y: y * t.height, start, duration });
  }
  for (const t of trials.values()) {
    t.fixations.sort((a, b) => a.start - b.start);
    const first = t.fixations[0]?.start ?? 0;
    t.duration -= first;
  }
  return [...trials.values()];
}

// Monitor pixels at 94.3 ppi: one screenshot pixel is `scale` monitor pixels, or scale × 96 / 94.3 CSS pixels.
export function viewingOf(t: Pick<Trial, 'scale'>, distanceCm = DISTANCE_CM): Viewing {
  return { distanceCm, zoom: t.scale * (96 / MONITOR.ppi) };
}

export interface Prepared { id: string; width: number; height: number; elements: PerceivedElement[] }

// Cached under runs/vsgui10k/elements/; OCR made for the UEyes fit is reused.
export async function prepare(o: { image: string; imagesDir: string; ocrDirs: string[]; cacheDir: string; repo: string }): Promise<Prepared> {
  const id = o.image.replace(/\.[a-z]+$/i, '');
  const cached = join(o.cacheDir, 'elements', `${id}.json`);
  try { return JSON.parse(await readFile(cached, 'utf8')) as Prepared; } catch {}
  let ocr: OcrResult | undefined;
  for (const d of o.ocrDirs) {
    try { ocr = JSON.parse(await readFile(join(d, `${id}.json`), 'utf8')) as OcrResult; break; } catch {}
  }
  const path = join(o.imagesDir, o.image);
  if (!ocr) {
    const { stdout } = await run('osascript', ['-l', 'JavaScript', join(o.repo, 'src', 'calibrate', 'ocr.js'), path], { maxBuffer: 64 << 20 });
    ocr = JSON.parse(stdout) as OcrResult;
    await mkdir(join(o.cacheDir, 'ocr'), { recursive: true });
    await writeFile(join(o.cacheDir, 'ocr', `${id}.json`), stdout);
  }
  const bmp = await decodeImage(path, o.cacheDir);
  const elements = elementsFromOcr(ocr, coloursFromBitmap(bmp, ocr.lines.map((l) => l.box)));
  const prepared = { id, width: ocr.width, height: ocr.height, elements };
  await mkdir(join(o.cacheDir, 'elements'), { recursive: true });
  await writeFile(cached, JSON.stringify(prepared));
  return prepared;
}

// The target's box is grown by a quarter of its height: OCR boxes and the annotators' boxes don't line up exactly.
// Empty when OCR didn't find the target's text.
export function targetWords(elements: PerceivedElement[], box: Box): { element: number; words: number[] }[] {
  const m = box.height / 4;
  const inside = (b: Box) => { const cx = b.x + b.width / 2, cy = b.y + b.height / 2; return cx >= box.x - m && cx <= box.x + box.width + m && cy >= box.y - m && cy <= box.y + box.height + m; };
  return elements.flatMap((e) => {
    const words = e.words.flatMap((w, i) => (inside(w.box) ? [i] : []));
    return words.length ? [{ element: e.id, words }] : [];
  });
}

export interface SearchRun { fixations: Fixation[]; found: number | undefined }

// - recognise: a sought word is recognised out to `recognise` times its readable radius (1: no difference);
// - guidance: elements shaped (or, with a colour cue, coloured) like the target pull fixations before anything is read
//   (0: off).
export interface SearchTerms { recognise: number; colour: boolean }
export const NO_TERMS: SearchTerms = { recognise: 1, colour: false };

const NAMED: Record<string, [number, number, number]> = {
  white: [250, 250, 250], grey: [150, 150, 150], gray: [150, 150, 150], black: [20, 20, 20], blue: [40, 100, 220],
  green: [50, 160, 70], red: [210, 40, 40], orange: [245, 140, 30], yellow: [245, 210, 50], pink: [240, 140, 180],
  purple: [130, 60, 170], brown: [140, 90, 50], teal: [0, 128, 128], aquamarine: [100, 220, 190], terracotta: [200, 100, 70],
};
const TYPOS: Record<string, string> = { whtie: 'white', gery: 'grey', balck: 'black', oragnge: 'orange', darkblue: 'dark blue', lightblue: 'light blue', darkred: 'dark red', greyblue: 'grey blue' };

export function cueColour(name: string): [number, number, number] | undefined {
  const n = (TYPOS[name.trim().toLowerCase()] ?? name.trim().toLowerCase());
  if (/ and |multicol/.test(n)) return undefined;
  const words = n.split(/\s+/);
  const base = words.map((w) => NAMED[w]).find((c) => c);
  if (!base) return undefined;
  const mix = (t: number, to: number) => base.map((v) => Math.round(v + (to - v) * t)) as [number, number, number];
  return words.includes('light') ? mix(0.45, 255) : words.includes('dark') ? mix(0.45, 0) : base;
}

// 0 to 1. A line holding the target among other words counts at half.
export function guidanceMap(elements: PerceivedElement[], text: string, colour?: [number, number, number]): Map<number, number> {
  const want = text.trim().split(/\s+/).filter(Boolean);
  const letters = (ws: string[]) => ws.reduce((a, w) => a + [...w].length, 0);
  const c = letters(want), n = want.length;
  const near = (got: number) => Math.exp(-Math.abs(got - c) / (0.25 * c + 1));
  const out = new Map<number, number>();
  for (const e of elements) {
    const ws = e.words.map((w) => w.text);
    let shape = near(letters(ws));
    for (let i = 0; i + n <= ws.length && ws.length > n; i++) shape = Math.max(shape, 0.5 * near(letters(ws.slice(i, i + n))));
    let hue = 1;
    if (colour) {
      const bg = parseColor(e.background).rgb;
      hue = Math.exp(-Math.hypot(bg[0]! - colour[0], bg[1]! - colour[1], bg[2]! - colour[2]) / 60);
    }
    out.set(e.id, shape * hue);
  }
  return out;
}

export function search(o: { prepared: Prepared; target: { element: number; words: number[] }[]; viewing: Viewing; random: () => number;
  weights?: AttentionWeights; perGlance?: number; max?: number; acuity?: number; recognise?: number; guidance?: Map<number, number>;
  scent?: Map<number, number> }): SearchRun {
  const { elements, width, height } = o.prepared;
  const viewport = { x: 0, y: 0, width, height };
  const acuity = o.acuity ?? 1, perGlance = o.perGlance ?? FIXATIONS_PER_GLANCE, max = o.max ?? MAX_FIXATIONS;
  const byId = new Map(elements.map((e) => [e.id, e]));
  const legible = (el: PerceivedElement, fx: { x: number; y: number }[]) => legibleUnits(el, elements, fx, o.viewing, acuity, LEGIBILITY);
  const isRead = (el: PerceivedElement, fx: { x: number; y: number }[]) => legible(el, fx).length >= Math.max(1, el.words.length);
  const scent = o.scent && (o.weights?.scent ?? 0) > 0 ? { of: o.scent, legible: (el: PerceivedElement, p: { x: number; y: number }) => legible(el, [p]).length > 0 } : undefined;
  const fixations: Fixation[] = [];
  const read = new Set<number>();
  const got = o.target.map((t) => new Set<number>());
  const k = o.recognise ?? 1;
  const reach = o.target.map((t) => {
    const el = byId.get(t.element)!, cap = sizeDeg(el.font.capHeightPx, o.viewing);
    return t.words.map((w) => {
      const word = el.words[w]!;
      return { w, at: { x: word.box.x + word.box.width / 2, y: word.box.y + word.box.height / 2 },
        r: k * legibleRadiusDeg({ spacingDeg: sizeDeg(word.box.width / Math.max(1, [...word.text].length), o.viewing), capHeightDeg: cap }, acuity, LEGIBILITY) };
    });
  });
  for (let g = 0; fixations.length < max; g++) {
    const fx = glance({ elements, viewport, viewing: o.viewing, count: Math.min(perGlance, max - fixations.length), newPage: g === 0,
      previous: fixations, read: [...read], isRead, random: o.random, ...(o.weights ? { weights: o.weights } : {}), ...(o.guidance ? { guidance: o.guidance } : {}),
      ...(scent ? { scent } : {}) });
    for (const f of fx) {
      fixations.push(f);
      reach.forEach((ws, i) => { for (const w of ws) if (eccentricityDeg(w.at.x - f.x, w.at.y - f.y, o.viewing) <= w.r) got[i]!.add(w.w); });
      if (o.target.every((t, i) => t.words.every((w) => got[i]!.has(w)))) {
        // Recognised from further than people's hit distance: one more fixation to land on it, as people's count has.
        const near = o.target.some((t) => t.words.some((w) => {
          const b = byId.get(t.element)!.words[w]!.box;
          return eccentricityDeg(Math.max(b.x - f.x, 0, f.x - b.x - b.width), Math.max(b.y - f.y, 0, f.y - b.y - b.height), o.viewing) <= HIT_DEG;
        }));
        return { fixations, found: fixations.length + (near ? 0 : 1) };
      }
    }
    for (const e of elements) if (!read.has(e.id) && isRead(e, fixations)) read.add(e.id);
  }
  return { fixations, found: undefined };
}

// People's closest approach is a median 0.1–0.26°, but a quarter of trials never come within 1° (eye-tracker error of
// about 1°, and wrong targets in the dataset). 1.5° keeps 76–83 %.
export const HIT_DEG = 1.5;
export function firstHit(t: Pick<Trial, 'fixations' | 'target'>, viewing: Viewing): number | null {
  const b = t.target;
  const i = t.fixations.findIndex((f) => eccentricityDeg(Math.max(b.x - f.x, 0, f.x - b.x - b.width), Math.max(b.y - f.y, 0, f.y - b.y - b.height), viewing) <= HIT_DEG);
  return i < 0 ? null : i + 1;
}

const regionOf = (x: number, y: number, w: number, h: number): Region => {
  const col = x < w / 3 ? 0 : x < (2 * w) / 3 ? 1 : 2, row = y < h / 3 ? 0 : y < (2 * h) / 3 ? 1 : 2;
  return ([['top-left', 'top', 'top-right'], ['left', 'center', 'right'], ['bottom-left', 'bottom', 'bottom-right']] as const)[row]![col]!;
};

export interface TargetScore {
  image: string; targetId: string; category: Trial['category']; cue: Trial['cue']; trials: number;
  people: { fixations: number[]; seconds: number[]; hit: (number | null)[] };
  model: { fixations: (number | null)[] };
  nss: number;
  fixable: boolean;
  jumps: { people: number[]; model: number[] };             // degrees
  earlyRegions: { people: Partial<Record<Region, number>>; model: Partial<Record<Region, number>> };
}

export function scoreTarget(o: { prepared: Prepared; trials: Trial[]; draws: number; weights?: AttentionWeights; seed: string; distanceCm?: number; terms?: SearchTerms;
  scent?: Map<number, number> }): TargetScore | undefined {
  const t0 = o.trials[0]!;
  const target = targetWords(o.prepared.elements, t0.target);
  if (!target.length) return undefined;
  const viewing = viewingOf(t0, o.distanceCm);
  const { width, height } = o.prepared;
  const cols = Math.ceil(width / CELL), rows = Math.ceil(height / CELL);
  const density = new Float64Array(cols * rows);
  const model: (number | null)[] = [];
  const early = { people: {} as Partial<Record<Region, number>>, model: {} as Partial<Record<Region, number>> };
  const jumps = { people: [] as number[], model: [] as number[] };
  const terms = o.terms ?? NO_TERMS;
  const colour = terms.colour && t0.cue === 'tc' ? cueColour(t0.color) : undefined;
  const guidance = (o.weights?.guidance ?? 0) > 0 ? guidanceMap(o.prepared.elements, t0.text, colour) : undefined;
  const jumpsOf = (fx: { x: number; y: number }[]) => fx.slice(1).map((f, i) => eccentricityDeg(f.x - fx[i]!.x, f.y - fx[i]!.y, viewing));
  const byId = new Map(o.prepared.elements.map((e) => [e.id, e]));
  const fixable = target.every((t) => {
    const el = byId.get(t.element)!;
    const at = t.words.map((w) => ({ x: el.words[w]!.box.x + el.words[w]!.box.width / 2, y: el.words[w]!.box.y + el.words[w]!.box.height / 2 }));
    return t.words.every((w) => legibleUnits(el, o.prepared.elements, at, viewing, 1, LEGIBILITY).includes(w));
  });
  for (let d = 0; d < o.draws; d++) {
    const random = mulberry32(seedFrom(o.seed, t0.image, t0.targetId, d));
    const r = search({ prepared: o.prepared, target, viewing, random, ...(o.weights ? { weights: o.weights } : {}), recognise: terms.recognise, ...(guidance ? { guidance } : {}),
      ...(o.scent ? { scent: o.scent } : {}) });
    model.push(r.found ?? null);
    for (const f of r.fixations) {
      const cx = Math.min(cols - 1, Math.max(0, Math.floor(f.x / CELL))), cy = Math.min(rows - 1, Math.max(0, Math.floor(f.y / CELL)));
      density[cy * cols + cx]! += 1;
    }
    for (const f of r.fixations.slice(1, 4)) { const k = regionOf(f.x, f.y, width, height); early.model[k] = (early.model[k] ?? 0) + 1; }
    jumps.model.push(...jumpsOf(r.fixations));
  }
  for (const t of o.trials) jumps.people.push(...jumpsOf(t.fixations));
  const points = o.trials.flatMap((t) => t.fixations);
  for (const t of o.trials) for (const f of t.fixations.slice(1, 4)) { const k = regionOf(f.x, f.y, width, height); early.people[k] = (early.people[k] ?? 0) + 1; }
  return {
    image: o.prepared.id, targetId: t0.targetId, category: t0.category, cue: t0.cue, trials: o.trials.length,
    people: { fixations: o.trials.map((t) => t.fixations.length), seconds: o.trials.map((t) => t.duration), hit: o.trials.map((t) => firstHit(t, viewing)) },
    model: { fixations: model }, nss: nss(blur1deg(density, cols, rows, viewing), width, points),
    fixable, jumps, earlyRegions: early,
  };
}

function blur1deg(src: Float64Array, cols: number, rows: number, viewing: Viewing): Float64Array {
  const pxPerDeg = (viewing.distanceCm * Math.tan(Math.PI / 180)) / ((2.54 / 96) * viewing.zoom);
  const sigma = pxPerDeg / CELL;
  const r = Math.max(1, Math.ceil(sigma * 3)), k: number[] = [];
  for (let i = -r; i <= r; i++) k.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  const tmp = new Float64Array(src.length), out = new Float64Array(src.length);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    let s = 0; for (let i = -r; i <= r; i++) { const xx = x + i; if (xx >= 0 && xx < cols) s += src[y * cols + xx]! * k[i + r]!; } tmp[y * cols + x] = s;
  }
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    let s = 0; for (let i = -r; i <= r; i++) { const yy = y + i; if (yy >= 0 && yy < rows) s += tmp[yy * cols + x]! * k[i + r]!; } out[y * cols + x] = s;
  }
  return out;
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2) : NaN; };

function spearman(a: number[], b: number[]): number {
  const rank = (v: number[]) => { const idx = v.map((x, i) => [x, i] as const).sort((p, q) => p[0] - q[0]); const r = new Array<number>(v.length); idx.forEach(([, i], k) => { r[i] = k; }); return r; };
  const ra = rank(a), rb = rank(b), n = a.length;
  const ma = (n - 1) / 2;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (ra[i]! - ma) * (rb[i]! - ma); da += (ra[i]! - ma) ** 2; db += (rb[i]! - ma) ** 2; }
  return num / Math.sqrt(da * db);
}

export interface SearchSummary {
  targets: number; trials: number; skipped: number;
  people: { medianFixations: number; medianSeconds: number; medianHit: number; hit: number };
  model: { medianFixations: number; found: number };
  difficulty: number;                                      // Spearman
  error: number;
  byCue: Record<string, { targets: number; people: number; model: number }>;
  nss: number;
  fixable: number;
  foundIfFixable: number;
  jumps: { people: number; model: number };                // degrees
  byCategory: Record<string, { targets: number; people: number; model: number; found: number }>;
  earlyRegions: { people: Partial<Record<Region, number>>; model: Partial<Record<Region, number>> };
}

// Unfound searches count as the cap, so medians are conservative.
export function summarise(scores: TargetScore[], skipped: number): SearchSummary {
  const cap = (v: number | null) => v ?? MAX_FIXATIONS;
  const hits = (ss: TargetScore[]) => ss.flatMap((s) => s.people.hit).filter((v): v is number => v !== null);
  const all = scores.flatMap((s) => s.model.fixations);
  const byCategory: SearchSummary['byCategory'] = {};
  for (const c of ['web', 'mobile', 'desktop']) {
    const s = scores.filter((x) => x.category === c);
    if (!s.length) continue;
    const m = s.flatMap((x) => x.model.fixations);
    byCategory[c] = { targets: s.length, people: median(hits(s)), model: median(m.map(cap)), found: m.filter((v) => v !== null).length / m.length };
  }
  const byCue: SearchSummary['byCue'] = {};
  for (const c of ['t', 'tc']) {
    const s = scores.filter((x) => x.cue === c);
    if (s.length) byCue[c] = { targets: s.length, people: median(hits(s)), model: median(s.flatMap((x) => x.model.fixations).map(cap)) };
  }
  const reached = scores.filter((s) => hits([s]).length > 0);
  const err = reached.map((s) => Math.abs(Math.log(median(s.model.fixations.map(cap)) / median(hits([s])))));
  const share = (k: 'people' | 'model') => {
    const tot: Partial<Record<Region, number>> = {};
    for (const s of scores) for (const [r, n] of Object.entries(s.earlyRegions[k])) tot[r as Region] = (tot[r as Region] ?? 0) + n!;
    const sum = Object.values(tot).reduce((a, b) => a + b!, 0) || 1;
    return Object.fromEntries(Object.entries(tot).map(([r, n]) => [r, Number((n! / sum).toFixed(3))])) as Partial<Record<Region, number>>;
  };
  return {
    targets: scores.length, trials: scores.reduce((a, s) => a + s.trials, 0), skipped,
    people: { medianFixations: median(scores.flatMap((s) => s.people.fixations)), medianSeconds: Number(median(scores.flatMap((s) => s.people.seconds)).toFixed(2)),
      medianHit: median(hits(scores)), hit: Number((scores.flatMap((s) => s.people.hit).filter((v) => v !== null).length / Math.max(1, scores.reduce((a, s) => a + s.trials, 0))).toFixed(3)) },
    model: { medianFixations: median(all.map(cap)), found: Number((all.filter((v) => v !== null).length / Math.max(1, all.length)).toFixed(3)) },
    difficulty: Number(spearman(reached.map((s) => median(hits([s]))), reached.map((s) => median(s.model.fixations.map(cap)))).toFixed(3)),
    error: Number((err.reduce((a, b) => a + b, 0) / Math.max(1, err.length)).toFixed(3)), byCue,
    nss: Number((scores.reduce((a, s) => a + s.nss, 0) / Math.max(1, scores.length)).toFixed(3)),
    fixable: Number((scores.filter((s) => s.fixable).length / Math.max(1, scores.length)).toFixed(3)),
    foundIfFixable: (() => { const m = scores.filter((s) => s.fixable).flatMap((s) => s.model.fixations); return Number((m.filter((v) => v !== null).length / Math.max(1, m.length)).toFixed(3)); })(),
    jumps: { people: Number(median(scores.flatMap((s) => s.jumps.people)).toFixed(2)), model: Number(median(scores.flatMap((s) => s.jumps.model)).toFixed(2)) },
    byCategory, earlyRegions: { people: share('people'), model: share('model') },
  };
}

// UEyes's own held-out screenshots stay held out, so a later joint fit can't train on them; plus one in five of the
// rest by name hash.
export function isHeldOut(image: string, ueyesTest: Set<string>): boolean {
  if (ueyesTest.has(image)) return true;
  let h = 0;
  for (const ch of image) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 5 === 0;
}

// The same pinned scent model as persona runs.
export async function cueScent(prepared: Prepared, cue: string): Promise<Map<number, number>> {
  const { scentScores } = await import('@dxts/perceive/scent/embed.ts');
  const scores = await scentScores(cue, prepared.elements.map((e) => e.text));
  return new Map(prepared.elements.map((e, i) => [e.id, scores[i]!]));
}
