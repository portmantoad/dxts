// Design facts: what a page measurably uses.
// Lint reads only these, and the reviewer may cite only these.
import type { Page } from 'playwright';
import { contrastRatio, parseColor } from '@dxts/core/contrast.ts';
import { extractPage, type PageExtract, type PerceivedElement } from '@dxts/perceive/perceive/extract.ts';

export interface Count<T> { value: T; count: number; samples: string[] }

export interface ContrastPair {
  color: string;
  background: string;
  ratio: number;
  sizePx: number;
  weight: number;
  large: boolean;                  // WCAG large text: 24 px, or 18.66 px at weight 700 or more
  count: number;
  samples: string[];
}

export interface ButtonStyle {
  selector: string;
  text: string;
  group: string;
  signature: string;
  opens: boolean;
  filled: boolean;
  submit: boolean;
}

export interface DesignFacts {
  url: string;
  viewport: { width: number; height: number };
  fontSizes: Count<number>[];      // px, by element count, largest first
  fontWeights: Count<number>[];
  textColours: Count<string>[];
  fillColours: Count<string>[];
  borderColours: Count<string>[];
  spacing: Count<number>[];        // px
  leftEdges: Count<number>[];      // px, rounded
  contrastPairs: ContrastPair[];
  cssVariables: Record<string, string>;
  buttons: ButtonStyle[];
  text: Pick<PerceivedElement, 'id' | 'selector' | 'kind' | 'role' | 'headingLevel' | 'text' | 'box' | 'font' | 'color' | 'background'>[];
}

interface ExtraFacts {
  spacing: number[];
  fills: string[];
  borders: string[];
  cssVariables: Record<string, string>;
  buttons: Omit<ButtonStyle, 'text'>[];
}

// Runs in the page: self-contained.
export function extraFactsInPage(): ExtraFacts {
  const visible = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    && el.getBoundingClientRect().width > 1 && el.getBoundingClientRect().height > 1;
  const opaque = (c: string) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return false; const p = m[1]!.split(/[\s,/]+/); return p.length < 4 || parseFloat(p[3]!) >= 1; };
  const effectiveBg = (el: Element | null): string => {
    for (let n = el; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (opaque(c)) return c; }
    return 'rgb(255, 255, 255)';
  };
  const selectorOf = (el: Element): string => {
    if (el.id && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) return `#${CSS.escape(el.id)}`;
    const parts: string[] = [];
    for (let n: Element | null = el; n && n !== document.documentElement; n = n.parentElement) {
      if (n.id && document.querySelectorAll(`#${CSS.escape(n.id)}`).length === 1) { parts.unshift(`#${CSS.escape(n.id)}`); break; }
      const same = n.parentElement ? [...n.parentElement.children].filter((c) => c.tagName === n!.tagName) : [];
      parts.unshift(same.length > 1 ? `${n.tagName.toLowerCase()}:nth-of-type(${same.indexOf(n) + 1})` : n.tagName.toLowerCase());
    }
    return parts.join(' > ');
  };

  const spacing: number[] = [], fills: string[] = [], borders: string[] = [];
  const buttons: Omit<ButtonStyle, 'text'>[] = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('script, style, template, noscript, svg') && el.tagName.toLowerCase() !== 'svg') continue;
    if (!visible(el)) continue;
    const s = getComputedStyle(el);
    // Equal side margins that fill the parent's spare width are centring (margin: auto), not spacing.
    const ml = parseFloat(s.marginLeft), mr = parseFloat(s.marginRight);
    const ps = el.parentElement ? getComputedStyle(el.parentElement) : null;
    const spare = el.parentElement && ps
      ? el.parentElement.clientWidth - parseFloat(ps.paddingLeft) - parseFloat(ps.paddingRight) - el.getBoundingClientRect().width : 0;
    const centred = ml > 0 && Math.abs(ml - mr) < 1 && Math.abs(spare - ml - mr) < 2;
    for (const p of ['marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'] as const) {
      if (centred && (p === 'marginLeft' || p === 'marginRight')) continue;
      const v = parseFloat(s[p]);
      if (v > 0) spacing.push(Math.round(v * 2) / 2);
    }
    if (s.display.includes('flex') || s.display.includes('grid')) {
      for (const g of [s.rowGap, s.columnGap]) { const v = parseFloat(g); if (v > 0) spacing.push(Math.round(v * 2) / 2); }
    }
    if (opaque(s.backgroundColor) && el.parentElement && s.backgroundColor !== effectiveBg(el.parentElement)) fills.push(s.backgroundColor);
    for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
      if (parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== 'none') borders.push(s[`border${side}Color`]);
    }
    const tag = el.tagName.toLowerCase();
    // A choice, tab or menu item isn't an action, even as a <button>: its group has no primary. Nor does a toolbar
    // (WAI-ARIA).
    const role = el.getAttribute('role');
    const isButton = (role && role !== 'button') || el.closest('[role=toolbar]') ? false : tag === 'button' || role === 'button'
      || (tag === 'input' && ['button', 'submit', 'reset'].includes((el as HTMLInputElement).type))
      || (tag === 'a' && /\bbutton\b/.test(el.className));
    if (isButton) {
      const group = el.closest('form, section, dialog, [role=dialog], .actions') ?? el.parentElement!;
      const fill = opaque(s.backgroundColor) && s.backgroundColor !== effectiveBg(el.parentElement);
      const submit = (tag === 'button' && ((el as HTMLButtonElement).type || 'submit') === 'submit' && !!el.closest('form'))
        || (tag === 'input' && (el as HTMLInputElement).type === 'submit');
      const opens = el.hasAttribute('aria-expanded') || el.hasAttribute('aria-haspopup');
      buttons.push({ selector: selectorOf(el), group: selectorOf(group), filled: fill, submit, opens,
        signature: [s.backgroundColor, s.color, `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`, s.boxShadow, s.fontWeight].join(' | ') });
    }
  }

  const cssVariables: Record<string, string> = {};
  const root = getComputedStyle(document.documentElement);
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }                     // cross-origin sheets can't be read
    for (const rule of rules) {
      if (!(rule instanceof CSSStyleRule) || !/(^|,)\s*(:root|html)\s*(,|$)/.test(rule.selectorText)) continue;
      for (const name of rule.style) if (name.startsWith('--')) cssVariables[name] = root.getPropertyValue(name).trim();
    }
  }
  return { spacing, fills, borders, cssVariables, buttons };
}

