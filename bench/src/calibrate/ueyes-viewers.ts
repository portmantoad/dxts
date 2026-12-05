// Viewer by viewer, for people and the model's scanpaths: are people individually scattered, or focused but different
// from each other? The pooled UEyes maps can't tell; each viewer's own Gazepoint log can.
// spread: a scanpath's mean distance from its own centroid, over the page diagonal.
// spread against the crowd: the same for a scanpath of equal length drawn at random from everyone's fixations. Near 1,
// scattered; well below 1, each person keeps to a part of the page.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { ATTENTION, glance, type AttentionWeights } from '@dxts/perceive/attention/glance.ts';
import { mulberry32, seedFrom } from '@dxts/core/chance.ts';
import { elementsFromOcr, fixationPoints, lineColours, viewingFor, type OcrResult } from './ueyes.ts';

export interface Pt { x: number; y: number }
export interface Gaze { gx: number; gy: number; t: number }

// Screen fractions, time order. Valid fixations only, one row per fixation id.
export async function readViewers(dir: string, images: Set<string>): Promise<Map<string, Gaze[][]>> {
  const out = new Map<string, Gaze[][]>();
  for (const file of (await readdir(join(dir, 'eyetracker_logs'))).filter((f) => f.endsWith('_fixations.csv'))) {
    const lines = (await readFile(join(dir, 'eyetracker_logs', file), 'latin1')).split('\n');
    const head = lines[0]!.split(',');
    const col = (n: string) => head.findIndex((h) => h === n || h.startsWith(`${n}(`));
    const [M, X, Y, S, ID, V] = ['MEDIA_NAME', 'FPOGX', 'FPOGY', 'FPOGS', 'FPOGID', 'FPOGV'].map(col) as number[];
    const per = new Map<string, Map<string, Gaze>>();
    for (const l of lines.slice(1)) {
      const c = l.split(',');
      const media = c[M!];
      if (!media || !images.has(media) || c[V!] !== '1') continue;
      const m = per.get(media) ?? new Map<string, Gaze>();
      m.set(c[ID!]!, { gx: Number(c[X!]), gy: Number(c[Y!]), t: Number(c[S!]) });
      per.set(media, m);
    }
    for (const [media, m] of per) {
      const seq = [...m.values()].sort((a, b) => a.t - b.t);
      if (seq.length < 3) continue;
      const t0 = seq[0]!.t;
      const list = out.get(media) ?? [];
      list.push(seq.map((g) => ({ ...g, t: g.t - t0 })));
      out.set(media, list);
    }
  }
  return out;
}

// Screen fractions to image pixels, for a sw × sh screen with the image scaled to fit and centred.
export function toImage(g: Gaze, w: number, h: number, sw: number, sh: number): Pt {
  const s = Math.min(sw / w, sh / h), ox = (sw - w * s) / 2, oy = (sh - h * s) / 2;
  return { x: (g.gx * sw - ox) / s, y: (g.gy * sh - oy) / s };
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
export function spread(p: Pt[]): number {
  const c = { x: p.reduce((s, q) => s + q.x, 0) / p.length, y: p.reduce((s, q) => s + q.y, 0) / p.length };
  return p.reduce((s, q) => s + dist(q, c), 0) / p.length;
}
export function jumps(p: Pt[], from: number, to: number): number[] {
  const out: number[] = [];
  for (let i = Math.max(1, from); i < Math.min(p.length, to + 1); i++) out.push(dist(p[i]!, p[i - 1]!));
  return out;
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

export interface PathStats { spread: number; crowdRatio: number; jumps: { early: number; middle: number; late: number }; paths: number }

export function pathStats(paths: Pt[][], diag: number, n: number, seed: string): PathStats {
  const use = paths.filter((p) => p.length >= n).map((p) => p.slice(0, n));
  const pool = use.flat();
  const random = mulberry32(seedFrom(seed, 'pool'));
  const ratios = use.map((p) => {
    const draws = Array.from({ length: 20 }, () => spread(Array.from({ length: n }, () => pool[Math.floor(random() * pool.length)]!)));
    return spread(p) / Math.max(1e-9, mean(draws));
  });
  const full = paths.map((p) => p.slice(0, 20));
  return {
    spread: mean(use.map(spread)) / diag, crowdRatio: mean(ratios),
    jumps: { early: mean(full.flatMap((p) => jumps(p, 1, 3))) / diag, middle: mean(full.flatMap((p) => jumps(p, 4, 9))) / diag, late: mean(full.flatMap((p) => jumps(p, 10, 19))) / diag },
    paths: use.length,
  };
}

export async function layoutAgreement(page: Page, dir: string, image: string, w: number, h: number, viewers: Gaze[][], sw: number, sh: number): Promise<number> {
  const id = image.replace(/\.[a-z]+$/i, '');
  const map = await readFile(join(dir, 'saliency_maps', 'fixmaps_7s', `${id}.png`)).catch(() => readFile(join(dir, 'saliency_maps', 'fixmaps_7s', `${id}.jpg`)));
  const bright = await fixationPoints(page, map.toString('base64'), w, h);
  const grid = new Set(bright.map((p) => `${Math.round(p.x / 6)},${Math.round(p.y / 6)}`));
  const near = (p: Pt) => { for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) if (grid.has(`${Math.round(p.x / 6) + dx},${Math.round(p.y / 6) + dy}`)) return true; return false; };
  const pts = viewers.flatMap((v) => v.filter((g) => g.t < 7).map((g) => toImage(g, w, h, sw, sh)));
  return pts.length ? pts.filter(near).length / pts.length : 0;
}

export async function modelPaths(page: Page, dir: string, ocrDir: string, image: string, draws: number, count: number, weights: AttentionWeights = ATTENTION): Promise<{ paths: Pt[][]; w: number; h: number }> {
  const id = image.replace(/\.[a-z]+$/i, '');
  const ocr = JSON.parse(await readFile(join(ocrDir, `${id}.json`), 'utf8')) as OcrResult;
  const bytes = (await readFile(join(dir, 'images', image))).toString('base64');
  const colours = await lineColours(page, bytes, image.endsWith('.png') ? 'image/png' : 'image/jpeg', ocr.lines.map((l) => l.box));
  const elements = elementsFromOcr(ocr, colours);
  const random = mulberry32(seedFrom(`${id}/viewers`, 'ueyes'));
  const paths: Pt[][] = [];
  for (let d = 0; d < draws; d++) {
    paths.push(glance({ elements, viewport: { x: 0, y: 0, width: ocr.width, height: ocr.height }, viewing: viewingFor(Number(ocr.width), Number(ocr.height)), count, newPage: true, previous: [], read: [], random, weights }).map((f) => ({ x: f.x, y: f.y })));
  }
  return { paths, w: ocr.width, h: ocr.height };
}
