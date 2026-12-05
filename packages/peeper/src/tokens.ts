// Design token sets in the W3C DTCG format: CSS variables for the specimen screens.
// Lint before any screen exists: 4.5:1 text, 3:1 focus and borders, a selected state beyond colour, a visible focus
// ring, text and target sizes, and the median look (default fonts, indigo and violet accents, one radius).
import { readFile } from 'node:fs/promises';
import { contrastRatio, parseColor } from '@dxts/core/contrast.ts';

export interface Token { $type?: string; $value: unknown; $description?: string }
export type TokenGroup = { [k: string]: Token | TokenGroup | string };
export interface TokenSet { name: string; description: string; flat: Map<string, Token> }

export async function loadTokens(file: string): Promise<TokenSet> {
  const doc = JSON.parse(await readFile(file, 'utf8')) as TokenGroup;
  const flat = new Map<string, Token>();
  const walk = (g: TokenGroup, path: string[]) => {
    for (const [k, v] of Object.entries(g)) {
      if (k.startsWith('$') || typeof v === 'string') continue;
      if ('$value' in v) flat.set([...path, k].join('.'), v as Token);
      else walk(v as TokenGroup, [...path, k]);
    }
  };
  walk(doc, []);
  return { name: file.replace(/^.*\//, '').replace(/\.tokens\.json$/, ''), description: String(doc.$description ?? ''), flat };
}

const value = (t: TokenSet, path: string): string | undefined => {
  let v = t.flat.get(path)?.$value;
  for (let i = 0; i < 5 && typeof v === 'string' && /^\{.+\}$/.test(v); i++) v = t.flat.get(v.slice(1, -1))?.$value;
  return v === undefined ? undefined : Array.isArray(v) ? v.join(', ') : String(v);
};

// color.ink → --color-ink; font families quoted as needed.
export function toCss(t: TokenSet): string {
  const lines = [...t.flat.keys()].filter((k) => !/^state\..*\.marker$/.test(k)).map((k) => {
    const v = t.flat.get(k)!.$value;
    const css = Array.isArray(v) ? v.map((f) => (/\s/.test(String(f)) ? `"${f}"` : f)).join(', ') : value(t, k);
    return `  --${k.replace(/\./g, '-')}: ${css};`;
  });
  return `:root {\n${lines.join('\n')}\n}\n`;
}

export interface DesignFinding { kind: 'baseline' | 'contrast' | 'non-text contrast' | 'selected by colour alone' | 'focus' | 'small text' | 'small target' | 'median look'; detail: string; strength: 'firm' | 'soft' }

// Tokens are usually hex; the page helper reads rgb(), as computed styles give it.
const rgbOf = (css: string) => {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(css.trim());
  if (!m) return parseColor(css).rgb;
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};
const ratio = (a: string, b: string) => Number(contrastRatio(rgbOf(a), rgbOf(b)).toFixed(2));
const hsl = (css: string) => {
  const [r, g, b] = rgbOf(css).map((x) => x / 255) as [number, number, number];
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const h = d === 0 ? 0 : max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  return { h: (h + 360) % 360, s, l };
};
const px = (v?: string) => (v ? parseFloat(v) : NaN);

// [text, background, what it is]
const TEXT_PAIRS: [string, string, string][] = [
  ['color.ink', 'color.ground', 'body text on the page'], ['color.ink', 'color.surface', 'body text on a card'],
  ['color.ink-muted', 'color.ground', 'secondary text on the page'], ['color.ink-muted', 'color.surface', 'secondary text on a card'],
  ['color.accent-ink', 'color.accent', 'a primary button\'s label'], ['color.accent', 'color.ground', 'a link or accent text'],
  ['color.danger', 'color.ground', 'an error message'], ['color.success', 'color.ground', 'a paid or done status'],
  ['state.selected.text', 'state.selected.background', 'a selected tab\'s label'],
  ['color.primary-ink', 'color.primary', 'a primary button\'s label, when primary is not the accent'], ['color.ink', 'color.attention', 'text on an attention block'],
];
const DEFAULT_FONTS = /^(inter|geist|roboto|arial|system-ui|-apple-system)$/i;

export function lintTokens(t: TokenSet): DesignFinding[] {
  const out: DesignFinding[] = [];
  for (const [fg, bg, what] of TEXT_PAIRS) {
    const a = value(t, fg), b = value(t, bg);
    if (!a || !b) continue;
    const r = ratio(a, b);
    if (r < 4.5) out.push({ kind: 'contrast', detail: `${what}: ${fg} on ${bg} is ${r}:1 (needs 4.5:1)`, strength: 'firm' });
  }
  const ground = value(t, 'color.ground'), surface = value(t, 'color.surface');
  const focus = value(t, 'color.focus'), border = value(t, 'color.field-border') ?? value(t, 'color.border');
  if (focus && ground && ratio(focus, ground) < 3) out.push({ kind: 'focus', detail: `the focus colour is ${ratio(focus, ground)}:1 against the page (needs 3:1)`, strength: 'firm' });
  if (px(value(t, 'size.focus-width')) < 2) out.push({ kind: 'focus', detail: `the focus ring is ${value(t, 'size.focus-width')} wide (2 px at least)`, strength: 'firm' });
  if (border && surface && ratio(border, surface) < 3) out.push({ kind: 'non-text contrast', detail: `a field's border is ${ratio(border, surface)}:1 against a card (3:1 to see a field's edge)`, strength: 'soft' });
  // Selected: a background that stands apart (3:1), or a cue that isn't colour (weight, an underline, a bar, an
  // outline, an icon).
  const sel = value(t, 'state.selected.background'), marker = String(t.flat.get('state.selected.marker')?.$value ?? '');
  const cue = /underline|outline|bar|icon|check/i.test(marker) || Number(value(t, 'state.selected.weight')) >= 600;
  if (sel && surface && ratio(sel, surface) < 3 && !cue) out.push({ kind: 'selected by colour alone', detail: `the selected background is ${ratio(sel, surface)}:1 against the unselected, with no other cue (${marker || 'none given'})`, strength: 'firm' });
  // Body text 16 px for phones; nothing under 14 px; controls 44 px to tap, 24 px at least.
  if (px(value(t, 'size.text-base')) < 16) out.push({ kind: 'small text', detail: `body text is ${value(t, 'size.text-base')} (16 px for reading on a phone)`, strength: 'firm' });
  const smallest = Math.min(...[...t.flat.keys()].filter((k) => /^size\.text-/.test(k)).map((k) => px(value(t, k))));
  if (smallest < 14) out.push({ kind: 'small text', detail: `the smallest text size is ${smallest} px (14 px at least; 12–13 px labels went unread in persona runs)`, strength: smallest < 13 ? 'firm' : 'soft' });
  if (px(value(t, 'size.control-height')) < 44) out.push({ kind: 'small target', detail: `controls are ${value(t, 'size.control-height')} tall (44 px to tap)`, strength: 'firm' });
  if (px(value(t, 'size.control-height-compact')) < 24) out.push({ kind: 'small target', detail: `compact controls are ${value(t, 'size.control-height-compact')} tall (24 px at least)`, strength: 'firm' });
  // When the set declares size.baseline: spacing in quarters of it, leading in halves, no leading tighter than its text
  // (Bringhurst: vertical rhythm).
  const base = px(value(t, 'size.baseline'));
  if (base > 0) {
    for (const k of [...t.flat.keys()].filter((x) => x.startsWith('space.'))) {
      const v = px(value(t, k));
      if (v % (base / 4) !== 0) out.push({ kind: 'baseline', detail: `${k} is ${v} px, not a quarter of the ${base} px baseline`, strength: 'firm' });
    }
    for (const k of [...t.flat.keys()].filter((x) => x.startsWith('leading.'))) {
      const v = px(value(t, k)), size = px(value(t, k.replace('leading.', 'size.')));
      if (v % (base / 2) !== 0) out.push({ kind: 'baseline', detail: `${k} is ${v} px, off the ${base} px baseline`, strength: 'firm' });
      if (size > v) out.push({ kind: 'baseline', detail: `${k} (${v} px) is tighter than its ${size} px text`, strength: 'firm' });
    }
  }

  for (const k of [...t.flat.keys()].filter((x) => x.startsWith('font.'))) {
    const first = String((t.flat.get(k)!.$value as string[])[0] ?? '');
    if (DEFAULT_FONTS.test(first.trim())) out.push({ kind: 'median look', detail: `${k} is ${first}, the default most generated interfaces use`, strength: 'soft' });
  }
  const accent = value(t, 'color.accent');
  if (accent) { const { h, s } = hsl(accent); if (h >= 235 && h <= 300 && s > 0.3) out.push({ kind: 'median look', detail: `the accent ${accent} is indigo or violet, the colour of generated interfaces`, strength: 'soft' }); }
  const radii = [...t.flat.keys()].filter((k) => k.startsWith('radius.')).map((k) => px(value(t, k)));
  if (radii.length > 1 && new Set(radii).size === 1 && radii[0]! >= 12) out.push({ kind: 'median look', detail: `one large radius (${radii[0]} px) on everything`, strength: 'soft' });
  return out;
}
