// What the persona model is shown after a glance.
// Marks are the only handles and last while the page does. Descriptions use only what was perceived.
import type { Point, Rect } from '../attention/glance.ts';
import type { Region as Region9 } from '@dxts/core/types.ts';
import { chroma } from '../attention/glance.ts';
import { parseColor } from '@dxts/core/contrast.ts';
import { conventionOf } from './icons.ts';
import type { PerceivedElement, Region } from './extract.ts';
import type { Perceived } from './perceive.ts';
import type { Motion } from './motion.ts';

export interface Marks { next: number; byElement: Map<number, number> }
export const newMarks = (): Marks => ({ next: 1, byElement: new Map() });

export function region9(p: Point, viewport: Rect): Region9 {
  const fx = (p.x - viewport.x) / viewport.width, fy = (p.y - viewport.y) / viewport.height;
  const col = fx < 1 / 3 ? 0 : fx < 2 / 3 ? 1 : 2, row = fy < 1 / 3 ? 0 : fy < 2 / 3 ? 1 : 2;
  return ([['top-left', 'top', 'top-right'], ['left', 'center', 'right'], ['bottom-left', 'bottom', 'bottom-right']] as const)[row]![col]!;
}

const REGION_WORDS: Record<Region9, string> = {
  'top-left': 'top left', top: 'top', 'top-right': 'top right', left: 'left', center: 'middle', right: 'right',
  'bottom-left': 'bottom left', bottom: 'bottom', 'bottom-right': 'bottom right',
};

export function colourWord(css: string): string {
  const [r, g, b] = parseColor(css).rgb;
  const light = (Math.max(r, g, b) + Math.min(r, g, b)) / 510;
  // Chroma for mid tones, saturation for pale tints and deep shades.
  const sat = light === 0 || light === 1 ? 0 : chroma(css) / (1 - Math.abs(2 * light - 1));
  if (chroma(css) < 0.15 && sat < 0.25) return light < 0.2 ? 'dark' : light < 0.55 ? 'grey' : light < 0.85 ? 'light grey' : 'white';
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const hue = h < 15 ? 'red' : h < 40 ? 'orange' : h < 65 ? 'yellow' : h < 160 ? 'green' : h < 190 ? 'teal'
    : h < 250 ? 'blue' : h < 290 ? 'purple' : h < 340 ? 'pink' : 'red';
  return light < 0.25 ? `dark ${hue}` : light > 0.8 ? `pale ${hue}` : hue;
}

const KIND_WORDS: Record<string, string> = {
  link: 'link', button: 'button', textbox: 'text field', searchbox: 'search field', combobox: 'drop-down',
  listbox: 'list', checkbox: 'checkbox', radio: 'radio button', heading: 'heading', img: 'image', text: 'text',
  slider: 'slider', spinbutton: 'number field', switch: 'switch',
};

const LANDMARK_ORDER: Region[] = ['header', 'nav', 'main', 'aside', 'footer', 'dialog'];
const LANDMARK_WORDS: Record<string, string> = { header: 'the top bar', nav: 'navigation', main: 'main', aside: 'side panel', footer: 'footer', dialog: 'dialog', form: 'form', search: 'search' };

function sizeWord(el: PerceivedElement): string {
  if (el.words.length > 0) return el.font.sizePx < 13 ? 'small' : el.font.sizePx >= 20 ? 'large' : '';
  const area = el.box.width * el.box.height;
  return area < 900 ? 'small' : area > 20000 ? 'large' : '';
}

function where(el: PerceivedElement, viewport: Rect): string {
  const landmark = el.landmarks.at(-1);
  const r = REGION_WORDS[region9({ x: el.box.x + el.box.width / 2, y: el.box.y + el.box.height / 2 }, viewport)];
  return landmark && landmark !== 'main' ? `${LANDMARK_WORDS[landmark]}, ${r}` : r;
}

const CARET = /[▾▼⌄˅⏷]$/;

