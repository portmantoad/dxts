// Converts between CSS px on the page and degrees of visual angle.

import type { AbilityProfile } from '@dxts/core/types.ts';

const CSS_PX_CM = 2.54 / 96;
const RAD = Math.PI / 180;

export interface Viewing {
  distanceCm: number;
  zoom: number;                     // a CSS px is `zoom` times bigger on screen
  pxMm?: number;                    // mm: 0.265 (96 per inch) unless a phone's
}

export const viewingOf = (a: AbilityProfile): Viewing => ({ distanceCm: a.senses.viewingDistanceCm, zoom: a.senses.zoom,
  ...(a.senses.device ? { pxMm: a.senses.device.cssPxMm } : {}) });
// cm
const pxCm = ({ zoom, pxMm }: Viewing) => (pxMm !== undefined ? pxMm / 10 : CSS_PX_CM) * zoom;

// About 33 at 50 cm and zoom 1.
export function pxPerDegree(v: Viewing): number {
  return (v.distanceCm * Math.tan(RAD)) / pxCm(v);
}

// dx, dy in CSS px
export function eccentricityDeg(dxPx: number, dyPx: number, v: Viewing): number {
  return Math.atan((Math.hypot(dxPx, dyPx) * pxCm(v)) / v.distanceCm) / RAD;
}

// For a small extent near the line of sight.
export function sizeDeg(sizePx: number, v: Viewing): number {
  return (2 * Math.atan((sizePx * pxCm(v)) / (2 * v.distanceCm))) / RAD;
}

export function radiusPx(eccentricity: number, v: Viewing): number {
  return (v.distanceCm * Math.tan(eccentricity * RAD)) / pxCm(v);
}
