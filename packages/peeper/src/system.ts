// A formal design system from one file: CSS custom properties, a lint of the tokens and of a stylesheet's raw values,
// and DESIGN.md.
// DTCG 2025.10 tokens, three tiers by top-level group: primitive, semantic, component. References stay var(), so the
// tiers stay live. DESIGN.md is Google Labs' agent-readable format, alpha.
import { readFile } from 'node:fs/promises';
import { contrastRatio } from '@dxts/core/contrast.ts';

export interface SysToken { path: string; type: string; value: unknown; description?: string; extensions?: Record<string, unknown> }
export interface DesignSystem { name: string; description: string; tokens: Map<string, SysToken>; ext: Record<string, unknown> }
const TIERS = ['primitive', 'semantic', 'component'] as const;
const EXT = 'dev.homunculus';

export function parseSystem(doc: Record<string, unknown>, name = 'system'): DesignSystem {
  const tokens = new Map<string, SysToken>();
  const walk = (g: Record<string, unknown>, path: string[], type?: string) => {
    const t = (g.$type as string | undefined) ?? type;
    for (const [k, v] of Object.entries(g)) {
      if (k.startsWith('$') || !v || typeof v !== 'object') continue;
      const node = v as Record<string, unknown>;
      const p = [...path, k];
      if ('$value' in node) {
        const ty = (node.$type as string | undefined) ?? t;
        tokens.set(p.join('.'), { path: p.join('.'), type: ty ?? '', value: node.$value, ...(node.$description ? { description: String(node.$description) } : {}),
          ...(node.$extensions ? { extensions: node.$extensions as Record<string, unknown> } : {}) });
      } else walk(node, p, t);
    }
  };
  walk(doc, []);
  return { name, description: String(doc.$description ?? ''), tokens, ext: ((doc.$extensions as Record<string, unknown> | undefined)?.[EXT] ?? {}) as Record<string, unknown> };
}

export async function loadSystem(file: string): Promise<DesignSystem> {
  return parseSystem(JSON.parse(await readFile(file, 'utf8')), file.replace(/^.*\//, '').replace(/\.tokens\.json$/, ''));
}

const REF = /^\{([^{}]+)\}$/;
export const refOf = (v: unknown): string | undefined => (typeof v === 'string' ? REF.exec(v)?.[1] : undefined);

export function resolve(sys: DesignSystem, v: unknown, seen: string[] = []): unknown {
  const r = refOf(v);
  if (r) {
    if (seen.includes(r)) throw new Error(`circular reference: ${[...seen, r].join(' → ')}`);
    const t = sys.tokens.get(r);
    if (!t) throw new Error(`broken reference: {${r}}`);
    return resolve(sys, t.value, [...seen, r]);
  }
  if (v && typeof v === 'object' && !Array.isArray(v) && !('unit' in v) && !('colorSpace' in v)) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(sys, x, seen)]));
  }
  return v;
}

export function css(type: string, v: unknown): string {
  if (v && typeof v === 'object' && 'unit' in v) { const d = v as { value: number; unit: string }; return d.value === 0 ? '0' : `${d.value}${d.unit}`; }
  if (v && typeof v === 'object' && 'colorSpace' in v) {
    const c = v as { colorSpace: string; components: number[]; hex?: string; alpha?: number };
    return c.hex ?? `${c.colorSpace}(${c.components.join(' ')}${c.alpha !== undefined ? ` / ${c.alpha}` : ''})`;
  }
  if (type === 'fontFamily' || Array.isArray(v)) return (Array.isArray(v) ? v : [v]).map((f) => (/\s/.test(String(f)) ? `"${f}"` : String(f))).join(', ');
  return String(v);
}

// Path without the tier: semantic.surface.act → --surface-act.
export const varName = (path: string) => `--${(TIERS.includes(path.split('.')[0] as never) ? path.split('.').slice(1) : path.split('.')).join('-')}`;