function kindWord(el: PerceivedElement): string {
  if (el.kind === 'control' && !el.native && el.words.length === 0 && !el.slider) return 'clickable area';
  if (el.kind === 'control' && el.role === 'button' && CARET.test(el.text)) return 'drop-down';
  if (el.kind === 'control' && el.icon) return `icon ${KIND_WORDS[el.role] ?? 'control'}`;
  return KIND_WORDS[el.role] ?? (el.kind === 'control' ? 'control' : el.kind);
}

// "[3] link "Change email" (small, blue, middle)"; words not yet read are elided, failed terms redacted.
function readLine(mark: number, el: PerceivedElement, p: Perceived, viewport: Rect): string {
  const legible = new Set(p.legibleWords);
  const redacted = new Set(p.redacted);
  let text = '';
  if (el.words.length > 0) {
    const parts: string[] = [];
    el.words.forEach((w, i) => {
      if (!legible.has(i)) { if (parts.at(-1) !== '…') parts.push('…'); return; }
      const t = w.text.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      parts.push(redacted.has(t) ? '[unfamiliar term]' : w.text);
    });
    const words = parts.join(' ');
    text = el.kind === 'text' && el.words.length > 30 && legible.size < el.words.length
      ? ` "${words.split(' ').slice(0, 12).join(' ')} …" (about ${el.words.length} words)` : ` "${words}"`;
  }
  if (el.checked !== undefined) text += el.checked ? ' (ticked)' : ' (not ticked)';
  if (el.slider && el.slider.max > el.slider.min) {
    const f = (el.slider.value - el.slider.min) / (el.slider.max - el.slider.min);
    text += ` (its handle ${f <= 0.02 ? 'at the left end' : f >= 0.98 ? 'at the right end' : f < 0.4 ? 'toward the left' : f > 0.6 ? 'toward the right' : 'about halfway'})`;
  }
  const traits = [sizeWord(el), el.filled ? `filled ${colourWord(el.background)}` : el.words.length ? colourWord(el.color) : '', where(el, viewport)].filter(Boolean);
  const look = el.icon && legible.has(0) ? conventionOf(el)?.look : undefined;
  const kind = p.redacted.some((r) => r.startsWith('icon:')) ? `${kindWord(el)} whose meaning you can't make out`
    : look ? `${look} ${kindWord(el)}` : kindWord(el);
  return `[${mark}] ${kind}${text} (${traits.join(', ')})`;
}

function vagueLine(mark: number, el: PerceivedElement, viewport: Rect): string {
  const size = sizeWord(el);
  const colour = el.filled ? `filled ${colourWord(el.background)}` : el.words.length ? colourWord(el.color) : '';
  const what = el.kind === 'text' ? `a block of text, about ${el.words.length} word${el.words.length === 1 ? '' : 's'}`
    : el.kind === 'heading' ? 'a heading' : `a ${kindWord(el)}`;
  const traits = [size, colour].filter(Boolean).join(', ');
  return `[${mark}] ${what}${traits ? ` (${traits})` : ''}, ${where(el, viewport)}`;
}

export interface ObservationInput {
  title: string;
  elements: PerceivedElement[];
  perceived: Perceived[];
  fixations: Point[];
  firstLegibleAt: Map<number, number>;
  viewport: Rect;
  marks: Marks;
  secondsOnPage: number;
  feeling: string;
  motion?: (Motion & { still: boolean })[];
  // How far the page (or the panel that scrolls) goes on past the window; sized when a scrollbar shows how much.
  scrolls?: { above: number; below: number; sized: boolean };
}

// A sighted person sees that a page goes on: a card cut off at the bottom edge, a scrollbar. A look can't show it.
const MORE_PX = 24;
export function extentLine(s: ObservationInput['scrolls'], viewportHeight: number): string | undefined {
  if (!s) return undefined;
  const above = s.above > MORE_PX, below = s.below > MORE_PX;
  if (!above && !below) return undefined;
  const screens = s.below / viewportHeight;
  const much = !s.sized ? '' : screens < 0.75 ? ' (less than a screen more)' : ` (about ${Math.round(screens)} more screen${Math.round(screens) === 1 ? '' : 's'})`;
  if (below) return `The page goes on below what you can see${much}${above ? ', and above it' : ''}.`;
  return 'You are at the bottom of the page; it goes on above what you can see.';
}

