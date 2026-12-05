// A native screen as the persona perceives it: the accessibility tree gives the elements, the screenshot what a person
// sees of them.
// Word sizes from Apple's Vision OCR, colours from the pixels. The result is a PageExtract in points, so the glance,
// legibility, Patience and the observation are the web's own.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { coloursFromBitmap, decodeImage, type Bitmap } from '@dxts/perceive/bitmap.ts';
import type { Box, PageExtract, PerceivedElement, Region, Word } from '@dxts/perceive/perceive/extract.ts';
import { flatten, type NativeNode, type NativeSnapshot } from './device.ts';

const run = promisify(execFile);
const OCR = existsSync(join(import.meta.dirname, 'ocr.js')) ? join(import.meta.dirname, 'ocr.js') : join(import.meta.dirname, '..', 'src', 'device', 'ocr.js');

export interface OcrLine { text: string; box: Box; words: Word[] }

// An OCR line box spans the glyphs drawn: caps, digits and ascenders reach about 0.73 of the font size, with descenders
// about 0.93, x-height letters about 0.52, and Vision's box adds about a quarter. Fitted on the native pilots' known
// sizes, to within 0.6 pt.
export function sizeFromLine(text: string, height: number): number {
  const up = /[A-Z0-9bdfhklt'"!?\/()]/.test(text), down = /[gjpqy,;()]/.test(text);
  const extent = up && down ? 0.93 : up ? 0.73 : down ? 0.72 : 0.52;
  return height / (extent * 1.25);
}

export async function ocrLines(png: string): Promise<OcrLine[]> {
  const { stdout } = await run('osascript', ['-l', 'JavaScript', OCR, png], { maxBuffer: 16 << 20 });
  return (JSON.parse(stdout) as { lines: OcrLine[] }).lines;
}

const CONTROL = new Set(['button', 'link', 'textbox', 'searchbox', 'switch', 'checkbox', 'slider', 'tab', 'cell']);
const LANDMARK: Partial<Record<NativeNode['role'], Region>> = { navbar: 'header', tabbar: 'nav', toolbar: 'footer', alert: 'dialog' };
const TAG: Record<string, string> = { button: 'button', link: 'a', textbox: 'input', searchbox: 'input', switch: 'input', checkbox: 'input', slider: 'input', tab: 'button', cell: 'li', image: 'img', text: 'p' };
const ROLE: Record<string, string> = { textbox: 'textbox', searchbox: 'searchbox', switch: 'switch', checkbox: 'checkbox', slider: 'slider', tab: 'tab', cell: 'button', link: 'link', button: 'button', image: 'img', text: 'text' };

const scaleBox = (b: Box, k: number): Box => ({ x: b.x * k, y: b.y * k, width: b.width * k, height: b.height * k });
const centreIn = (b: Box, f: Box) => { const cx = b.x + b.width / 2, cy = b.y + b.height / 2; return cx >= f.x && cx <= f.x + f.width && cy >= f.y && cy <= f.y + f.height; };
const meets = (a: Box, b: Box) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
const union = (bs: Box[]): Box => {
  const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y));
  return { x, y, width: Math.max(...bs.map((b) => b.x + b.width)) - x, height: Math.max(...bs.map((b) => b.y + b.height)) - y };
};

export function screenTitle(root: NativeNode, appName: string): string {
  const nodes = flatten(root);
  const bar = nodes.find((n) => n.role === 'navbar');
  const barText = bar ? flatten(bar).find((n) => n.role === 'text' && n.label)?.label ?? bar.id : undefined;
  if (barText) return barText;
  // a short text: the tallest frame can be a long paragraph
  const texts = nodes.filter((n) => n.role === 'text' && n.label && n.label.length <= 40).sort((a, b) => b.frame.height - a.frame.height || a.frame.y - b.frame.y);
  return texts[0]?.label ?? appName;
}

/** `lines` and `bmp` are the screenshot's OCR and pixels (left out in tests, which then measure from frames). */
export type Remembered = Map<string, { color: string; background: string }>;

