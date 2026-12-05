// Design lint: deterministic rules over the design facts.
// A rule fails only against an existing standard: WCAG, a declared or default type limit, a declared palette or spacing
// scale. Lint can fail a build; the review never does.
import { contrastRatio, parseColor, type RGB } from '@dxts/core/contrast.ts';
import { foldSizes, nearestPassingColour, nearestStep, toHex } from '@dxts/core/targets.ts';
import type { DesignFacts } from './facts.ts';

export interface DesignStandards {
  maxFontSizes?: number;           // default 8, used when no type scale is declared
  typeScale?: number[];            // px
  palette?: string[];              // CSS colours; default: the :root custom property colours
  spaceScale?: number[];           // px; default: --space-* custom properties, if any
}

export interface LintResult {
  rule: 'contrast' | 'font-sizes' | 'palette' | 'spacing' | 'single-entry-point' | 'primary-action' | 'focus-visible';
  ok: boolean;
  skipped?: string;
  message: string;
  evidence: string[];
  suggestions: string[];
}

const key = (css: string) => parseColor(css).rgb.join(',');
const near = (a: string, b: string) => parseColor(a).rgb.every((v, i) => Math.abs(v - parseColor(b).rgb[i]!) <= 2);

// Custom property values arrive as written, so only hex and rgb() are accepted.
function toRgb(value: string): string | null {
  const v = value.trim();
  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1]!.length === 3 ? [...hex[1]!].map((c) => c + c).join('') : hex[1]!;
    return `rgb(${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)})`;
  }
  return /^rgba?\(/.test(v) ? v : null;
}

