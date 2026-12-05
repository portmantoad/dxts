// A language model playing the user resolves competing links that people lose, so CWW's checks run on the scores alone.
// - weak scent: below WEAK_SCENT and below half the best other control (MiniLM's scale moves with the goal);
// - competing link: COMPETES or more, and before the key in reading order or above it;
// - competing heading: COMPETES or more, and before the key's heading or above it.
import type { PageExtract, PerceivedElement } from '../perceive/extract.ts';
import { GoalScent, headingOf, WEAK_SCENT } from './scent.ts';

export const COMPETES = 0.45;

export interface ScentLabel { selector: string; label: string; scent: number }
export interface Competitor extends ScentLabel { before: boolean; above: boolean }
export interface ScentLint {
  key?: ScentLabel;
  weak: boolean;
  competitors: Competitor[];
  keyHeading?: ScentLabel;
  headings: Competitor[];
}

// Reading order: rows top to bottom, left to right. Two elements share a row when their centres are within half the
// shorter one's height.
export function readsBefore(a: PerceivedElement, b: PerceivedElement): boolean {
  const ay = a.box.y + a.box.height / 2, by = b.box.y + b.box.height / 2;
  if (Math.abs(ay - by) < Math.min(a.box.height, b.box.height) / 2) return a.box.x < b.box.x;
  return ay < by;
}

// `key` is the extracted element's selector (resolveSelectors); `path` holds every key element's, which never compete.
export async function scentLint(extract: PageExtract, scent: GoalScent, key?: string, path: string[] = key ? [key] : []): Promise<ScentLint> {
  const controls = extract.elements.filter((e) => e.kind === 'control' && e.words.length);
  const headings = extract.elements.filter((e) => e.kind === 'heading' && e.words.length);
  await scent.prepare([...controls, ...headings].map((e) => e.text));
  const k = controls.find((e) => e.selector === key);
  const keyScent = k ? scent.of(k.text)! : undefined;
  const others = new Set(path);
  const scored = controls.filter((e) => !others.has(e.selector) && e.text.trim() !== k?.text.trim()).map((e) => ({ e, s: scent.of(e.text)! }));
  const best = Math.max(0, ...scored.map(({ s }) => s));
  const competitors = scored
    .filter(({ s }) => s >= COMPETES)
    .map(({ e, s }) => ({ selector: e.selector, label: e.text, scent: s, before: !!k && readsBefore(e, k), above: keyScent !== undefined && s > keyScent }))
    .filter((c) => !k || c.before || c.above)
    .sort((a, b) => b.scent - a.scent);
  const kh = k ? headingOf(extract.elements, k) : undefined;
  const khScent = kh ? scent.of(kh.text)! : 0;
  const rivals = !k ? [] : headings.filter((h) => h !== kh)
    .map((h) => ({ h, s: scent.of(h.text)! }))
    .filter(({ s }) => s >= COMPETES)
    .map(({ h, s }) => ({ selector: h.selector, label: h.text, scent: s, before: readsBefore(h, kh ?? k), above: s > khScent }))
    .filter((c) => c.before || c.above)
    .sort((a, b) => b.scent - a.scent);
  return { ...(k ? { key: { selector: k.selector, label: k.text, scent: keyScent! } } : {}), weak: keyScent !== undefined && keyScent < WEAK_SCENT && keyScent < best / 2, competitors,
    ...(kh ? { keyHeading: { selector: kh.selector, label: kh.text, scent: khScent } } : {}), headings: rivals };
}

export function scentLines(r: ScentLint): string[] {
  const out: string[] = [];
  if (r.key && r.weak) out.push(`weak scent: "${r.key.label}" scores ${r.key.scent.toFixed(2)} against the goal (below ${WEAK_SCENT}, and below half the page's best label)`);
  if (!r.key && r.competitors.length) {
    out.push(`would draw a skimmer (no key element to compare): ${r.competitors.slice(0, 3).map((c) => `"${c.label}" ${c.scent.toFixed(2)}`).join(', ')}`);
    return out;
  }
  for (const c of r.competitors) {
    const why = [c.before ? 'read before it' : '', c.above ? 'scores above it' : ''].filter(Boolean).join(' and ');
    out.push(`competing link: "${c.label}" ${c.scent.toFixed(2)}${r.key ? `, ${why}; "${r.key.label}" ${r.key.scent.toFixed(2)}` : ''}`);
  }
  for (const h of r.headings) {
    const why = [h.before ? 'read before' : '', h.above ? 'scores above' : ''].filter(Boolean).join(' and ');
    out.push(`competing heading: "${h.label}" ${h.scent.toFixed(2)}, ${why} ${r.keyHeading ? `"${r.keyHeading.label}" ${r.keyHeading.scent.toFixed(2)}, over "${r.key!.label}"` : `"${r.key!.label}", which has no heading`}`);
  }
  return out;
}