// Pixels at the system's root size, to a hundredth (rem values to four places).
const pxOf = (v: unknown, rootPx: number) => {
  if (!v || typeof v !== 'object' || !('unit' in v)) return NaN;
  const d = v as { value: number; unit: string };
  return Math.round((d.unit === 'px' ? d.value : d.unit === 'rem' ? d.value * rootPx : NaN) * 100) / 100;
};
const rootPxOf = (sys: DesignSystem) => { const r = String((sys.ext.root as { default?: string } | undefined)?.default ?? '100%'); return r.endsWith('%') ? (parseFloat(r) / 100) * 16 : parseFloat(r); };

// A reference becomes var(), so changing a primitive changes every role that uses it. A typography token becomes its
// parts (-family, -size, -weight, -leading, -tracking, and its extensions).
export function systemCss(sys: DesignSystem): string {
  const L: string[] = [];
  const out = (name: string, type: string, v: unknown) => {
    const r = refOf(v);
    L.push(`  ${name}: ${r ? `var(${varName(r)})` : css(type, resolve(sys, v))};`);
  };
  for (const t of sys.tokens.values()) {
    if (t.type === 'typography') {
      const parts: Record<string, string> = { fontFamily: 'family', fontSize: 'size', fontWeight: 'weight', lineHeight: 'leading', letterSpacing: 'tracking' };
      for (const [k, v] of Object.entries(t.value as Record<string, unknown>)) out(`${varName(t.path)}-${parts[k] ?? k}`, k === 'fontFamily' ? 'fontFamily' : 'dimension', v);
      const e = (t.extensions?.[EXT] ?? {}) as Record<string, unknown>;
      L.push(`  ${varName(t.path)}-shift: ${e.baselineShift ? css('dimension', e.baselineShift) : '0'};`);
      if (e.textTransform) L.push(`  ${varName(t.path)}-transform: ${e.textTransform};`);
      if (e.fontVariantNumeric) L.push(`  ${varName(t.path)}-numeric: ${e.fontVariantNumeric};`);
    } else out(varName(t.path), t.type, t.value);
  }
  const root = (sys.ext.root as { default?: string } | undefined)?.default;
  return `/* Generated from ${sys.name}.tokens.json by homunc system. Do not edit: change the tokens. */\n${root ? `html { font-size: ${root}; }\n` : ''}:root {\n${L.join('\n')}\n}\n`;
}

export interface SystemFinding { kind: 'reference' | 'tier' | 'contrast' | 'baseline' | 'size' | 'focus' | 'unused' | 'median look'; detail: string; strength: 'firm' | 'soft' }

const DEFAULT_FONTS = /^(inter|geist|roboto|arial|system-ui|-apple-system)$/i;
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

