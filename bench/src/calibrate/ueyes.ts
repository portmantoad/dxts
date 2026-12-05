// The UEyes attention fit: the model's scanpaths, blurred into a fixation density map, against people's fixation maps.
// Screenshots have no elements, so text lines come from Apple's Vision OCR and colours from the pixels. Scored with NSS
// and AUC against people's fixation maps at 1, 3 and 7 s, beside a centre-bias baseline. Text only: OCR can't see
// images, icons or photos.
// Data: Jiang et al., "UEyes: Understanding Visual Saliency across User Interface Types", CHI 2023, CC BY 4.0.
import type { Page } from 'playwright';
import { glance, ATTENTION, type AttentionWeights } from '@dxts/perceive/attention/glance.ts';
import { radiusPx, type Viewing } from '@dxts/perceive/attention/visual-field.ts';
import { mulberry32, seedFrom } from '@dxts/core/chance.ts';
import type { PerceivedElement } from '@dxts/perceive/perceive/extract.ts';

export interface Box { x: number; y: number; width: number; height: number }
export interface OcrResult { width: number; height: number; lines: { text: string; confidence: number; box: Box; words: { text: string; box: Box }[] }[] }

// People's mean fixations on web pages by duration: 3.66, 8.88 and 18.76. The clock's 0.33 s per fixation gives 3, 9
// and 21; the fit compares at people's counts.
export const DURATIONS = { '1s': 4, '3s': 9, '7s': 19 } as const;
export const VIEWING: Viewing = { distanceCm: 50, zoom: 1 };       // one screenshot pixel as one CSS pixel
// UEyes' monitor: 1920 × 1200, 24 inch, 52 cm across (Jiang et al. 2023). Screenshot size is assumed: the paper says
// only that every UI type had the same visual angle.
export function viewingFor(width: number, height: number): Viewing {
  const w = Number(width), h = Number(height);
  const fit = h > w ? Math.min(1920 / w, 1200 / h) : Math.min(1, 1920 / w, 1200 / h);
  return fit !== 1 ? { ...VIEWING, pxMm: (25.4 / 96) * fit } : VIEWING;
}
export const CELL = 8;                                              // image pixels

