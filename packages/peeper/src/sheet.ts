// Component sheets: keyboard, focus and fit checks for every component on one page, without a model.
// A sheet marks its components: data-component="slider", and data-state="disabled" for each state shown. Without marks,
// each control is its own component, named by its role and label.
import { AxeBuilder } from '@axe-core/playwright';
import type { Page } from 'playwright';
import { checkFocus } from './focus.ts';
import { extractDesignFacts } from './review/facts.ts';
import { lintDesign } from './review/lint.ts';

export type SheetCheck = 'focus' | 'tab' | 'menu' | 'slider' | 'name' | 'lint' | 'overflow' | 'grid';
export interface SheetFinding { check: SheetCheck; component: string; detail: string; viewport?: string }
export interface SheetResult { url: string; marked: boolean; components: string[]; findings: SheetFinding[]; ran: Partial<Record<SheetCheck, number>> }
export interface SheetOptions {
  sizes?: { width: number; height: number }[];   // default 640 × 400
  line?: number;                                  // the grid's line in px
}

// Runs in the page. Kept as a string so tsx's helpers never reach the page.
const COMPONENT_OF = `(el) => {
  const c = el.closest('[data-component]');
  if (c) return c.getAttribute('data-component') + (c.getAttribute('data-state') ? ' (' + c.getAttribute('data-state') + ')' : '');
  const role = el.getAttribute('role') || ({ A: 'link', BUTTON: 'button', SELECT: 'select', TEXTAREA: 'text field', INPUT: el.type === 'range' ? 'slider' : el.type === 'checkbox' ? 'checkbox' : 'field' })[el.tagName] || el.tagName.toLowerCase();
  const label = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
  return role + (label ? ' "' + label + '"' : '');
}`;
const TABBABLE = 'a[href], button, input, select, textarea, summary, [tabindex]';

async function componentOf(page: Page, selector: string): Promise<string> {
  return page.evaluate(([sel, fn]) => { const el = document.querySelector(sel); return el ? (0, eval)(fn)(el) : sel; }, [selector, COMPONENT_OF] as const);
}

