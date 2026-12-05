// WCAG 2 relative luminance and contrast ratio.

export type RGB = [number, number, number];

// The forms Chrome reports a computed colour in (relative colour syntax computes to color(srgb …)), by CSS Color 4,
// clipped to sRGB. Anything else throws rather than guess.
export function parseColor(css: string): { rgb: RGB; alpha: number } {
  const other = modernColor(css);
  if (other) return other;
  const m = css.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/);
  if (!m) throw new Error(`unparsed colour: ${css}`);
  const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  return { rgb: [Number(m[1]), Number(m[2]), Number(m[3])], alpha: a };
}

function modernColor(css: string): { rgb: RGB; alpha: number } | null {
  const m = css.trim().match(/^(color|oklab|oklch)\(\s*(?:(srgb|srgb-linear|display-p3)\s+)?([^)/]+?)\s*(?:\/\s*([\d.]+%?|none))?\s*\)$/);
  if (!m) return null;
  const [, fn, space, body, alphaText] = m;
  if (fn === 'color' && !space) return null;
  const num = (t: string, percentOf = 1) => (t === 'none' ? 0 : t.endsWith('%') ? (parseFloat(t) / 100) * percentOf : parseFloat(t));
  const parts = body!.split(/\s+/);
  if (parts.length !== 3) return null;
  const alpha = alphaText === undefined ? 1 : num(alphaText);
  const encode = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
  const decode = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  let lin: [number, number, number];
  if (fn === 'color') {
    const v = parts.map((p) => num(p)) as [number, number, number];
    if (space === 'srgb') lin = v.map(decode) as [number, number, number];
    else if (space === 'srgb-linear') lin = v;
    else {                                                     // display-p3: its own primaries, sRGB's transfer curve
      const [r, g, b] = v.map(decode) as [number, number, number];
      lin = [1.2249401 * r - 0.2249404 * g, -0.0420569 * r + 1.0420571 * g, -0.0196376 * r - 0.0786361 * g + 1.0982735 * b];
    }
  } else {
    const L = num(parts[0]!), x = num(parts[1]!, 0.4), y = num(parts[2]!, fn === 'oklab' ? 0.4 : 1);
    const [a, b] = fn === 'oklab' ? [x, y] : [x * Math.cos((y * Math.PI) / 180), x * Math.sin((y * Math.PI) / 180)];
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3,
      s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    lin = [4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s];
  }
  const rgb = lin.map((c) => Math.round(Math.min(1, Math.max(0, encode(Math.min(1, Math.max(0, c))))) * 255)) as RGB;
  return { rgb, alpha };
}

export function luminance([r, g, b]: RGB): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatio(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