export async function lineColours(page: Page, imageBase64: string, mime: string, boxes: Box[]): Promise<{ page: string; lines: { color: string; background: string }[] }> {
  await page.evaluate('globalThis.__name ??= (f) => f');
  return page.evaluate(async ({ data, mime, boxes }) => {
    const img = new Image();
    img.src = `data:${mime};base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0);
    const rgb = (p: number[]) => `rgb(${p[0]}, ${p[1]}, ${p[2]})`;
    const mode = (px: number[][]) => {
      const n = new Map<string, number>();
      for (const p of px) { const k = p.map((v) => v & 0xf8).join(','); n.set(k, (n.get(k) ?? 0) + 1); }
      return [...n.entries()].sort((a, b) => b[1] - a[1])[0]![0].split(',').map(Number);
    };
    const pixels = (x: number, y: number, w: number, h: number) => {
      const d = ctx.getImageData(Math.max(0, Math.floor(x)), Math.max(0, Math.floor(y)), Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h))).data;
      const out: number[][] = [];
      for (let i = 0; i < d.length; i += 4) out.push([d[i]!, d[i + 1]!, d[i + 2]!]);
      return out;
    };
    const all = pixels(0, 0, img.width, img.height).filter((_, i) => i % 7 === 0);
    const lines = boxes.map((b) => {
      const px = pixels(b.x, b.y, b.width, b.height);
      if (px.length < 4) return { color: 'rgb(0, 0, 0)', background: rgb(mode(all)) };
      const dist = (p: number[], q: number[]) => (p[0]! - q[0]!) ** 2 + (p[1]! - q[1]!) ** 2 + (p[2]! - q[2]!) ** 2;
      const lum = (p: number[]) => p[0]! * 0.2126 + p[1]! * 0.7152 + p[2]! * 0.0722;
      let a = px.reduce((m, p) => (lum(p) < lum(m) ? p : m)), z = px.reduce((m, p) => (lum(p) > lum(m) ? p : m));
      let ca: number[][] = [], cz: number[][] = [];
      for (let it = 0; it < 8; it++) {
        ca = []; cz = [];
        for (const p of px) (dist(p, a) <= dist(p, z) ? ca : cz).push(p);
        const mean = (s: number[][], d0: number[]) => (s.length ? [0, 1, 2].map((k) => s.reduce((n, p) => n + p[k]!, 0) / s.length) : d0);
        a = mean(ca, a); z = mean(cz, z);
      }
      const [bg, fg] = ca.length >= cz.length ? [ca, cz] : [cz, ca];
      return { color: rgb(fg.length ? mode(fg) : mode(bg)), background: rgb(mode(bg)) };
    });
    return { page: rgb(mode(all)), lines };
  }, { data: imageBase64, mime, boxes });
}

export function elementsFromOcr(ocr: OcrResult, colours: { page: string; lines: { color: string; background: string }[] }): PerceivedElement[] {
  const sizes = ocr.lines.map((l) => l.box.height / 1.2).sort((a, b) => a - b);
  const median = sizes[Math.floor(sizes.length / 2)] ?? 14;
  const rgb = (s: string) => s.match(/\d+/g)!.map(Number);
  const far = (a: string, b: string) => { const [p, q] = [rgb(a), rgb(b)]; return Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!) > 40; };
  return ocr.lines.map((l, id) => {
    const sizePx = l.box.height / 1.2;
    const heading = sizePx >= median * 1.4;
    const c = colours.lines[id]!;
    return {
      id, selector: `ocr-${id}`, tag: heading ? 'h2' : 'p', role: heading ? 'heading' : 'text', kind: heading ? 'heading' : 'text', native: false,
      text: l.text, words: l.words.map((w) => ({ text: w.text, box: w.box })), box: l.box, landmarks: [],
      font: { family: 'unknown', sizePx, weight: 400, capHeightPx: sizePx * 0.7, xHeightPx: sizePx * 0.5 },
      color: c.color, background: c.background, filled: far(c.background, colours.page),
    } as unknown as PerceivedElement;
  });
}

// blurred by 1°
export function predictedMap(elements: PerceivedElement[], width: number, height: number, count: number, draws: number, seed: string, weights: AttentionWeights = ATTENTION): Float64Array {
  const cols = Math.ceil(width / CELL), rows = Math.ceil(height / CELL);
  const counts = new Float64Array(cols * rows);
  const random = mulberry32(seedFrom(seed, 'ueyes'));
  for (let d = 0; d < draws; d++) {
    const fx = glance({ elements, viewport: { x: 0, y: 0, width, height }, viewing: viewingFor(width, height), count, newPage: true, previous: [], read: [], random, weights });
    for (const f of fx) {
      const cx = Math.min(cols - 1, Math.max(0, Math.floor(f.x / CELL))), cy = Math.min(rows - 1, Math.max(0, Math.floor(f.y / CELL)));
      counts[cy * cols + cx]! += 1;
    }
  }
  return blur(counts, cols, rows, radiusPx(1, viewingFor(width, height)) / CELL);
}

export function centreMap(width: number, height: number): Float64Array {
  const cols = Math.ceil(width / CELL), rows = Math.ceil(height / CELL);
  const m = new Float64Array(cols * rows);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const dx = (x + 0.5) / cols - 0.5, dy = (y + 0.5) / rows - 0.5;
    m[y * cols + x] = Math.exp(-(dx * dx) / (2 * 0.25 ** 2) - (dy * dy) / (2 * 0.25 ** 2));
  }
  return m;
}

function blur(src: Float64Array, cols: number, rows: number, sigma: number): Float64Array {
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

export async function fixationPoints(page: Page, mapBase64: string, width: number, height: number): Promise<{ x: number; y: number }[]> {
  await page.evaluate('globalThis.__name ??= (f) => f');
  return page.evaluate(async ({ data, width, height }) => {
    const img = new Image();
    img.src = `data:image/jpeg;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const out: { x: number; y: number }[] = [];
    for (let i = 0; i < d.length; i += 4) if (d[i]! > 128) { const p = i / 4; out.push({ x: (p % c.width) * width / c.width, y: Math.floor(p / c.width) * height / c.height }); }
    return out;
  }, { data: mapBase64, width, height });
}

export function nss(map: Float64Array, width: number, points: { x: number; y: number }[]): number {
  const cols = Math.ceil(width / CELL);
  const mean = map.reduce((a, b) => a + b, 0) / map.length;
  const sd = Math.sqrt(map.reduce((a, b) => a + (b - mean) ** 2, 0) / map.length) || 1;
  const at = (p: { x: number; y: number }) => map[Math.floor(p.y / CELL) * cols + Math.floor(p.x / CELL)] ?? mean;
  return points.reduce((a, p) => a + (at(p) - mean) / sd, 0) / Math.max(1, points.length);
}