export async function checkSheet(page: Page, o: SheetOptions = {}): Promise<SheetResult> {
  await page.evaluate('globalThis.__name ??= (f) => f');
  const url = page.url();
  const findings: SheetFinding[] = [];
  const ran: SheetResult['ran'] = {};
  const marked = await page.evaluate(() => !!document.querySelector('[data-component]'));
  const components = await page.evaluate(([fn, sel]) => {
    const of = (0, eval)(fn);
    const els = document.querySelector('[data-component]') ? [...document.querySelectorAll('[data-component]')]
      : [...document.querySelectorAll(sel)].filter((e) => (e as HTMLElement).tabIndex >= -1 && e.getClientRects().length);
    return [...new Set(els.map((e) => of(e)))];
  }, [COMPONENT_OF, TABBABLE] as const);

  const focus = await checkFocus(page);
  ran.focus = focus.stops.length;
  for (const m of focus.stops.filter((x) => !x.visible || x.strong === false)) {
    const comp = m.index ? await componentOf(page, `[data-homunc-stop="${m.index}"]`) : m.label;
    findings.push({ check: 'focus', component: comp, detail: m.visible ? `its focus shows only as ${m.why}; easy to miss (the bar: 2 px at 3:1)` : `no focus style shows on ${m.selector}` });
  }
  const unreached = await page.evaluate(([fn, sel]) => {
    const of = (0, eval)(fn);
    const tabbable = [...document.querySelectorAll<HTMLElement>(sel)].filter((e) => e.tabIndex >= 0 && !(e as HTMLButtonElement).disabled
      && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[inert], [aria-hidden="true"]'));
    // reached: it, or something in it (a widget may hand focus to an item, as Radix's menubar does)
    return tabbable.filter((e) => !e.hasAttribute('data-homunc-stop') && !e.querySelector('[data-homunc-stop]')).map((e) => of(e));
  }, [COMPONENT_OF, TABBABLE] as const);
  ran.tab = focus.stops.length + unreached.length;
  for (const u of unreached) findings.push({ check: 'tab', component: u, detail: 'Tab never reaches it' + (focus.stops.length < 3 ? '' : ' (the walk went round, or was held, before it)') });

  const triggers = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[aria-haspopup]:not([aria-haspopup="false"])')]
    .filter((e) => e.getClientRects().length > 0 && !(e as HTMLButtonElement).disabled).slice(0, 30)
    .map((e, i) => { e.setAttribute('data-homunc-trigger', String(i)); return i; }));
  ran.menu = 0;
  const openMenu = () => page.evaluate(() => [...document.querySelectorAll('[role="menu"], [role="listbox"]')].find((m) => m.getClientRects().length > 0) ? true : false);
  for (const i of triggers) {
    const t = page.locator(`[data-homunc-trigger="${i}"]`).first();
    const comp = await componentOf(page, `[data-homunc-trigger="${i}"]`);
    if (await openMenu()) { await page.keyboard.press('Escape'); await page.waitForTimeout(100); }
    await t.focus().catch(() => {});
    await page.keyboard.press('Enter'); await page.waitForTimeout(200);
    if (!await openMenu()) { await page.keyboard.press('ArrowDown'); await page.waitForTimeout(200); }
    if (!await openMenu()) continue;
    ran.menu++;
    await page.keyboard.press('Tab'); await page.waitForTimeout(200);
    const held = await page.evaluate(() => { const m = [...document.querySelectorAll('[role="menu"], [role="listbox"]')].find((x) => x.getClientRects().length > 0); return !!m && !!document.activeElement && m.contains(document.activeElement); });
    if (held) findings.push({ check: 'menu', component: comp, detail: 'Tab in its open menu stays in the menu' });
    if (await openMenu()) { await page.keyboard.press('Escape'); await page.waitForTimeout(150); }
    await t.focus().catch(() => {});
    await page.keyboard.press('Enter'); await page.waitForTimeout(200);
    if (!await openMenu()) { await page.keyboard.press('ArrowDown'); await page.waitForTimeout(200); }
    if (await openMenu()) {
      await page.keyboard.press('Escape'); await page.waitForTimeout(200);
      const r = await page.evaluate((i) => { const t = document.querySelector(`[data-homunc-trigger="${i}"]`); return { open: [...document.querySelectorAll('[role="menu"], [role="listbox"]')].some((m) => m.getClientRects().length > 0), back: !!t && !!document.activeElement && (t === document.activeElement || t.contains(document.activeElement)) }; }, i);
      if (r.open) findings.push({ check: 'menu', component: comp, detail: 'Escape leaves its menu open' });
      else if (!r.back) findings.push({ check: 'menu', component: comp, detail: 'Escape closes its menu, but focus doesn\'t go back to its button' });
    }
  }

  // Sliders: an arrow moves it at least 1 % of its range, the value it shows changes, and Shift moves it further.
  const sliders = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[role="slider"], input[type="range"]')]
    .filter((e) => e.getClientRects().length > 0 && !(e as HTMLInputElement).disabled && e.getAttribute('aria-disabled') !== 'true').slice(0, 40)
    .map((e, i) => { e.setAttribute('data-homunc-slider', String(i)); return i; }));
  ran.slider = sliders.length;
  const read = (i: number) => page.evaluate((i) => {
    const e = document.querySelector(`[data-homunc-slider="${i}"]`) as HTMLElement;
    const num = (a: string | null) => (a === null || a === '' ? NaN : Number(a));
    const native = e instanceof HTMLInputElement;
    const v = native ? Number((e as HTMLInputElement).value) : num(e.getAttribute('aria-valuenow'));
    const lo = native ? num((e as HTMLInputElement).min || '0') : num(e.getAttribute('aria-valuemin')), hi = native ? num((e as HTMLInputElement).max || '100') : num(e.getAttribute('aria-valuemax'));
    return { v, lo, hi, shown: e.getAttribute('aria-valuetext') ?? (native ? (e as HTMLInputElement).value : e.getAttribute('aria-valuenow') ?? ''), focused: document.activeElement === e };
  }, i);
  for (const i of sliders) {
    const comp = await componentOf(page, `[data-homunc-slider="${i}"]`);
    await page.locator(`[data-homunc-slider="${i}"]`).first().focus().catch(() => {});
    const a = await read(i);
    if (!a.focused) { findings.push({ check: 'slider', component: comp, detail: 'it takes no keyboard focus' }); continue; }
    const span = a.hi - a.lo;
    const up = !(a.v >= a.hi - span * 0.15);
    const key = up ? 'ArrowRight' : 'ArrowLeft';
    await page.keyboard.press(key); await page.waitForTimeout(150);
    const b = await read(i);
    const step = Math.abs(b.v - a.v);
    if (!(step > 0)) findings.push({ check: 'slider', component: comp, detail: `${key} doesn't move it` });
    else {
      if (Number.isFinite(span) && span > 0 && step < span * 0.01 - 1e-9) findings.push({ check: 'slider', component: comp, detail: `${key} moves it ${+(100 * step / span).toFixed(2)} % of its range, under 1 %` });
      if (b.shown === a.shown) findings.push({ check: 'slider', component: comp, detail: `${key} moves it, but what it shows ("${a.shown}") doesn't change` });
      // A larger step: Shift with the arrow (a pro tool's way) or Page Up / Down (the ARIA slider's, and a range
      // input's).
      const further = async (k: string) => { const p0 = await read(i); await page.keyboard.press(k); await page.waitForTimeout(150); const p1 = await read(i);
        return Math.abs(p1.v - p0.v) > step + 1e-9 || (up ? p1.v >= p1.hi : p1.v <= p1.lo); };
      if (!await further(`Shift+${key}`) && !await further(up ? 'PageUp' : 'PageDown'))
        findings.push({ check: 'slider', component: comp, detail: `neither Shift+${key} nor ${up ? 'Page Up' : 'Page Down'} moves it further than ${key}` });
    }
  }

  const names = await new AxeBuilder({ page }).withRules(['button-name', 'link-name', 'select-name', 'label', 'image-alt', 'input-button-name',
    'aria-input-field-name', 'aria-command-name', 'aria-toggle-field-name', 'aria-progressbar-name']).analyze();
  ran.name = names.passes.reduce((n, r) => n + r.nodes.length, 0) + names.violations.reduce((n, r) => n + r.nodes.length, 0);
  for (const r of names.violations) for (const n of r.nodes) {
    findings.push({ check: 'name', component: await componentOf(page, String(n.target.at(-1))).catch(() => String(n.target.at(-1))), detail: `no accessible name (${r.id})` });
  }

  const original = page.viewportSize();
  ran.overflow = 0; ran.lint = 0;
  for (const size of o.sizes ?? [{ width: 640, height: 400 }]) {
    await page.setViewportSize(size); await page.waitForTimeout(300);
    const vp = `${size.width} × ${size.height}`;
    const over = await page.evaluate(([fn, sel]) => {
      const of = (0, eval)(fn);
      const roots = document.querySelector('[data-component]') ? [...document.querySelectorAll<HTMLElement>('[data-component]')]
        : [...document.querySelectorAll<HTMLElement>(sel)].filter((e) => e.getClientRects().length > 0);
      const out: { comp: string; by: number }[] = [];
      for (const r of roots) {
        const box = r.getBoundingClientRect();
        if (!box.width || !box.height) continue;
        let by = Math.max(0, r.scrollWidth - r.clientWidth);
        const walker = document.createTreeWalker(r, NodeFilter.SHOW_TEXT);
        for (let t = walker.nextNode(); t; t = walker.nextNode()) {
          if (!t.textContent?.trim() || !t.parentElement) continue;
          let holder: Element = t.parentElement;
          while (holder !== r && holder.parentElement && getComputedStyle(holder).display.startsWith('inline')) holder = holder.parentElement;
          const hb = holder.getBoundingClientRect();
          const range = document.createRange(); range.selectNodeContents(t);
          for (const q of range.getClientRects()) by = Math.max(by, q.right - hb.right, hb.left - q.left, q.right - box.right, box.left - q.left);
        }
        if (by > 1) out.push({ comp: of(r), by: Math.round(by) });
      }
      return { checked: roots.length, out };
    }, [COMPONENT_OF, TABBABLE] as const);
    ran.overflow += over.checked;
    for (const x of over.out) findings.push({ check: 'overflow', component: x.comp, detail: `its content runs ${x.by} px past its box`, viewport: vp });
    const lint = lintDesign(await extractDesignFacts(page));
    ran.lint += lint.length;
    for (const r of lint.filter((x) => !x.ok && !x.skipped)) findings.push({ check: 'lint', component: 'the page', detail: `${r.rule}: ${r.message}${r.evidence.length ? ` (${r.evidence.slice(0, 3).join('; ')})` : ''}`, viewport: vp });
  }
  if (original) await page.setViewportSize(original);

  // Each marked component a whole number of lines tall, the space after it included.
  if (o.line && marked) {
    const off = await page.evaluate(([fn, line]) => {
      const of = (0, eval)(fn);
      return [...document.querySelectorAll<HTMLElement>('[data-component]')].map((e) => {
        const h = e.getBoundingClientRect().height + parseFloat(getComputedStyle(e).marginBottom || '0');
        const lines = h / (line as number);
        return { comp: of(e), h: Math.round(h * 10) / 10, off: Math.abs(lines - Math.round(lines)) * (line as number) };
      }).filter((x) => x.h > 0);
    }, [COMPONENT_OF, o.line] as const);
    ran.grid = off.length;
    for (const x of off.filter((x) => x.off > 0.5)) findings.push({ check: 'grid', component: x.comp, detail: `${x.h} px with the space after it: not a whole number of ${o.line} px lines` });
  }

  await page.evaluate(() => document.querySelectorAll('[data-homunc-stop], [data-homunc-trigger], [data-homunc-slider]')
    .forEach((e) => { e.removeAttribute('data-homunc-stop'); e.removeAttribute('data-homunc-trigger'); e.removeAttribute('data-homunc-slider'); }));
  return { url, marked, components, findings, ran };
}

export function sheetReport(r: SheetResult): string {
  const L = [`${r.url}: ${r.components.length} components${r.marked ? '' : ' (no data-component marks: each control is its own)'}`];
  const checks: [SheetCheck, string][] = [['focus', 'focus shows'], ['tab', 'Tab reaches it'], ['menu', 'menus let go'], ['slider', 'slider steps'],
    ['name', 'names'], ['overflow', 'fits its box'], ['lint', 'design lint'], ['grid', 'on the grid']];
  for (const [c, what] of checks) {
    if (r.ran[c] === undefined) continue;
    const fs = r.findings.filter((f) => f.check === c);
    L.push(`  ${fs.length ? 'FAIL' : 'ok  '} ${what}: ${fs.length ? `${fs.length} found` : `${r.ran[c]} checked`}`);
    for (const f of fs.slice(0, 25)) L.push(`         ${f.component}: ${f.detail}${f.viewport ? ` (at ${f.viewport})` : ''}`);
    if (fs.length > 25) L.push(`         and ${fs.length - 25} more`);
  }
  return L.join('\n');
}