export function lintSystem(sys: DesignSystem, stylesheet = ''): SystemFinding[] {
  const out: SystemFinding[] = [];
  const inCss = new Set([...stylesheet.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!));
  const rootPx = rootPxOf(sys);
  const refsIn = (v: unknown): string[] => { const r = refOf(v); if (r) return [r]; return v && typeof v === 'object' && !Array.isArray(v) ? Object.values(v).flatMap(refsIn) : []; };
  const used = new Set<string>();
  for (const t of sys.tokens.values()) {
    const tier = t.path.split('.')[0];
    for (const r of refsIn(t.value)) {
      used.add(r);
      if (!sys.tokens.has(r)) { out.push({ kind: 'reference', detail: `${t.path} refers to {${r}}, which doesn't exist`, strength: 'firm' }); continue; }
      const to = r.split('.')[0];
      // Tiers point down one step at a time: semantic to primitive; component to semantic (or holds its own value).
      if (tier === 'primitive') out.push({ kind: 'tier', detail: `${t.path}, a primitive, refers to {${r}}: primitives hold values`, strength: 'firm' });
      if (tier === 'semantic' && to !== 'primitive' && to !== 'semantic') out.push({ kind: 'tier', detail: `${t.path} refers to a ${to} token, {${r}}`, strength: 'firm' });
      if (tier === 'component' && to === 'primitive') out.push({ kind: 'tier', detail: `${t.path}, a component token, refers to the primitive {${r}}: go through a semantic token, or hold its own value`, strength: 'soft' });
    }
    if (tier === 'semantic' && !refsIn(t.value).length && t.type !== 'typography') out.push({ kind: 'tier', detail: `${t.path} holds a raw value (${css(t.type, t.value)}); semantic tokens name a primitive`, strength: 'soft' });
  }
  for (const t of sys.tokens.values()) if (t.path.startsWith('primitive.') && !used.has(t.path) && !inCss.has(varName(t.path))) out.push({ kind: 'unused', detail: `${t.path} is used by no semantic or component token${stylesheet ? ' and not in the stylesheet' : ''}`, strength: 'soft' });
  const val = (p: string) => { try { return resolve(sys, `{${p}}`); } catch { return undefined; } };
  for (const [fg, bg, what, min] of (sys.ext.contrast ?? []) as [string, string, string, number][]) {
    const a = val(fg) as { hex?: string } | undefined, b = val(bg) as { hex?: string } | undefined;
    if (!a?.hex || !b?.hex) { out.push({ kind: 'reference', detail: `contrast pair ${fg} on ${bg}: no colour to check`, strength: 'firm' }); continue; }
    const r = Number(contrastRatio(rgb(a.hex), rgb(b.hex)).toFixed(2));
    if (r < min) out.push({ kind: 'contrast', detail: `${what}: ${fg} on ${bg} is ${r}:1 (needs ${min}:1)`, strength: 'firm' });
  }
  // Line heights in half lines, spacing in quarter lines, no line height tighter than its text.
  const base = pxOf(val(String(refOf(sys.ext.baseline) ?? '')), rootPx);
  for (const t of sys.tokens.values()) {
    if (t.type === 'typography') {
      const v = resolve(sys, t.value) as Record<string, unknown>;
      const lh = pxOf(v.lineHeight, rootPx), fs = pxOf(v.fontSize, rootPx);
      if (base > 0 && Math.abs(lh / (base / 2) - Math.round(lh / (base / 2))) > 0.01) out.push({ kind: 'baseline', detail: `${t.path}: line height ${lh} px is off the ${base} px baseline`, strength: 'firm' });
      if (fs > lh) out.push({ kind: 'baseline', detail: `${t.path}: line height ${lh} px is tighter than its ${fs} px text`, strength: 'firm' });
      if (fs < 14) out.push({ kind: 'size', detail: `${t.path} is ${fs} px (14 px at least)`, strength: 'firm' });
    }
    if (base > 0 && t.path.startsWith('semantic.space.')) {
      const s = pxOf(resolve(sys, t.value), rootPx);
      if (Math.abs(s / (base / 4) - Math.round(s / (base / 4))) > 0.01) out.push({ kind: 'baseline', detail: `${t.path} is ${s} px, not a quarter of the ${base} px baseline`, strength: 'firm' });
    }
  }
  const body = val('semantic.type.body') as Record<string, unknown> | undefined;
  if (body && pxOf(body.fontSize, rootPx) < 16) out.push({ kind: 'size', detail: `body text is ${pxOf(body.fontSize, rootPx)} px (16 px for reading on a phone)`, strength: 'firm' });
  const control = pxOf(val('semantic.control.height'), rootPx);
  if (control < 44) out.push({ kind: 'size', detail: `controls are ${control} px tall (44 px to tap)`, strength: 'firm' });
  const fw = pxOf(val('semantic.focus.width'), rootPx);
  if (fw < 2) out.push({ kind: 'focus', detail: `the focus ring is ${fw} px (2 px at least)`, strength: 'firm' });
  for (const t of sys.tokens.values()) if (t.type === 'fontFamily' && DEFAULT_FONTS.test(String((t.value as string[])[0]))) out.push({ kind: 'median look', detail: `${t.path} is ${(t.value as string[])[0]}, the default most generated interfaces use`, strength: 'soft' });
  return out;
}

