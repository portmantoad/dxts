// Draws a scanpath over a page screenshot: numbered fixations joined in order, each with a ring showing how far body
// text is legible around it.
import type { Page } from 'playwright';

export interface DrawnFixation { x: number; y: number; reason: string; newlyLegible: string[] }

export async function drawScanpath(page: Page, fixations: DrawnFixation[], ringPx: number, path: string): Promise<void> {
  await page.evaluate('globalThis.__name ??= (f) => f');       // see extractPage
  await page.evaluate(([fx, ring]) => {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const w = document.documentElement.scrollWidth, h = document.documentElement.scrollHeight;
    svg.setAttribute('width', String(w)); svg.setAttribute('height', String(h));
    svg.setAttribute('style', 'position:absolute;left:0;top:0;pointer-events:none;z-index:2147483647');
    const add = (tag: string, attrs: Record<string, string | number>, text?: string) => {
      const el = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      if (text) el.textContent = text;
      svg.appendChild(el);
    };
    add('polyline', { points: fx.map((f) => `${f.x},${f.y}`).join(' '), fill: 'none', stroke: '#e0302a', 'stroke-width': 1.5, 'stroke-opacity': 0.6 });
    fx.forEach((f, i) => {
      add('circle', { cx: f.x, cy: f.y, r: ring, fill: '#e0302a', 'fill-opacity': 0.08, stroke: '#e0302a', 'stroke-opacity': 0.35 });
      add('circle', { cx: f.x, cy: f.y, r: 9, fill: f.reason === 'gist' ? '#555' : f.reason === 'habit' ? '#7a3ce0' : '#e0302a' });
      add('text', { x: f.x, y: f.y + 4, 'text-anchor': 'middle', 'font-size': 11, 'font-family': 'Arial', fill: '#fff', 'font-weight': 700 }, String(i + 1));
    });
    document.body.appendChild(svg);
  }, [fixations, ringPx] as const);
  await page.screenshot({ path });
}
