// Computed targets for lint: the value a property has to reach, worked out rather than guessed. They quantify a fix;
// they never choose the design.
import { contrastRatio, type RGB } from './contrast.ts';

export function toHex([r, g, b]: RGB): string {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}

function rgbToHsl([r, g, b]: RGB): [number, number, number] {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === rn ? (gn - bn) / d + (gn < bn ? 6 : 0) : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb([h, s, l]: [number, number, number]): RGB {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const hue = (t: number) => {
    t = (t + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [hue(h + 1 / 3) * 255, hue(h) * 255, hue(h - 1 / 3) * 255];
}

// Keeps hue and saturation. Null if even black or white of that hue can't reach `ratio`.
export function nearestPassingColour(fg: RGB, bg: RGB, ratio: number): RGB | null {
  if (contrastRatio(fg, bg) >= ratio) return fg;
  const [h, s, l] = rgbToHsl(fg);
  const round = (c: RGB): RGB => [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])];
  let best: RGB | null = null, bestDelta = Infinity;
  for (const end of [0, 1]) {
    const extreme = round(hslToRgb([h, s, end]));
    if (contrastRatio(extreme, bg) < ratio) continue;
    let lo = l, hi = end;                                          // lo fails, hi passes
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (contrastRatio(round(hslToRgb([h, s, mid])), bg) >= ratio) hi = mid; else lo = mid;
    }
    let c = round(hslToRgb([h, s, hi]));
    while (contrastRatio(c, bg) < ratio) c = round(hslToRgb([h, s, hi = hi + (end === 0 ? -0.001 : 0.001)]));
    if (Math.abs(hi - l) < bestDelta) { bestDelta = Math.abs(hi - l); best = c; }
  }
  return best;
}

export function foldSizes(sizes: { value: number; count: number }[], max: number): Map<number, number> {
  const largest = Math.max(...sizes.map((s) => s.value));
  const kept = new Set([largest, ...[...sizes].sort((a, b) => b.count - a.count || b.value - a.value)
    .filter((s) => s.value !== largest).slice(0, max - 1).map((s) => s.value)]);
  const fold = new Map<number, number>();
  for (const s of sizes) {
    if (kept.has(s.value)) continue;
    fold.set(s.value, [...kept].reduce((a, b) => (Math.abs(b - s.value) < Math.abs(a - s.value) ? b : a)));
  }
  return fold;
}

export const nearestStep = (value: number, scale: number[]) =>
  scale.reduce((a, b) => (Math.abs(b - value) < Math.abs(a - value) ? b : a));
