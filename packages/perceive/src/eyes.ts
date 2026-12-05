// Eyes mode: vision emulation over CDP, contrast measured from pixels, and the persona-view image.
// Image work runs in the page on a canvas, so nothing is decoded in Node.
import type { Page } from 'playwright';
import type { AbilityProfile } from '@dxts/core/types.ts';
import type { Rect } from './attention/glance.ts';
import { radiusPx, type Viewing } from './attention/visual-field.ts';

type Deficiency = 'none' | 'blurredVision' | 'reducedContrast' | 'protanopia' | 'deuteranopia' | 'tritanopia' | 'achromatopsia';

// Chromium's own vision deficiency emulation. Screenshots include it.
export async function emulateVision(page: Page, vision: AbilityProfile['senses']['vision']): Promise<void> {
  const type: Deficiency = vision === 'typical' || vision === 'screenReader' || vision === 'snapshot' ? 'none' : vision;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setEmulatedVisionDeficiency', { type });
}

export async function pixelContrast(page: Page, selector: string): Promise<{ contrast: number; fg: number[]; bg: number[] }> {
  const png = (await page.locator(selector).first().screenshot({ animations: 'disabled' })).toString('base64');
  await page.evaluate('globalThis.__name ??= (f) => f');     // tsx keeps function names with a helper the page lacks
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const px: number[][] = [];
    for (let i = 0; i < d.length; i += 4) px.push([d[i]!, d[i + 1]!, d[i + 2]!]);
    const dist = (a: number[], b: number[]) => (a[0]! - b[0]!) ** 2 + (a[1]! - b[1]!) ** 2 + (a[2]! - b[2]!) ** 2;
    const lum = (p: number[]) => { const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(p[0]!) + 0.7152 * f(p[1]!) + 0.0722 * f(p[2]!); };
    let a = px.reduce((m, p) => (lum(p) < lum(m) ? p : m)), b = px.reduce((m, p) => (lum(p) > lum(m) ? p : m));
    let ca: number[][] = [], cb: number[][] = [];
    for (let it = 0; it < 12; it++) {
      ca = []; cb = [];
      for (const p of px) (dist(p, a) <= dist(p, b) ? ca : cb).push(p);
      const mean = (s: number[][], d0: number[]) => (s.length ? [0, 1, 2].map((k) => s.reduce((n, p) => n + p[k]!, 0) / s.length) : d0);
      a = mean(ca, a); b = mean(cb, b);
    }
    // Each side's colour is its cluster's most common exact pixel: solid strokes carry the true colour, while
    // antialiased edges scatter over many shades. The larger cluster is the background.
    const mode = (set: number[][]) => {
      const n = new Map<string, number>();
      for (const p of set) { const k = p.join(','); n.set(k, (n.get(k) ?? 0) + 1); }
      return [...n.entries()].sort((x, y) => y[1] - x[1])[0]![0].split(',').map(Number);
    };
    const [bgSet, fgSet] = ca.length >= cb.length ? [ca, cb] : [cb, ca];
    const bgC = mode(bgSet), fg = fgSet.length ? mode(fgSet) : bgC;
    const [l1, l2] = [lum(fg), lum(bgC)].sort((x, y) => y - x);
    return { contrast: (l1! + 0.05) / (l2! + 0.05), fg, bg: bgC };
  }, png);
}