export function lintDesign(f: DesignFacts, standards: DesignStandards = {}): LintResult[] {
  const out: LintResult[] = [];

  // WCAG 2 AA: 4.5:1 for body text, 3:1 for large text.
  const fails = f.contrastPairs.filter((p) => p.ratio < (p.large ? 3 : 4.5));
  const named = Object.entries(f.cssVariables).flatMap(([name, v]) => { const c = toRgb(v); return c ? [{ name, rgb: parseColor(c).rgb }] : []; });
  out.push({ rule: 'contrast', ok: fails.length === 0,
    message: fails.length ? `${fails.length} text colour pairs under WCAG AA` : 'all text meets WCAG AA contrast',
    evidence: fails.map((p) => `${p.ratio.toFixed(2)}:1 at ${p.sizePx} px (needs ${p.large ? 3 : 4.5}:1): ${p.samples.join(', ')}`),
    suggestions: fails.map((p) => {
      const need = p.large ? 3 : 4.5, fg = parseColor(p.color).rgb, bg = parseColor(p.background).rgb;
      const target = nearestPassingColour(fg, bg, need);
      const dist = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      const fromPalette = named.filter((c) => contrastRatio(c.rgb, bg) >= need).sort((a, b) => dist(a.rgb, fg) - dist(b.rgb, fg))[0];
      const parts = [target ? `${toHex(fg)} → ${toHex(target)} (${contrastRatio(target, bg).toFixed(2)}:1, same hue)` : `no shade of ${toHex(fg)} reaches ${need}:1`];
      if (fromPalette) parts.push(`or ${fromPalette.name} ${toHex(fromPalette.rgb)} (${contrastRatio(fromPalette.rgb, bg).toFixed(2)}:1) from the palette`);
      return `${p.samples[0]}: ${parts.join(', ')}`;
    }) });

  const sizes = f.fontSizes.map((s) => s.value);
  if (standards.typeScale?.length) {
    const off = f.fontSizes.filter((s) => !standards.typeScale!.some((t) => Math.abs(t - s.value) < 0.5));
    out.push({ rule: 'font-sizes', ok: off.length === 0, message: off.length ? `${off.length} font sizes off the type scale` : 'all font sizes on the type scale',
      evidence: off.map((s) => `${s.value} px ×${s.count}: ${s.samples.join(', ')}`),
      suggestions: off.map((s) => `${s.value} px → ${nearestStep(s.value, standards.typeScale!)} px (${s.samples.join(', ')})`) });
  } else {
    const max = standards.maxFontSizes ?? 8;
    const fold = sizes.length > max ? foldSizes(f.fontSizes, max) : new Map<number, number>();
    out.push({ rule: 'font-sizes', ok: sizes.length <= max, message: `${sizes.length} distinct font sizes (limit ${max})`,
      evidence: [sizes.map((s) => `${s} px`).join(', ')],
      suggestions: [...fold].map(([from, to]) => `${from} px → ${to} px (${f.fontSizes.find((s) => s.value === from)!.samples.join(', ')})`) });
  }

  const declared = standards.palette ?? Object.values(f.cssVariables).map(toRgb).filter((c): c is string => c !== null);
  if (declared.length === 0) {
    out.push({ rule: 'palette', ok: true, skipped: 'no palette declared', message: `${f.textColours.length + f.fillColours.length} colours in use`, evidence: [], suggestions: [] });
  } else {
    const used = [...f.textColours, ...f.fillColours, ...f.borderColours].filter((c) => parseColor(c.value).alpha > 0);
    const off = used.filter((c) => !declared.some((d) => near(c.value, d)));
    const unique = [...new Map(off.map((c) => [key(c.value), c])).values()];
    const dist = (a: string, b: string) => { const x = parseColor(a).rgb, y = parseColor(b).rgb; return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
    const varOf = (rgb: string) => Object.entries(f.cssVariables).find(([, v]) => { const c = toRgb(v); return c !== null && near(c, rgb); })?.[0];
    out.push({ rule: 'palette', ok: unique.length === 0, message: unique.length ? `${unique.length} colours off the palette` : 'all colours on the palette',
      evidence: unique.map((c) => `${c.value} ×${c.count}${c.samples.length ? `: ${c.samples.join(', ')}` : ''}`),
      suggestions: unique.map((c) => {
        const to = declared.reduce((a, b) => (dist(b, c.value) < dist(a, c.value) ? b : a));
        const name = varOf(to);
        return `${toHex(parseColor(c.value).rgb)} → ${name ? `${name} ` : ''}${toHex(parseColor(to).rgb)}`;
      }) });
  }

  const scale = standards.spaceScale ?? Object.entries(f.cssVariables).filter(([k]) => k.startsWith('--space'))
    .map(([, v]) => parseFloat(v)).filter((v) => Number.isFinite(v));
  if (scale.length === 0) {
    out.push({ rule: 'spacing', ok: true, skipped: 'no spacing scale declared', message: `${f.spacing.length} spacing values in use`,
      evidence: [f.spacing.map((s) => `${s.value}`).join(', ')], suggestions: [] });
  } else {
    const off = f.spacing.filter((s) => !scale.some((v) => Math.abs(v - s.value) < 0.5));
    out.push({ rule: 'spacing', ok: off.length === 0, message: off.length ? `${off.length} spacing values off the scale` : 'all spacing on the scale',
      evidence: off.map((s) => `${s.value} px ×${s.count}`), suggestions: off.map((s) => `${s.value} px → ${nearestStep(s.value, scale)} px`) });
  }

  // The largest text in the first viewport is unique and at least 1.2 times the next size.
  const inView = f.text.filter((t) => t.box.y < f.viewport.height && t.box.y + t.box.height > 0);
  const bySize = [...new Set(inView.map((t) => t.font.sizePx))].sort((a, b) => b - a);
  const top = bySize[0], next = bySize[1];
  const atTop = inView.filter((t) => t.font.sizePx === top);
  const ratio = top && next ? top / next : Infinity;
  const entry = inView.find((t) => t.headingLevel === 1) ?? atTop[0];
  const entryOk = top !== undefined && atTop.length === 1 && ratio >= 1.2;
  const rivals = entry ? inView.filter((t) => t.id !== entry.id) : [];
  const rivalTop = rivals.length ? Math.max(...rivals.map((t) => t.font.sizePx)) : 0;
  const entrySuggestions = !entryOk && entry && rivalTop > 0 ? [
    `"${entry.text}" from ${entry.font.sizePx} px to at least ${Math.ceil(1.2 * rivalTop)} px (1.2 × ${rivalTop} px, the next largest: ${rivals.filter((t) => t.font.sizePx === rivalTop).map((t) => `"${t.text}"`).join(', ')})`,
    `or keep it and bring everything else in the first viewport to at most ${Math.floor(entry.font.sizePx / 1.2)} px`,
  ] : [];
  out.push({ rule: 'single-entry-point', ok: entryOk, suggestions: entrySuggestions,
    message: top === undefined ? 'no text in the first viewport'
      : `largest text ${top} px ×${atTop.length}, ${ratio === Infinity ? 'nothing else' : `${ratio.toFixed(2)} times the next size (${next} px)`}`,
    evidence: atTop.map((t) => `"${t.text}"`).concat(next ? inView.filter((t) => t.font.sizePx === next).map((t) => `next: "${t.text}"`) : []) });

  const groups = new Map<string, typeof f.buttons>();
  for (const b of f.buttons.filter((x) => !x.opens)) groups.set(b.group, [...(groups.get(b.group) ?? []), b]);
  const flat = [...groups.values()].filter((g) => g.length >= 2 && new Set(g.map((b) => b.signature)).size === 1);
  out.push({ rule: 'primary-action', ok: flat.length === 0,
    message: flat.length ? `${flat.length} button groups where every button looks the same` : 'every button group has a distinct primary action',
    evidence: flat.map((g) => g.map((b) => `"${b.text}"`).join(' and ')),
    suggestions: flat.map((g) => {
      const primary = g.find((b) => b.submit) ?? g[0]!;
      const others = g.filter((b) => b !== primary).map((b) => `"${b.text}"`).join(', ');
      return `fill "${primary.text}"${primary.submit ? ' (it submits the form)' : ''} so it stands out from ${others}`;
    }) });

  return out;
}
