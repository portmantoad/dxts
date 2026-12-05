import assert from 'node:assert/strict';
import { it } from 'node:test';
import { eccentricityDeg, pxPerDegree, radiusPx, sizeDeg } from '@dxts/perceive/attention/visual-field.ts';
import { acuityRadiusDeg, crowdingRadiusDeg, isLegible, LEGIBILITY, legibleRadiusDeg } from '@dxts/perceive/attention/legibility.ts';

const close = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a}, want ${b} ± ${tol}`);

it('about 33 CSS px per degree at 50 cm and zoom 1, half that at zoom 2', () => {
  close(pxPerDegree({ distanceCm: 50, zoom: 1 }), 33.0, 0.05, '50 cm, zoom 1');
  close(pxPerDegree({ distanceCm: 50, zoom: 2 }), 16.5, 0.05, '50 cm, zoom 2');
  close(pxPerDegree({ distanceCm: 55, zoom: 1.5 }), 24.2, 0.05, '55 cm, zoom 1.5');
});

it('eccentricity and radius are inverses, and small sizes convert linearly', () => {
  const v = { distanceCm: 55, zoom: 1.5 };
  for (const e of [0.5, 2, 10, 30]) close(eccentricityDeg(radiusPx(e, v), 0, v), e, 1e-9, `round trip at ${e}°`);
  close(eccentricityDeg(30, 40, v), eccentricityDeg(50, 0, v), 1e-12, 'distance, not direction');
  close(sizeDeg(24.19, v), 1, 0.005, 'one degree of px');
});

it('crowding: radius = spacing / b - phi0', () => {
  close(crowdingRadiusDeg(0.2), 0.8, 1e-12, 'p = 0.2°');
  assert.ok(crowdingRadiusDeg(0.03) < 0, 'letters packed tighter than b * phi0 are crowded even when fixated');
  close(crowdingRadiusDeg(0.2, { ...LEGIBILITY, bouma: 0.3 }), 0.2 / 0.3 - 0.2, 1e-12, 'b can be overridden');
});

it('acuity: radius = E2 * (h * acuity / 0.1 - 1), scaling with acuity', () => {
  close(acuityRadiusDeg(0.3, 1), 2.3 * 2, 1e-12, 'h = 0.3°, typical acuity');
  assert.ok(acuityRadiusDeg(0.3, 0.3) < 0, 'h = 0.3° is below the threshold at acuity 0.3');
  assert.equal(acuityRadiusDeg(0.3, 0), -Infinity, 'acuity 0 (screen reader) reads nothing by eye');
});

it('a word is legible when both tests pass, and the tighter one decides', () => {
  const word = { spacingDeg: 0.2, capHeightDeg: 0.3 };
  close(legibleRadiusDeg(word, 1), 0.8, 1e-12, 'crowding binds at typical acuity');
  assert.ok(isLegible(word, 0.8, 1) && !isLegible(word, 0.81, 1), 'edge at 0.8°');
  close(legibleRadiusDeg(word, 0.4), 2.3 * (0.3 * 0.4 / 0.1 - 1), 1e-12, 'acuity binds at 0.4');
});
