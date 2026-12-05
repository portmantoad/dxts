// Font measurements taken in the page.
// Passed to page.evaluate, so they must stay self-contained.

export interface FontMetrics {
  capHeightPx: number;
  xHeightPx: number;
}

// `font` is a CSS font shorthand, e.g. "400 14px Arial".
export function measureFontInPage(font: string): FontMetrics {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) throw new Error('no 2d canvas');
  ctx.font = font;
  return {
    capHeightPx: ctx.measureText('H').actualBoundingBoxAscent,
    xHeightPx: ctx.measureText('x').actualBoundingBoxAscent,
  };
}