// Raw values in a stylesheet: colours and lengths written out instead of taken from tokens.
// Percentages, fr, vw, unitless numbers and 0 are layout arithmetic and pass. A line may carry `/* raw: why */` to keep
// a value on purpose.
export interface RawValue { line: number; value: string; text: string }
export function lintCss(source: string): RawValue[] {
  const out: RawValue[] = [];
  const lines = source.split('\n');
  let inComment = false;
  lines.forEach((line, i) => {
    let s = line;
    if (inComment) { const end = s.indexOf('*/'); if (end < 0) return; s = s.slice(end + 2); inComment = false; }
    if (/\/\*\s*raw:/.test(s)) return;
    s = s.replace(/\/\*.*?\*\//g, '');
    const open = s.indexOf('/*'); if (open >= 0) { s = s.slice(0, open); inComment = true; }
    if (/^\s*@media/.test(s)) return;                     // media queries can't use custom properties
    s = s.replace(/url\([^)]*\)/g, '').replace(/"[^"]*"|'[^']*'/g, '');
    for (const m of s.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(|(?<![\w-])-?\d*\.?\d+(?:px|rem|em)\b/g)) {
      if (/^-?0+(?:\.0+)?(?:px|rem|em)$/.test(m[0])) continue;
      out.push({ line: i + 1, value: m[0].replace(/\($/, '()'), text: line.trim().slice(0, 100) });
    }
  });
  return out;
}

// The prose must carry its sections in the format's order.
export function designMd(sys: DesignSystem, prose: string, components: Record<string, Record<string, string>> = {}): string {
  const key = (p: string) => p.split('.').slice(1).join('-');
  const y = (s: string) => (/^[\w.-]+$/.test(s) && !/^\d/.test(s) ? s : JSON.stringify(s));
  const L = ['---', 'version: alpha', `name: ${y(sys.name)}`, ...(sys.description ? [`description: ${JSON.stringify(sys.description.split('. ')[0]!.replace(/\.?$/, '.'))}`] : []), 'colors:'];
  // A token whose reference doesn't resolve is left out here; the lint reports it.
  const tryResolve = (v: unknown) => { try { return resolve(sys, v); } catch { return undefined; } };
  for (const t of sys.tokens.values()) if (t.type === 'color' && t.path.startsWith('semantic.')) { const v = tryResolve(t.value); if (v) L.push(`  ${key(t.path.replace('semantic.', 'x.'))}: "${css('color', v)}"`); }
  L.push('typography:');
  for (const t of sys.tokens.values()) if (t.type === 'typography') {
    const v = resolve(sys, t.value) as Record<string, unknown>;
    L.push(`  ${t.path.split('.').pop()}:`, `    fontFamily: ${JSON.stringify((v.fontFamily as string[])[0])}`, `    fontSize: ${css('dimension', v.fontSize)}`,
      `    fontWeight: ${v.fontWeight}`, `    lineHeight: ${css('dimension', v.lineHeight)}`, `    letterSpacing: ${css('dimension', v.letterSpacing)}`);
  }
  L.push('rounded:', '  none: 0px', 'spacing:');
  for (const t of sys.tokens.values()) if (t.path.startsWith('semantic.space.')) L.push(`  ${t.path.split('.').pop()}: ${css('dimension', resolve(sys, t.value))}`);
  if (Object.keys(components).length) {
    L.push('components:');
    for (const [c, props] of Object.entries(components)) { L.push(`  ${c}:`); for (const [k, v] of Object.entries(props)) L.push(`    ${k}: ${JSON.stringify(v)}`); }
  }
  L.push('---', '', '');
  return L.join('\n') + prose.trim() + '\n';
}

export const DESIGN_MD_SECTIONS = ['Overview', 'Colors', 'Typography', 'Layout', 'Elevation & Depth', 'Shapes', 'Components', "Do's and Don'ts"];
export function proseSections(prose: string): { missing: string[]; outOfOrder: boolean; duplicate: string[] } {
  const found = [...prose.matchAll(/^## (.+)$/gm)].map((m) => m[1]!.trim());
  const known = found.filter((f) => DESIGN_MD_SECTIONS.includes(f));
  const idx = known.map((k) => DESIGN_MD_SECTIONS.indexOf(k));
  return { missing: DESIGN_MD_SECTIONS.filter((s) => !found.includes(s)), outOfOrder: idx.some((v, i) => i > 0 && v < idx[i - 1]!), duplicate: found.filter((f, i) => found.indexOf(f) !== i) };
}
