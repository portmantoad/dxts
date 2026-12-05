// Screenshots decoded without a browser, for the eye-tracking fits: macOS `sips` writes an uncompressed BMP and this
// file reads it, which leaves Chromium free for persona runs.
import { execFile } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
export interface Box { x: number; y: number; width: number; height: number }

const run = promisify(execFile);

export interface Bitmap { width: number; height: number; rgb: Uint8Array }   // 3 bytes per pixel, rows top down

// A 24- or 32-bit uncompressed BMP, as sips writes it.
export function parseBmp(buf: Buffer): Bitmap {
  if (buf.toString('latin1', 0, 2) !== 'BM') throw new Error('not a BMP');
  const offset = buf.readUInt32LE(10), width = buf.readInt32LE(18), rawHeight = buf.readInt32LE(22), bpp = buf.readUInt16LE(28);
  const compression = buf.readUInt32LE(30);
  if ((bpp !== 24 && bpp !== 32) || (compression !== 0 && compression !== 3)) throw new Error(`unsupported BMP: ${bpp} bpp, compression ${compression}`);
  const height = Math.abs(rawHeight), topDown = rawHeight < 0, step = bpp / 8;
  const stride = Math.ceil((width * step) / 4) * 4;
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const row = offset + (topDown ? y : height - 1 - y) * stride;
    for (let x = 0; x < width; x++) {
      const i = row + x * step, o = (y * width + x) * 3;
      rgb[o] = buf[i + 2]!; rgb[o + 1] = buf[i + 1]!; rgb[o + 2] = buf[i]!;
    }
  }
  return { width, height, rgb };
}

export async function decodeImage(path: string, tmpDir: string): Promise<Bitmap> {
  const out = join(tmpDir, `decode-${process.pid}-${Math.random().toString(36).slice(2)}.bmp`);
  try {
    await run('sips', ['-s', 'format', 'bmp', path, '--out', out]);
    return parseBmp(await readFile(out));
  } finally { await rm(out, { force: true }); }
}

// The same steps as lineColours in ueyes.ts. Pass `page` to skip sampling the whole image again.
export function coloursFromBitmap(bmp: Bitmap, boxes: Box[], page?: string): { page: string; lines: { color: string; background: string }[] } {
  const rgbStr = (p: number[]) => `rgb(${p[0]}, ${p[1]}, ${p[2]})`;
  const mode = (px: number[][]) => {
    const n = new Map<string, number>();
    for (const p of px) { const k = p.map((v) => v & 0xf8).join(','); n.set(k, (n.get(k) ?? 0) + 1); }
    return [...n.entries()].sort((a, b) => b[1] - a[1])[0]![0].split(',').map(Number);
  };
  const pixels = (x: number, y: number, w: number, h: number) => {
    const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(bmp.width, x0 + Math.max(1, Math.ceil(w))), y1 = Math.min(bmp.height, y0 + Math.max(1, Math.ceil(h)));
    const out: number[][] = [];
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
      const o = (yy * bmp.width + xx) * 3;
      out.push([bmp.rgb[o]!, bmp.rgb[o + 1]!, bmp.rgb[o + 2]!]);
    }
    return out;
  };
  const pageColour = page ?? rgbStr(mode(pixels(0, 0, bmp.width, bmp.height).filter((_, i) => i % 7 === 0)));
  const lines = boxes.map((b) => {
    const px = pixels(b.x, b.y, b.width, b.height);
    if (px.length < 4) return { color: 'rgb(0, 0, 0)', background: pageColour };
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
    return { color: rgbStr(fg.length ? mode(fg) : mode(bg)), background: rgbStr(mode(bg)) };
  });
  return { page: pageColour, lines };
}
