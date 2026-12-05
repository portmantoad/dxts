// Element extraction: one page.evaluate per turn collects what a sighted persona could perceive.
// Each unit carries its words with their own boxes, because legibility is decided per word. Aria labels, titles and alt
// text reach a persona only through the screen reader.
import type { Page } from 'playwright';

import type { Motion } from './motion.ts';

export interface Box { x: number; y: number; width: number; height: number }    // CSS px, page coordinates

export interface Word {
  text: string;
  box: Box;
}

export type Region = 'header' | 'nav' | 'main' | 'aside' | 'footer' | 'dialog' | 'form' | 'search';

export interface PerceivedElement {
  id: number;
  selector: string;
  tag: string;
  role: string;
  kind: 'control' | 'heading' | 'image' | 'text';
  native: boolean;
  headingLevel?: number;
  text: string;
  words: Word[];
  box: Box;
  landmarks: Region[];              // outermost first
  font: { family: string; sizePx: number; weight: number; capHeightPx: number; xHeightPx: number };
  color: string;
  background: string;
  filled: boolean;
  href?: string;
  disabled?: boolean;
  icon?: string;
  slider?: { value: number; min: number; max: number };
  checked?: boolean;
  iconDrawing?: string;
  iconName?: string;                // the icon's accessible name, which a sighted person doesn't see
  unmeasured?: true;                // its colours were never seen: a native app's element that has stayed below the screen or under the keyboard
  pinned?: true;
}

export interface PageExtract {
  url: string;
  title: string;
  viewport: { width: number; height: number };
  scroll: { x: number; y: number };
  document: { width: number; height: number };
  scrolls?: { above: number; below: number };   // px of the page (or the panel under the window's middle) past the window's edges
  elements: PerceivedElement[];
  motion?: Motion[];
}

// 'ear' drops only what the accessibility tree hides, since Tab and the reading cursor pass under a plain overlay.
// phone: the window is the visual viewport, since a phone's browser may lay a page out wider than the screen.
export async function extractPage(page: Page, by: 'sight' | 'ear' = 'sight', phone = false): Promise<PageExtract> {
  // tsx compiles with keepNames, which wraps named functions in a __name helper the page doesn't have.
  await page.evaluate('globalThis.__name ??= (f) => f');
  return page.evaluate(extractInPage, { by, phone });
}

