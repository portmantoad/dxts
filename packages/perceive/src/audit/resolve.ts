// Matches by largest box overlap: extracted text elements carry the union of their words' boxes, so exact box matches
// fail.
import type { Page } from 'playwright';
import type { PageExtract } from '../perceive/extract.ts';

export async function resolveSelectors(page: Page, extract: PageExtract, selectors: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const sel of selectors) {
    if (extract.elements.some((e) => e.selector === sel)) { out.push(sel); continue; }
    const r = await page.$eval(sel, (n) => { const b = n.getBoundingClientRect(); return { x: b.left + scrollX, y: b.top + scrollY, w: b.width, h: b.height }; }).catch(() => null);
    if (!r) { out.push(sel); continue; }
    let best = sel, bestOverlap = 0;
    for (const e of extract.elements) {
      const w = Math.min(r.x + r.w, e.box.x + e.box.width) - Math.max(r.x, e.box.x);
      const h = Math.min(r.y + r.h, e.box.y + e.box.height) - Math.max(r.y, e.box.y);
      const overlap = w > 0 && h > 0 ? (w * h) / (e.box.width * e.box.height) : 0;   // share of the element inside it
      if (overlap > bestOverlap) { bestOverlap = overlap; best = e.selector; }
    }
    out.push(best);
  }
  return out;
}