// Page coordinates, clamped to the viewport; returns a PNG.
export async function cropView(page: Page, png: Buffer, clip: Rect, viewport: Rect): Promise<Buffer> {
  await page.evaluate('globalThis.__name ??= (f) => f');
  const dataUrl = await page.evaluate(async ({ shot, clip, viewport }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${shot}`;
    await img.decode();
    const scale = img.width / viewport.width;
    const c = document.createElement('canvas');
    c.width = Math.round(clip.width * scale); c.height = Math.round(clip.height * scale);
    c.getContext('2d')!.drawImage(img, (clip.x - viewport.x) * scale, (clip.y - viewport.y) * scale, clip.width * scale, clip.height * scale, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  }, { shot: png.toString('base64'), clip, viewport });
  return Buffer.from(dataUrl.split(',')[1]!, 'base64');
}

/** The fixations' bounds and twice the useful field round them, at least 480 × 320. */
export function lookClip(fixations: { x: number; y: number }[], sharpPx: number, viewport: Rect): Rect {
  const pad = sharpPx * 2;
  const span = (vs: number[], min: number, lo: number, len: number): [number, number] => {
    let a = Math.min(...vs) - pad, b = Math.max(...vs) + pad;
    const grow = Math.max(0, min - (b - a)) / 2; a -= grow; b += grow;
    const w = Math.min(b - a, len);
    return [Math.round(Math.min(Math.max(a, lo), lo + len - w)), Math.round(w)];
  };
  const [x, width] = span(fixations.map((f) => f.x), 480, viewport.x, viewport.width);
  const [y, height] = span(fixations.map((f) => f.y), 320, viewport.y, viewport.height);
  return { x, y, width, height };
}

export interface ViewElement { box: Rect; mark?: number; zone: 'legible' | 'partial' | 'detected' | 'missed' | 'offscreen'; failedWordBoxes?: Rect[] }

// Coordinates are page coordinates; `viewport` is the visible part.
// `sharp`: no eccentricity blur, since a model reads the blur as a soft render.
export async function personaView(page: Page, o: { viewport: Rect; viewing: Viewing; fixations: { x: number; y: number }[]; elements: ViewElement[]; usefulFieldDeg: number; sharp?: boolean }): Promise<Buffer> {
  const shot = (await page.screenshot({ animations: 'disabled' })).toString('base64');
  const sharpPx = radiusPx(o.usefulFieldDeg, o.viewing);
  await page.evaluate('globalThis.__name ??= (f) => f');
  const dataUrl = await page.evaluate(async ({ shot, viewport, fixations, elements, sharpPx, sharp }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${shot}`;
    await img.decode();
    const scale = img.width / viewport.width;                 // device pixels per CSS px
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d')!;
    const at = (x: number, y: number) => [(x - viewport.x) * scale, (y - viewport.y) * scale] as const;
    ctx.filter = sharp ? 'none' : `blur(${4 * scale}px)`; ctx.drawImage(img, 0, 0);
    if (!sharp) for (const [r, blur] of [[sharpPx * 2, 1.5], [sharpPx, 0]] as const) {
      for (const f of fixations) {
        const [x, y] = at(f.x, f.y);
        ctx.save(); ctx.beginPath(); ctx.arc(x, y, r * scale, 0, Math.PI * 2); ctx.clip();
        ctx.filter = blur ? `blur(${blur * scale}px)` : 'none'; ctx.drawImage(img, 0, 0); ctx.restore();
      }
    }
    const smear = (b: { x: number; y: number; width: number; height: number }, px: number) => {
      const [x, y] = at(b.x, b.y);
      ctx.save(); ctx.beginPath(); ctx.rect(x, y, b.width * scale, b.height * scale); ctx.clip();
      ctx.filter = `blur(${px * scale}px)`; ctx.drawImage(img, 0, 0); ctx.restore();
    };
    for (const e of elements) {
      if (e.zone === 'missed') smear(e.box, 8);
      for (const w of e.failedWordBoxes ?? []) smear(w, 5);
    }
    ctx.filter = 'none';
    ctx.font = `bold ${11 * scale}px Arial, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const e of elements) {
      if (e.mark === undefined || e.zone === 'missed' || e.zone === 'offscreen') continue;
      const [x, y] = at(e.box.x, e.box.y);
      ctx.fillStyle = '#c62828'; ctx.beginPath(); ctx.arc(x, y, 9 * scale, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(String(e.mark), x, y);
    }
    return c.toDataURL('image/png');
  }, { shot, viewport: o.viewport, fixations: o.fixations, elements: o.elements, sharpPx, sharp: !!o.sharp });
  return Buffer.from(dataUrl.split(',')[1]!, 'base64');
}
