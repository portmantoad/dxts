// Visible focus (WCAG 2.4.7), checked by pressing Tab through the page.
import type { Page } from 'playwright';

// visible: anything changes on focus (WCAG 2.4.7).
// strong, after WCAG 2.4.13: an outline or shadow ring at least 2 px thick at 3:1 against what is behind it, or a
// background that changes by 3:1.
// The browser's default ring (outline: auto, 1 px) is visible but not strong: on dark panels it is near-black on
// near-black.
export interface FocusStop { selector: string; label: string; visible: boolean; strong?: boolean; why?: string; index?: number }

export async function checkFocus(page: Page, o: { maxStops?: number } = {}): Promise<{ stops: FocusStop[]; missing: FocusStop[] }> {
  // tsx compiles with keepNames, which wraps named functions in a __name helper the page doesn't have.
  await page.evaluate('globalThis.__name ??= (f) => f');
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur(); (window as any).__focusSeen = new Set();
    document.querySelectorAll('[data-homunc-stop]').forEach((e) => e.removeAttribute('data-homunc-stop'));
  });
  const stops: FocusStop[] = [];
  for (let i = 0; i < (o.maxStops ?? 200); i++) {
    await page.keyboard.press('Tab');
    const r = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const seen = (window as any).__focusSeen as Set<Element>;
      if (seen.has(el)) return 'again';
      seen.add(el);
      el.setAttribute('data-homunc-stop', String(seen.size));
      const look = () => [el, ...[...el.querySelectorAll('*')].slice(0, 20)].map((x) => {
        const cs = getComputedStyle(x);
        return [cs.outlineStyle === 'none' ? '' : `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}`, cs.boxShadow, cs.backgroundColor, cs.color].join('|');
      }).join('/');
      const cs = getComputedStyle(el);
      const ring = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
      const focused = look();
      const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
      const lum = (c: string) => { const [r = 0, g = 0, b = 0] = rgb(c).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ratio = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const opaque = (c: string) => { const v = rgb(c); return v.length >= 3 && (v.length < 4 || v[3]! > 0.5); };
      const behind = (x: Element) => { for (let p: Element | null = x.parentElement; p; p = p.parentElement) { const b = getComputedStyle(p).backgroundColor; if (opaque(b)) return b; } return 'rgb(255, 255, 255)'; };
      const parts = [el, ...[...el.querySelectorAll('*')].slice(0, 20)];
      const style = (x: Element) => { const c = getComputedStyle(x); return { os: c.outlineStyle, ow: parseFloat(c.outlineWidth) || 0, oc: c.outlineColor, sh: c.boxShadow, bg: c.backgroundColor, own: x }; };
      const on = parts.map(style);
      el.blur(); const blurred = look(); const off = parts.map(style); el.focus({ focusVisible: true } as FocusOptions);
      let strong = false, why = 'nothing changes';
      for (let i = 0; i < on.length && !strong; i++) {
        const a = on[i]!, b = off[i]!, bg = behind(a.own);
        if (a.os !== 'none' && a.ow > 0 && (a.os !== b.os || a.ow !== b.ow || a.oc !== b.oc)) {
          // The browser's ring (auto) draws thicker than its computed width, near-black with a thin light edge: lost on
          // a dark page, so its near-black is tested.
          const r = ratio(a.os === 'auto' ? 'rgb(16, 16, 16)' : a.oc, bg);
          if (r >= 3 && (a.os === 'auto' || a.ow >= 2)) strong = true;
          else why = a.os === 'auto' ? `the browser's default ring, ${r.toFixed(1)}:1 against what is behind it`
            : `a ${a.ow} px outline at ${r.toFixed(1)}:1 against what is behind it`;
        }
        if (!strong && a.sh !== b.sh && a.sh !== 'none') {
          // Thickness: its spread, half its blur, or an offset (an underline).
          const sh = a.sh.split(/,(?![^(]*\))/).find((x) => !b.sh.includes(x.trim())) ?? a.sh;
          const col = sh.match(/rgba?\([^)]*\)/)?.[0] ?? 'rgb(0, 0, 0)';
          const lens = (sh.replace(/rgba?\([^)]*\)/, '').match(/-?[\d.]+px/g) ?? []).map(parseFloat);
          const width = Math.max(lens[3] ?? 0, (lens[2] ?? 0) / 2, Math.abs(lens[0] ?? 0), Math.abs(lens[1] ?? 0));
          const r = ratio(col, sh.includes('inset') ? a.bg : bg);
          if (width >= 2 && r >= 3) strong = true; else why = `a ${width} px shadow ring at ${r.toFixed(1)}:1`;
        }
        if (!strong && a.bg !== b.bg && opaque(a.bg)) {
          const r = ratio(a.bg, opaque(b.bg) ? b.bg : bg);
          if (r >= 3) strong = true; else why = `a background change of ${r.toFixed(1)}:1`;
        }
      }
      const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : '';
      const role = el.getAttribute('role');
      return { index: seen.size, selector: `${el.tagName.toLowerCase()}${cls}${role ? `[role=${role}]` : ''}`, label: (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40), visible: ring || focused !== blurred,
        strong, ...(strong ? {} : { why }) };
    });
    if (r === 'again') break;
    if (r) stops.push(r);
  }
  return { stops, missing: stops.filter((s) => !s.visible) };
}