// Runs in the page: no imports, no outer references.
export function extractInPage({ by = 'sight', phone = false }: { by?: 'sight' | 'ear'; phone?: boolean } = {}): PageExtract {
  const CONTROL_ROLES = new Set(['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox',
    'menuitemradio', 'option', 'combobox', 'listbox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'treeitem']);
  const REGION_ROLES: Record<string, Region> = { banner: 'header', navigation: 'nav', main: 'main', complementary: 'aside',
    contentinfo: 'footer', dialog: 'dialog', alertdialog: 'dialog', form: 'form', search: 'search' };

  const vv = phone ? window.visualViewport : null;
  const sx = window.scrollX, sy = window.scrollY;     // client rects are the layout viewport's
  const toBox = (r: DOMRect): Box => ({ x: r.left + sx, y: r.top + sy, width: r.width, height: r.height });
  const union = (rects: DOMRect[]): DOMRect | null => {
    const rs = rects.filter((r) => r.width > 0 && r.height > 0);
    if (rs.length === 0) return null;
    const l = Math.min(...rs.map((r) => r.left)), t = Math.min(...rs.map((r) => r.top));
    return new DOMRect(l, t, Math.max(...rs.map((r) => r.right)) - l, Math.max(...rs.map((r) => r.bottom)) - t);
  };

  const pinned = (el: Element): boolean => {
    for (let e: Element | null = el; e; e = e.parentElement) if (getComputedStyle(e).position === 'fixed') return true;
    return false;
  };
  const visible = (el: Element): boolean => {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;                       // 1 px boxes are the visually-hidden pattern
  };

  const implicitRole = (el: Element): string => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'a' && el.hasAttribute('href')) return 'link';
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'select') return (el as HTMLSelectElement).multiple ? 'listbox' : 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'input') {
      const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
      if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button';
      if (type === 'checkbox' || type === 'radio') return type;
      if (type === 'range') return 'slider';
      if (type === 'number') return 'spinbutton';
      if (type === 'search') return 'searchbox';
      return 'textbox';
    }
    if (/^h[1-6]$/.test(tag)) return 'heading';
    if (tag === 'img' || tag === 'svg') return 'img';
    if (tag === 'header') return el.closest('article, aside, main, nav, section') ? '' : 'banner';
    if (tag === 'footer') return el.closest('article, aside, main, nav, section') ? '' : 'contentinfo';
    if (tag === 'nav') return 'navigation';
    if (tag === 'main') return 'main';
    if (tag === 'aside') return 'complementary';
    if (tag === 'dialog') return 'dialog';
    if (tag === 'search') return 'search';
    return '';
  };
  const roleOf = (el: Element): string => el.getAttribute('role')?.trim().split(/\s+/)[0] || implicitRole(el);

  const isNativeControl = (el: Element): boolean => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return el.hasAttribute('href');
    if (tag === 'input') return (el as HTMLInputElement).type !== 'hidden';
    return ['button', 'select', 'textarea', 'summary'].includes(tag);
  };

  const unitKind = (el: Element): PerceivedElement['kind'] | null => {
    const role = roleOf(el);
    if (isNativeControl(el) || CONTROL_ROLES.has(role)) return 'control';
    if (role === 'heading') return 'heading';
    if (role === 'img') return 'image';
    const tabindex = el.getAttribute('tabindex');
    if (tabindex !== null && Number(tabindex) >= 0) return 'control';
    if (getComputedStyle(el).cursor === 'pointer' && el.tagName.toLowerCase() !== 'label' && !el.closest('label')
      && el.parentElement && getComputedStyle(el.parentElement).cursor !== 'pointer') return 'control';
    return null;
  };

  const selectorOf = (el: Element): string => {
    if (el.id && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) return `#${CSS.escape(el.id)}`;
    const parts: string[] = [];
    for (let n: Element | null = el; n && n !== document.documentElement; n = n.parentElement) {
      if (n.id && document.querySelectorAll(`#${CSS.escape(n.id)}`).length === 1) { parts.unshift(`#${CSS.escape(n.id)}`); break; }
      const tag = n.tagName.toLowerCase();
      const same = n.parentElement ? [...n.parentElement.children].filter((c) => c.tagName === n!.tagName) : [];
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(n) + 1})` : tag);
    }
    return parts.join(' > ');
  };

  const landmarksOf = (el: Element): Region[] => {
    const out: Region[] = [];
    for (let n = el.parentElement; n; n = n.parentElement) {
      const region = REGION_ROLES[roleOf(n)];
      if (region) out.unshift(region);
    }
    return out;
  };

  // Colours Chrome reports in other forms (color(srgb …), oklch, display-p3) are drawn on a pixel and read back in
  // sRGB.
  const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgbCache = new Map<string, string>();
  const toRgb = (c: string): string => {
    if (/^rgba?\(/.test(c)) return c;
    let out = rgbCache.get(c);
    if (out === undefined) {
      pixel.clearRect(0, 0, 1, 1); pixel.fillStyle = 'rgba(0, 0, 0, 0)'; pixel.fillStyle = c; pixel.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
      out = a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${Number((a! / 255).toFixed(3))})`;
      rgbCache.set(c, out);
    }
    return out;
  };
  const parseRgba = (css: string): [number, number, number, number] => {
    const c = toRgb(css);
    const m = c.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/);
    if (!m) return [0, 0, 0, 0];
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return [Number(m[1]), Number(m[2]), Number(m[3]), a];
  };
  const backgroundOf = (el: Element): string => {
    const layers: [number, number, number, number][] = [];
    for (let n: Element | null = el; n; n = n.parentElement) {
      const c = parseRgba(getComputedStyle(n).backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] >= 1) break;
    }
    let [r, g, b] = [255, 255, 255];                            // the canvas
    for (const [lr, lg, lb, la] of layers.reverse()) {
      r = lr * la + r * (1 - la); g = lg * la + g * (1 - la); b = lb * la + b * (1 - la);
    }
    return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
  };

  const metricsCache = new Map<string, { capHeightPx: number; xHeightPx: number }>();
  const ctx = document.createElement('canvas').getContext('2d')!;
  const fontOf = (el: Element): PerceivedElement['font'] => {
    const s = getComputedStyle(el);
    const key = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    let m = metricsCache.get(key);
    if (!m) {
      ctx.font = key;
      m = { capHeightPx: ctx.measureText('H').actualBoundingBoxAscent, xHeightPx: ctx.measureText('x').actualBoundingBoxAscent };
      metricsCache.set(key, m);
    }
    return { family: s.fontFamily, sizePx: parseFloat(s.fontSize), weight: Number(s.fontWeight), ...m };
  };

  // Radix's modal leaves the page without pointer events. A non-modal dialog, and a list it portals outside itself on
  // top, both stay. A fixed layer over at least 90 % of the window that takes clicks counts as a dialog.
  const overlays = [...document.body.querySelectorAll(':scope > *, :scope > * > *')].filter((e) => {
    const cs = getComputedStyle(e), r = e.getBoundingClientRect();
    return cs.position === 'fixed' && cs.pointerEvents !== 'none' && visible(e) && r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.9;
  });
  const dialogs = [...document.querySelectorAll('[aria-modal="true"], dialog, [role="dialog"], [role="alertdialog"]')]
    .filter((d) => (d.tagName !== 'DIALOG' || (d as HTMLDialogElement).open) && visible(d)).concat(overlays);
  // Covered whole: none of five points (the centre and four inset corners) shows it. A control partly covered stays a
  // control; the click aims at a part that shows.
  const coveredWhole = (el: Element): boolean => {
    const r = el.getBoundingClientRect(), dx = Math.min(r.width * 0.3, r.width / 2 - 1), dy = Math.min(r.height * 0.3, r.height / 2 - 1);
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const pts = [[cx, cy], [cx - dx, cy - dy], [cx + dx, cy - dy], [cx - dx, cy + dy], [cx + dx, cy + dy]].filter(([x, y]) => x! >= 0 && y! >= 0 && x! < innerWidth && y! < innerHeight);
    if (!pts.length || getComputedStyle(el).pointerEvents === 'none') return false;
    return pts.every(([x, y]) => { const top = document.elementFromPoint(x!, y!); return !!top && top !== el && !el.contains(top) && !top.contains(el); });
  };
  const behindModal = (el: Element): boolean => {
    if (by === 'ear') return dialogs.some((d) => (d.matches(':modal') || d.getAttribute('aria-modal') === 'true') && !d.contains(el));
    if (coveredWhole(el)) return true;
    if (!dialogs.length || dialogs.some((m) => m.contains(el))) return false;
    if (getComputedStyle(el).pointerEvents === 'none') return true;
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return dialogs.some((d) => d.matches(':modal') || d.getAttribute('aria-modal') === 'true' || overlays.includes(d));
    const top = document.elementFromPoint(x, y);
    return !top || !(el === top || el.contains(top));
  };

  const units = new Map<Element, PerceivedElement['kind']>();
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('script, style, template, noscript')) continue;
    const kind = unitKind(el);
    if (!kind || !visible(el)) continue;
    // A sighted person still sees it, dimmed, but can't operate it.
    if (kind === 'control' && (el.closest('[inert]') || behindModal(el))) continue;
    if (kind === 'control' && !isNativeControl(el) && [...units.keys()].some((u) => u.contains(el) && units.get(u) === 'control')) continue;
    units.set(el, kind);
  }
  const nearestUnit = (n: Node): Element | null => {
    for (let p = n.parentElement; p; p = p.parentElement) if (units.has(p)) return p;
    return null;
  };
  const blockOf = (n: Node): Element => {
    let p = n.parentElement!;
    while (p.parentElement && ['inline', 'contents'].includes(getComputedStyle(p).display)) p = p.parentElement;
    return p;
  };

  const ownText = new Map<Element, Text[]>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
    if (!t.data.trim() || !t.parentElement || t.parentElement.closest('script, style, template, noscript')) continue;
    if (!visible(t.parentElement)) continue;
    const owner = nearestUnit(t) ?? blockOf(t);
    if (!ownText.has(owner)) ownText.set(owner, []);
    ownText.get(owner)!.push(t);
  }

  const wordsOf = (texts: Text[]): Word[] => {
    const words: Word[] = [];
    for (const t of texts) {
      for (const m of t.data.matchAll(/[^\s ]+/g)) {
        const range = document.createRange();
        range.setStart(t, m.index!);
        range.setEnd(t, m.index! + m[0].length);
        const r = union([...range.getClientRects()]);
        if (r) words.push({ text: m[0], box: toBox(r) });
      }
    }
    return words;
  };
  // Inputs and selects draw their value or placeholder, which isn't a text node.
  const fieldText = (el: Element): string => {
    if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.text ?? '';
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (el instanceof HTMLInputElement && ['checkbox', 'radio', 'range', 'hidden', 'image'].includes(el.type)) return '';
      if (el instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(el.type)) return el.value;
      return el.value || el.placeholder;
    }
    return '';
  };

  // Ten identical drawings are one icon to a person who doesn't know what it means here.
  const iconOf = (el: Element): string => {
    const glyphs = (el.textContent ?? '').replace(/\s+/g, '');
    if (glyphs) return `glyph:${glyphs}`;
    const svg = el.querySelector('svg');
    if (svg) {
      const shape = [...svg.querySelectorAll('path, circle, rect, line, polyline, polygon, ellipse, use')]
        .map((n) => [n.tagName, n.getAttribute('d'), n.getAttribute('points'), n.getAttribute('r'), n.getAttribute('href')].filter(Boolean).join(' ')).join('|');
      let h = 5381;
      for (let i = 0; i < shape.length; i++) h = ((h * 33) ^ shape.charCodeAt(i)) >>> 0;
      return `svg:${h.toString(36)}`;
    }
    const img = el.querySelector('img') ?? (el instanceof HTMLImageElement ? el : null);
    if (img) return `img:${img.getAttribute('src') ?? ''}`;
    const bg = getComputedStyle(el).backgroundImage;
    return bg && bg !== 'none' ? `bg:${bg}` : `el:${selectorOf(el)}`;
  };

  const iconNameOf = (el: Element): string => {
    const by = el.getAttribute('aria-labelledby');
    const named = by ? by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim() : '';
    return named || el.getAttribute('aria-label')?.trim() || el.getAttribute('title')?.trim()
      || el.querySelector('img[alt]')?.getAttribute('alt')?.trim() || el.querySelector('svg title')?.textContent?.trim()
      || (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  };

  const iconDrawingOf = (el: Element): string => {
    const LIB = /^(?:lucide|fa|fas|far|fal|fab|fa-solid|fa-regular|bi|ti|tabler-icon|mdi|ph|ri|icon|icons|heroicon(?:-[os])?|feather|octicon|codicon|ion|la|las|glyphicon|gg)-([a-z0-9-]+)$/i;
    const NOT = /^(solid|regular|light|thin|duotone|brands|sharp|lg|sm|xs|xl|2xs|2xl|[0-9]+x|fw|spin|pulse|border|stack|inverse|outline|outlined|filled|rounded|button|btn|wrapper|wrap|container|link|only|text|label|left|right|small|large)$/i;
    for (const n of [el, ...el.querySelectorAll('svg, i, span, use')]) {
      const data = n.getAttribute('data-lucide') ?? n.getAttribute('data-feather') ?? n.getAttribute('data-icon');
      if (data) return data;
      for (const c of n.classList) { const m = c.match(LIB); if (m && !NOT.test(m[1]!)) return m[1]!; }
      const href = n.tagName.toLowerCase() === 'use' ? n.getAttribute('href') ?? n.getAttribute('xlink:href') : null;
      const sprite = href?.match(/#(?:icon[-_])?([a-z0-9-_]+)$/i);
      if (sprite) return sprite[1]!;
    }
    return '';
  };

  const LABELLED_BY_NEIGHBOURS = new Set(['slider', 'checkbox', 'radio', 'switch', 'textbox', 'searchbox', 'combobox', 'listbox', 'spinbutton', 'option', 'scrollbar', 'progressbar',
    // and widgets read by their items (a menubar)
    'menubar', 'menu', 'toolbar', 'tablist', 'radiogroup', 'tree', 'grid']);
  // A picture is an image 48 px or more a side.
  const isIcon = (el: Element, role: string, r: DOMRect): boolean => {
    if (LABELLED_BY_NEIGHBOURS.has(role) || [...ownText.keys()].some((o) => o !== el && el.contains(o))) return false;
    const img = el.querySelector('img') ?? (el instanceof HTMLImageElement ? el : null);
    return !(img && Math.min(r.width, r.height) >= 48);
  };

  const owners = new Set<Element>([...units.keys(), ...ownText.keys()]);
  const ordered = [...owners].sort((a, b) =>
    a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);

  const elements: PerceivedElement[] = [];
  for (const el of ordered) {
    const kind = units.get(el) ?? 'text';
    let words = wordsOf(ownText.get(el) ?? []);
    const field = fieldText(el);
    if (field) {
      const r = el.getBoundingClientRect();
      words = field.split(/\s+/).filter(Boolean).map((w) => ({ text: w, box: toBox(r) }));
    }
    if (kind === 'text' && words.length === 0) continue;
    const box = kind === 'text' ? union(words.map((w) => new DOMRect(w.box.x - sx, w.box.y - sy, w.box.width, w.box.height))) : el.getBoundingClientRect();
    if (!box) continue;
    const style = getComputedStyle(el);
    const role = kind === 'text' ? 'text' : roleOf(el);
    const level = role === 'heading' ? Number(el.getAttribute('aria-level') ?? el.tagName.slice(1)) || undefined : undefined;
    elements.push({
      id: elements.length,
      selector: selectorOf(el),
      tag: el.tagName.toLowerCase(),
      role,
      kind,
      native: kind === 'control' ? isNativeControl(el) : true,
      ...(level ? { headingLevel: level } : {}),
      text: words.map((w) => w.text).join(' '),
      words,
      box: toBox(box),
      landmarks: landmarksOf(el),
      font: fontOf(el),
      color: toRgb(style.color),
      background: backgroundOf(el),
      filled: kind === 'control' && parseRgba(style.backgroundColor)[3] >= 1
        && (!el.parentElement || backgroundOf(el) !== backgroundOf(el.parentElement)),
      ...(el instanceof HTMLAnchorElement && el.hasAttribute('href') ? { href: el.href } : {}),
      ...((el as HTMLButtonElement).disabled ? { disabled: true } : {}),
      ...(['checkbox', 'radio', 'switch', 'menuitemcheckbox', 'menuitemradio'].includes(role)
        ? { checked: el instanceof HTMLInputElement ? el.checked : el.getAttribute('aria-checked') === 'true' } : {}),
      ...(role === 'slider' ? (() => {
        const num = (v: string | null | undefined, d: number) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));
        const r = el instanceof HTMLInputElement ? { value: num(el.value, 50), min: num(el.min, 0), max: num(el.max, 100) }
          : { value: num(el.getAttribute('aria-valuenow'), 50), min: num(el.getAttribute('aria-valuemin'), 0), max: num(el.getAttribute('aria-valuemax'), 100) };
        return { slider: r };
      })() : {}),
      ...(pinned(el) ? { pinned: true as const } : {}),
      ...(kind === 'control' && words.length === 0 && isIcon(el, role, el.getBoundingClientRect()) ? { icon: iconOf(el), ...(iconDrawingOf(el) ? { iconDrawing: iconDrawingOf(el) } : {}), ...(iconNameOf(el) ? { iconName: iconNameOf(el) } : {}) } : {}),
    });
  }

  // How far what scrolls goes on past the window: the page, unless it is locked or fits, then the panel that scrolls
  // under the middle of the window (what a persona's scroll moves).
  const viewH = vv ? vv.height : window.innerHeight, viewTop = vv ? vv.pageTop : sy;
  const locked = [document.documentElement, document.body].some((e) => e && /hidden|clip/.test(getComputedStyle(e).overflowY));
  const pageLeft = { above: Math.round(viewTop), below: Math.round(document.documentElement.scrollHeight - viewTop - viewH) };
  let scrolls: { above: number; below: number } | undefined = !locked && (pageLeft.above > 1 || pageLeft.below > 1) ? pageLeft : undefined;
  if (!scrolls) {
    let p = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    for (; p && p !== document.documentElement && p !== document.body; p = p.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 1) {
        scrolls = { above: Math.round(p.scrollTop), below: Math.round(p.scrollHeight - p.scrollTop - p.clientHeight) };
        break;
      }
    }
  }

  return {
    url: location.href,
    title: document.title,
    viewport: vv ? { width: Math.round(vv.width), height: Math.round(vv.height) } : { width: window.innerWidth, height: window.innerHeight },
    scroll: vv ? { x: Math.round(vv.pageLeft), y: Math.round(vv.pageTop) } : { x: sx, y: sy },
    document: { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight },
    ...(scrolls ? { scrolls } : {}),
    elements,
  };
}