// Motion is seen far out in the periphery, where words aren't, so motion anywhere in view is told.
const MOTION_SHOWN = 5;
function motionLines(o: ObservationInput, markOf: (selector: string) => number | undefined): string[] {
  const v = o.viewport;
  const inView = (o.motion ?? []).filter((m) => { const c = { x: m.box.x + m.box.width / 2, y: m.box.y + m.box.height / 2 }; return c.x >= v.x && c.x < v.x + v.width && c.y >= v.y && c.y < v.y + v.height; });
  if (!inView.length) return [];
  const line = (m: Motion & { still: boolean }) => {
    const region = REGION_WORDS[region9({ x: m.box.x + m.box.width / 2, y: m.box.y + m.box.height / 2 }, v)];
    const mark = m.element !== undefined ? markOf(m.element) : undefined;
    const area = m.box.width * m.box.height, size = area < 900 ? 'small' : area > 20000 ? 'large' : '';
    return `  ${mark !== undefined ? `[${mark}]` : `something${size ? ` ${size}` : ''}`} ${m.still ? 'still ' : ''}${m.kind}, ${region}`;
  };
  const lines = ['Something is moving:', ...inView.slice(0, MOTION_SHOWN).map(line)];
  if (inView.length > MOTION_SHOWN) lines.push(`  and ${inView.length - MOTION_SHOWN} more things moving`);
  return lines;
}

export interface Observation { text: string; marks: Map<number, number> }   // mark → element id

export function sheetObservation(o: ObservationInput): Observation {
  const byId = new Map(o.elements.map((e) => [e.id, e]));
  const known = o.perceived.filter((p) => p.zone === 'legible' || p.zone === 'partial' || p.zone === 'detected');
  const mark = (id: number) => {
    if (!o.marks.byElement.has(id)) o.marks.byElement.set(id, o.marks.next++);
    return o.marks.byElement.get(id)!;
  };
  const readable = known.filter((p) => p.zone !== 'detected');
  const thisGlance = readable.filter((p) => o.firstLegibleAt.has(p.id)).sort((a, b) => o.firstLegibleAt.get(a.id)! - o.firstLegibleAt.get(b.id)! || a.id - b.id);
  const earlier = readable.filter((p) => !o.firstLegibleAt.has(p.id)).sort((a, b) => {
    const la = LANDMARK_ORDER.indexOf(byId.get(a.id)!.landmarks[0] ?? 'main'), lb = LANDMARK_ORDER.indexOf(byId.get(b.id)!.landmarks[0] ?? 'main');
    return la - lb || a.id - b.id;
  });
  const detected = known.filter((p) => p.zone === 'detected').sort((a, b) => a.id - b.id);

  const glanced = [...new Set(o.fixations.map((f) => REGION_WORDS[region9(f, o.viewport)]))];
  const lines = [`Page: "${o.title}" · on this page ${o.secondsOnPage.toFixed(1)} s`];
  if (glanced.length) lines.push(`You glanced at: ${glanced.map((g) => `the ${g}`).join(', ')}.`);
  if (thisGlance.length + earlier.length) {
    lines.push('You can read:');
    for (const p of [...thisGlance, ...earlier]) lines.push(`  ${readLine(mark(p.id), byId.get(p.id)!, p, o.viewport)}`);
  }
  if (detected.length) {
    lines.push('You can make out, but not read:');
    for (const p of detected) lines.push(`  ${vagueLine(mark(p.id), byId.get(p.id)!, o.viewport)}`);
  }
  const knownMark = new Map(known.map((p) => [byId.get(p.id)!.selector, o.marks.byElement.get(p.id)!]));
  lines.push(...motionLines(o, (sel) => knownMark.get(sel)));
  const extent = extentLine(o.scrolls, o.viewport.height);
  if (extent) lines.push(extent);
  lines.push(`You feel: ${o.feeling}`);
  const marks = new Map<number, number>();
  for (const p of known) marks.set(o.marks.byElement.get(p.id)!, p.id);
  return { text: lines.join('\n'), marks };
}