export function auc(map: Float64Array, width: number, points: { x: number; y: number }[]): number {
  const cols = Math.ceil(width / CELL);
  const pos = [...new Set(points.map((p) => Math.floor(p.y / CELL) * cols + Math.floor(p.x / CELL)))].map((i) => map[i] ?? 0);
  const all = [...map].sort((a, b) => a - b);
  if (!pos.length) return 0.5;
  let sum = 0;
  for (const v of pos) {
    let lo = 0, hi = all.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (all[mid]! < v) lo = mid + 1; else hi = mid; }
    let eq = lo; while (eq < all.length && all[eq] === v) eq++;
    sum += (lo + (eq - lo) / 2) / all.length;
  }
  return sum / pos.length;
}

export interface ImageScore { image: string; durations: Record<keyof typeof DURATIONS, { model: { nss: number; auc: number }; centre: { nss: number; auc: number }; fixations: number }>; lines: number }

export async function scoreImages(o: { page: Page; dir: string; ocrDir: string; images: string[]; weights?: AttentionWeights; draws?: number;
  readFile: (p: string) => Promise<Buffer>; cache?: Map<string, { elements: PerceivedElement[]; width: number; height: number; points: Record<string, { x: number; y: number }[]> }> }): Promise<ImageScore[]> {
  const out: ImageScore[] = [];
  for (const image of o.images) {
    const id = image.replace(/\.[a-z]+$/i, '');
    let prepared = o.cache?.get(id);
    if (!prepared) {
      const ocr = JSON.parse((await o.readFile(`${o.ocrDir}/${id}.json`)).toString()) as OcrResult;
      const bytes = (await o.readFile(`${o.dir}/images/${image}`)).toString('base64');
      const colours = await lineColours(o.page, bytes, image.endsWith('.png') ? 'image/png' : 'image/jpeg', ocr.lines.map((l) => l.box));
      const elements = elementsFromOcr(ocr, colours);
      const points: Record<string, { x: number; y: number }[]> = {};
      for (const d of Object.keys(DURATIONS)) {
        const map = await o.readFile(`${o.dir}/saliency_maps/fixmaps_${d}/${id}.jpg`).catch(() => o.readFile(`${o.dir}/saliency_maps/fixmaps_${d}/${id}.jpeg`)).catch(() => o.readFile(`${o.dir}/saliency_maps/fixmaps_${d}/${id}.png`));
        points[d] = await fixationPoints(o.page, map.toString('base64'), ocr.width, ocr.height);
      }
      prepared = { elements, width: ocr.width, height: ocr.height, points };
      o.cache?.set(id, prepared);
    }
    const { elements, width, height, points } = prepared;
    const centre = centreMap(width, height);
    const durations = {} as ImageScore['durations'];
    for (const [d, count] of Object.entries(DURATIONS) as [keyof typeof DURATIONS, number][]) {
      const map = predictedMap(elements, width, height, count, o.draws ?? 100, `${id}/${d}`, o.weights);
      const pts = points[d]!;
      durations[d] = { model: { nss: nss(map, width, pts), auc: auc(map, width, pts) }, centre: { nss: nss(centre, width, pts), auc: auc(centre, width, pts) }, fixations: pts.length };
    }
    out.push({ image: id, durations, lines: elements.length });
  }
  return out;
}

export function meanScores(scores: ImageScore[]): Record<string, { model: { nss: number; auc: number }; centre: { nss: number; auc: number } }> {
  const out: Record<string, { model: { nss: number; auc: number }; centre: { nss: number; auc: number } }> = {};
  for (const d of Object.keys(DURATIONS) as (keyof typeof DURATIONS)[]) {
    const m = (f: (s: ImageScore) => number) => Number((scores.reduce((a, s) => a + f(s), 0) / Math.max(1, scores.length)).toFixed(3));
    out[d] = { model: { nss: m((s) => s.durations[d].model.nss), auc: m((s) => s.durations[d].model.auc) },
      centre: { nss: m((s) => s.durations[d].centre.nss), auc: m((s) => s.durations[d].centre.auc) } };
  }
  return out;
}