/**
 * What is below the screen or under the keyboard is out of view, so a key element never brought into view is a finding.
 * `remember` keeps each element's colours from when it was last on screen; one never seen is `unmeasured`.
 */
export function nativeExtract(snap: NativeSnapshot, o: { app: string; platform: 'ios' | 'android'; lines?: OcrLine[]; bmp?: Bitmap; remember?: Remembered }): PageExtract & { keyboard?: Box } {
  const { width, height, scale } = snap.screen;
  const screen: Box = { x: 0, y: 0, width, height };
  const nodes = flatten(snap.root);
  // The outermost full-width view round the keyboard that reaches the screen's bottom, so the suggestion bar above the
  // keyboard node is covered too.
  let keyboard: Box | undefined, keyboardView: NativeNode | undefined;
  const findKeyboard = (n: NativeNode, path: NativeNode[]): boolean => {
    if (n.role === 'keyboard' && n.frame.height > 0 && meets(n.frame, screen)) {
      const round = [...path, n].filter((a) => a.frame.width >= width - 1 && a.frame.y + a.frame.height >= height - 1 && a.frame.y >= height * 0.3);
      keyboardView = round.reduce((a, b) => (b.frame.y < a.frame.y ? b : a), n);
      keyboard = { x: 0, y: keyboardView.frame.y, width, height: height - keyboardView.frame.y };
      return true;
    }
    return n.children.some((c) => findKeyboard(c, [...path, n]));
  };
  findKeyboard(snap.root, []);
  const shows = keyboard ? { ...screen, height: keyboard.y } : screen;
  const visible = (f: Box) => f.width > 0 && f.height > 0 && meets(f, shows) && !(keyboard && centreIn(f, keyboard));
  const exists = (f: Box) => f.width > 0 && f.height > 0;
  // OCR words in points, each given to the innermost element that holds it
  const words = (o.lines ?? []).flatMap((l) => l.words.map((w) => ({ text: w.text, box: scaleBox(w.box, 1 / scale), line: scaleBox(l.box, 1 / scale), lineText: l.text })));
  const pageBg = o.bmp ? coloursFromBitmap(o.bmp, []).page : 'rgb(255, 255, 255)';
  const out: PerceivedElement[] = [];
  const taken = new Set<number>();
  const seen = new Map<string, number>();
  const walk = (n: NativeNode, landmarks: Region[], inControl: boolean) => {
    const here = LANDMARK[n.role] ? [...landmarks, LANDMARK[n.role]!] : landmarks;
    if (n.role === 'keyboard' || n === keyboardView) return;
    const control = CONTROL.has(n.role) && !inControl
      // a cell with a button in it is the button's; a bare cell is the tappable row
      && !(n.role === 'cell' && flatten(n).slice(1).some((c) => CONTROL.has(c.role)));
    const leaf = control || ((n.role === 'text' || n.role === 'image') && !inControl);
    if (leaf && exists(n.frame)) out.push(element(n, here, out.length, visible(n.frame)));
    for (const c of n.children) walk(c, here, inControl || control);
  };
  const element = (n: NativeNode, landmarks: Region[], id: number, onScreen: boolean): PerceivedElement => {
    const inside = onScreen ? words.map((w, i) => ({ w, i })).filter(({ w, i }) => !taken.has(i) && centreIn(w.box, n.frame)) : [];
    for (const { i } of inside) taken.add(i);
    const field = n.role === 'textbox' || n.role === 'searchbox';
    let ws: Word[] = inside.map(({ w }) => ({ text: w.text, box: w.box }));
    const shownText = field ? (n.value || n.placeholder || '') : n.label;
    // A field's words come from the tree, placed where OCR found them: OCR reads a focused field's cursor as a letter.
    if (field && shownText && ws.length) {
      const parts = shownText.split(/\s+/).filter(Boolean);
      ws = parts.length === ws.length ? parts.map((text, i) => ({ text, box: ws[i]!.box })) : spread(shownText, union(ws.map((w) => w.box)));
    }
    if (!ws.length && shownText && n.role !== 'image') ws = spread(shownText, n.frame);
    const lines = [...new Map(inside.map(({ w }) => [`${Math.round(w.line.y)}`, w])).values()];
    const sizePx = lines.length ? median(lines.map((w) => sizeFromLine(w.lineText, w.line.height)))
      : Math.min(17, Math.max(8, n.frame.height / 1.2));
    // a field is seen by its box, its border and what's in it, as the web counts an input, not its faint placeholder
    // alone
    const textBox = ws.length && !field ? union(ws.map((w) => w.box)) : n.frame;
    const c = o.bmp && onScreen ? coloursFromBitmap(o.bmp, [scaleBox(textBox, scale)], pageBg) : undefined;
    const key = n.id ? `#${n.id}` : `${n.role}:${n.label || n.placeholder || ''}`;
    const k = seen.get(key) ?? 0; seen.set(key, k + 1);
    const selector = k ? `${key}@${k}` : key;
    const known = o.remember?.get(selector);
    const colour = onScreen ? c?.lines[0] ?? { color: 'rgb(0, 0, 0)', background: pageBg } : known ?? { color: 'rgb(0, 0, 0)', background: pageBg };
    if (onScreen && c) o.remember?.set(selector, colour);
    const control = CONTROL.has(n.role);
    const heading = !control && n.role === 'text' && landmarks.at(-1) === 'header';
    const text = ws.map((w) => w.text).join(' ');
    return {
      id, selector, tag: heading ? 'h1' : TAG[n.role] ?? 'div', role: heading ? 'heading' : ROLE[n.role] ?? 'generic',
      kind: control ? 'control' : heading ? 'heading' : n.role === 'image' ? 'image' : 'text', native: true, ...(heading ? { headingLevel: 1 } : {}),
      text, words: ws, box: n.frame, landmarks,
      font: { family: o.platform === 'ios' ? 'SF Pro' : 'Roboto', sizePx: Number(sizePx.toFixed(1)), weight: 400, capHeightPx: sizePx * 0.7, xHeightPx: sizePx * 0.52 },
      color: colour.color, background: colour.background, filled: field || (control && far(colour.background, pageBg)),
      ...(!n.enabled ? { disabled: true } : {}), ...(!onScreen && !known && o.bmp ? { unmeasured: true as const } : {}),
      ...((n.role === 'switch' || n.role === 'checkbox') ? { checked: n.value === '1' || /^(on|true|checked)$/i.test(n.value ?? '') || !!n.selected } : {}),
      ...(n.role === 'slider' ? { slider: { value: parseFloat(n.value ?? '50') / 100, min: 0, max: 1 } } : {}),
      // a control with no words shows only its drawing: its label is what it's called, not what a sighted person sees
      ...(control && !text && n.label ? { icon: 'icon', iconName: n.label } : {}),
    } as PerceivedElement;
  };
  walk(snap.root, [], false);
  const title = screenTitle(snap.root, o.app);
  return {
    url: `${o.platform}-app://${o.app}/${encodeURIComponent(title)}`, title, viewport: { width, height: shows.height }, scroll: { x: 0, y: 0 },
    document: { width, height: Math.max(height, ...out.map((e) => e.box.y + e.box.height)) }, elements: out, ...(keyboard ? { keyboard } : {}),
  };
}

// where OCR read none, words are laid along the frame by their length
function spread(text: string, f: Box): Word[] {
  const parts = text.split(/\s+/).filter(Boolean);
  const total = parts.reduce((n, p) => n + p.length + 1, 0) || 1;
  let x = f.x;
  return parts.map((p) => { const w = (f.width * (p.length + 1)) / total; const box = { x, y: f.y, width: w, height: f.height }; x += w; return { text: p, box }; });
}

function median(xs: number[]): number { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]!; }
function far(a: string, b: string): boolean {
  const p = a.match(/\d+/g)!.map(Number), q = b.match(/\d+/g)!.map(Number);
  return Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!) > 40;
}

export async function measure(snap: NativeSnapshot, tmp: string): Promise<{ lines: OcrLine[]; bmp: Bitmap }> {
  const [lines, bmp] = await Promise.all([ocrLines(snap.screenshot), decodeImage(snap.screenshot, tmp)]);
  return { lines, bmp };
}
