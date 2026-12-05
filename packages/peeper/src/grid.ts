// Grid alignment on a rendered page: every text block's first baseline at the body text's remainder modulo the baseline
// unit, and every block's left edge on a column start.
// Baselines are measured from <main>'s top. With `fine` and `bodyPx`, sizes other than the body's may sit on any step
// of the fine grid (a quarter line).
import type { Page } from 'playwright';

export interface GridMiss { what: 'baseline' | 'column'; selector: string; text: string; offBy: number }

export async function checkGrid(page: Page, o: { baseline: number; columns: number; gutter: number; root?: string; exclude?: string; phase?: number; fine?: number; bodyPx?: number; tolerance?: number; fineOk?: string }): Promise<{ misses: GridMiss[]; baselines: number; blocks: number; phase: number }> {
  // tsx compiles with keepNames, which wraps named functions in a __name helper the page doesn't have.
  await page.evaluate('globalThis.__name ??= (f) => f');
  return page.evaluate(({ baseline, columns, gutter, root, exclude, phase: given, fine, bodyPx, tolerance, fineOk }) => {
    const main = document.querySelector(root ?? 'main') as HTMLElement;
    const r = main.getBoundingClientRect();
    const skip = (el: Element) => !!(exclude && el.closest(exclude)) || !!el.closest('option, optgroup') || getComputedStyle(el).position === 'absolute';
    const path = (el: Element) => { const parts: string[] = []; for (let e: Element | null = el; e && e !== main && parts.length < 3; e = e.parentElement) parts.unshift(e.tagName.toLowerCase() + (e.classList.length ? `.${[...e.classList].join('.')}` : '')); return parts.join(' > '); };
    // Text reached through inline elements only (a <strong> in a line) belongs to the block holding the line.
    const firstText = (el: Element): Text | undefined => {
      for (const n of el.childNodes) {
        if (n.nodeType === 3 && n.textContent!.trim()) return n as Text;
        if (n.nodeType === 1 && getComputedStyle(n as Element).display === 'inline') { const t = firstText(n as Element); if (t) return t; }
      }
      return undefined;
    };
    const holders = [...main.querySelectorAll<HTMLElement>('*')].filter((el) => !skip(el) && getComputedStyle(el).display !== 'inline' && firstText(el));
    // First baseline: the first character's box minus the font's descent, from the browser's font metrics. An inserted
    // marker would become a flex item (in a button) and be centred instead of sitting on the baseline.
    const ctx = document.createElement('canvas').getContext('2d')!;
    const found: { el: HTMLElement; y: number; px: number; text?: string }[] = [];
    for (const el of holders) {
      const first = firstText(el)!;
      const i = first.textContent!.search(/\S/);
      const range = document.createRange(); range.setStart(first, i); range.setEnd(first, i + 1);
      const box = range.getBoundingClientRect();
      const cs = getComputedStyle(first.parentElement!);
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const descent = ctx.measureText(first.textContent!.slice(i, i + 1)).fontBoundingBoxDescent;
      found.push({ el, y: box.bottom - descent - r.top, px: parseFloat(cs.fontSize) });
    }
    // A field's value has no text node to measure. The browser centres its font's content area in the field's content
    // box: within half a pixel of the drawn text in Chromium.
    for (const el of main.querySelectorAll<HTMLInputElement | HTMLSelectElement>('select, input:not([type=checkbox], [type=radio], [type=range], [type=hidden], [type=color], [type=file])')) {
      if (skip(el)) continue;
      const text = el instanceof HTMLSelectElement ? el.selectedOptions[0]?.textContent ?? '' : el.value || el.placeholder;
      const b = el.getBoundingClientRect();
      if (!text.trim() || !b.height) continue;
      const cs = getComputedStyle(el);
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const m = ctx.measureText(text.trim());
      const px = (k: string) => parseFloat(cs.getPropertyValue(k)) || 0;
      const top = b.top + px('border-top-width') + px('padding-top');
      const inner = b.height - px('border-top-width') - px('padding-top') - px('padding-bottom') - px('border-bottom-width');
      found.push({ el: el as HTMLElement, y: top + (inner - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 + m.fontBoundingBoxAscent - r.top, px: parseFloat(cs.fontSize), text: text.trim() });
    }
    // The page's phase: the most common remainder (to 0.5 px).
    const rem = (y: number) => ((y % baseline) + baseline) % baseline;
    const counts = new Map<number, number>();
    for (const f of found) { const k = Math.round(rem(f.y) * 2) / 2; counts.set(k, (counts.get(k) ?? 0) + 1); }
    const body = found.find((f) => f.el.matches(':scope > p'.replace(':scope', root ?? 'main')));
    const phase = given ?? (body ? Math.round(rem(body.y) * 2) / 2 : [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0);
    const misses: { what: 'baseline' | 'column'; selector: string; text: string; offBy: number }[] = [];
    for (const f of found) {
      const d0 = Math.abs(rem(f.y) - phase);
      let d = Math.min(d0, baseline - d0);
      // Off-body sizes may sit on any step of the fine grid, as may anything matching `fineOk` (a field's label lifted
      // a quarter line off its field).
      if (fine && bodyPx && (Math.abs(f.px - bodyPx) > 0.5 || (fineOk && f.el.matches(fineOk)))) { const q = ((f.y - phase) % fine + fine) % fine; d = Math.min(q, fine - q); }
      if (d > (tolerance ?? 0.75)) misses.push({ what: 'baseline', selector: path(f.el), text: (f.text ?? f.el.textContent ?? '').trim().slice(0, 30), offBy: Math.round(d * 10) / 10 });
    }
    const colWidth = (r.width - gutter * (columns - 1)) / columns;
    const starts = Array.from({ length: columns }, (_, i) => i * (colWidth + gutter));
    let blocks = 0;
    for (const el of main.querySelectorAll(':scope > *, :scope > section > ul > li > *:first-child, :scope > .row > *:first-child, :scope > nav > *:first-child')) {
      const b = el.getBoundingClientRect();
      if (!b.width || skip(el)) continue;
      // A block with padding is judged by its content's left edge (a field bled into the gutter).
      const pad = parseFloat(getComputedStyle(el).paddingLeft) || 0;
      const x0 = b.left - r.left, x = x0 + pad;
      blocks++;
      const d = Math.min(...starts.map((s) => Math.min(Math.abs(x0 - s), Math.abs(x - s))));
      if (d > 0.75) misses.push({ what: 'column', selector: path(el), text: (el.textContent ?? '').trim().slice(0, 30), offBy: Math.round(d * 10) / 10 });
    }
    return { misses, baselines: found.length, blocks, phase };
  }, { fine: undefined, bodyPx: undefined, tolerance: undefined, fineOk: undefined, ...o });
}
