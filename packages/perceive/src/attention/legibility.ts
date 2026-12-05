// A word is legible from a fixation when both hold:
// crowding: letter spacing p >= b * (E + phi0)
// acuity: cap height h >= 0.1 deg * (1 + E / 2.3) / acuity
// E is the eccentricity of the word's centre. Constants come from published data, not the fixtures.

export interface LegibilityConstants {
  bouma: number;                    // 0.20 reproduces Legge's visual span of about five letters either side
  phi0Deg: number;                  // Bouma law's foveal offset
  fovealLetterDeg: number;          // Strasburger's normalisation of Anstis
  e2Deg: number;                    // Anstis, via Strasburger
}

export const LEGIBILITY: Readonly<LegibilityConstants> = {
  bouma: 0.2,
  phi0Deg: 0.2,
  fovealLetterDeg: 0.1,
  e2Deg: 2.3,
};

// Calibration checks only: runs fn with constants changed, then puts them back. Calls in flight elsewhere see the
// change.
export async function withLegibility<T>(changes: Partial<LegibilityConstants>, fn: () => Promise<T>): Promise<T> {
  const saved = { ...LEGIBILITY };
  Object.assign(LEGIBILITY as LegibilityConstants, changes);
  try { return await fn(); } finally { Object.assign(LEGIBILITY as LegibilityConstants, saved); }
}

export interface WordGeometry {
  spacingDeg: number;               // centre-to-centre
  capHeightDeg: number;
}

// Negative: not even when fixated.
export function crowdingRadiusDeg(spacingDeg: number, c: LegibilityConstants = LEGIBILITY): number {
  return spacingDeg / c.bouma - c.phi0Deg;
}

// Negative: not even when fixated.
export function acuityRadiusDeg(capHeightDeg: number, acuity: number, c: LegibilityConstants = LEGIBILITY): number {
  if (acuity <= 0) return -Infinity;
  return c.e2Deg * ((capHeightDeg * acuity) / c.fovealLetterDeg - 1);
}

export function legibleRadiusDeg(word: WordGeometry, acuity: number, c: LegibilityConstants = LEGIBILITY): number {
  return Math.min(crowdingRadiusDeg(word.spacingDeg, c), acuityRadiusDeg(word.capHeightDeg, acuity, c));
}

export function isLegible(word: WordGeometry, eccentricity: number, acuity: number,
  c: LegibilityConstants = LEGIBILITY): boolean {
  return eccentricity <= legibleRadiusDeg(word, acuity, c);
}