function counts<T>(items: { value: T; sample: string }[]): Count<T>[] {
  const m = new Map<T, Count<T>>();
  for (const { value, sample } of items) {
    const c = m.get(value) ?? { value, count: 0, samples: [] };
    c.count++;
    if (c.samples.length < 3 && sample && !c.samples.includes(sample)) c.samples.push(sample);
    m.set(value, c);
  }
  return [...m.values()];
}

const short = (t: string) => (t.length > 40 ? `${t.slice(0, 37)}...` : t);

export function factsFrom(extract: PageExtract, extra: ExtraFacts): DesignFacts {
  const text = extract.elements.filter((e) => e.words.length > 0);
  const pairs = new Map<string, ContrastPair>();
  // WCAG 1.4.3: an inactive control's text has no contrast requirement
  for (const e of text.filter((x) => !x.disabled)) {
    const key = `${e.color}|${e.background}|${e.font.sizePx}|${e.font.weight}`;
    const ratio = contrastRatio(parseColor(e.color).rgb, parseColor(e.background).rgb);
    const p = pairs.get(key) ?? { color: e.color, background: e.background, ratio, sizePx: e.font.sizePx, weight: e.font.weight,
      large: e.font.sizePx >= 24 || (e.font.sizePx >= 18.66 && e.font.weight >= 700), count: 0, samples: [] };
    p.count++;
    if (p.samples.length < 3) p.samples.push(short(e.text));
    pairs.set(key, p);
  }
  const textById = new Map(extract.elements.map((e) => [e.selector, e.text]));
  return {
    url: extract.url,
    viewport: extract.viewport,
    fontSizes: counts(text.map((e) => ({ value: e.font.sizePx, sample: short(e.text) }))).sort((a, b) => b.value - a.value),
    fontWeights: counts(text.map((e) => ({ value: e.font.weight, sample: short(e.text) }))).sort((a, b) => b.value - a.value),
    textColours: counts(text.map((e) => ({ value: e.color, sample: short(e.text) }))).sort((a, b) => b.count - a.count),
    fillColours: counts(extra.fills.map((c) => ({ value: c, sample: '' }))).sort((a, b) => b.count - a.count),
    borderColours: counts(extra.borders.map((c) => ({ value: c, sample: '' }))).sort((a, b) => b.count - a.count),
    spacing: counts(extra.spacing.map((v) => ({ value: v, sample: '' }))).sort((a, b) => a.value - b.value),
    leftEdges: counts(text.map((e) => ({ value: Math.round(e.box.x), sample: short(e.text) }))).sort((a, b) => a.value - b.value),
    contrastPairs: [...pairs.values()].sort((a, b) => a.ratio - b.ratio),
    cssVariables: extra.cssVariables,
    buttons: extra.buttons.map((b) => ({ ...b, text: textById.get(b.selector) ?? '' })),
    text: text.map(({ id, selector, kind, role, headingLevel, text: t, box, font, color, background }) =>
      ({ id, selector, kind, role, ...(headingLevel ? { headingLevel } : {}), text: t, box, font, color, background })),
  };
}

export async function extractDesignFacts(page: Page): Promise<DesignFacts> {
  const extract = await extractPage(page);
  const extra = await page.evaluate(extraFactsInPage);
  return factsFrom(extract, extra);
}
