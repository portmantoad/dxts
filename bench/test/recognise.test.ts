import assert from 'node:assert/strict';
import { it } from 'node:test';
import { LEGIBILITY, legibleRadiusDeg } from '@dxts/perceive/attention/legibility.ts';
import { radiusPx, sizeDeg } from '@dxts/perceive/attention/visual-field.ts';
import { parseBmp } from '@dxts/perceive/bitmap.ts';
import { cueColour, guidanceMap } from '../src/calibrate/vsgui10k.ts';
import type { PerceivedElement } from '@dxts/perceive/perceive/extract.ts';
import { legibleUnits, recognisedUnits, recognitionReach, RECOGNISE } from '@dxts/perceive/perceive/perceive.ts';

const viewing = { distanceCm: 50, zoom: 1 };
const line = (x: number): PerceivedElement => ({
  id: 0, selector: 'p', tag: 'p', role: 'text', kind: 'text', native: false, text: 'Account settings', landmarks: [],
  words: [{ text: 'Account', box: { x, y: 100, width: 56, height: 17 } }, { text: 'settings', box: { x: x + 60, y: 100, width: 56, height: 17 } }],
  box: { x, y: 100, width: 116, height: 17 }, font: { family: 'x', sizePx: 14, weight: 400, capHeightPx: 10, xHeightPx: 7 },
  color: 'rgb(0, 0, 0)', background: 'rgb(255, 255, 255)', filled: false,
} as unknown as PerceivedElement);

it('a word being looked for is recognised out to RECOGNISE times the radius at which it can be read', () => {
  const el = line(0);
  const w = el.words[0]!;
  const r = legibleRadiusDeg({ spacingDeg: sizeDeg(w.box.width / 7, viewing), capHeightDeg: sizeDeg(10, viewing) }, 1, LEGIBILITY);
  const centre = { x: w.box.x + w.box.width / 2, y: 108.5 };
  const at = (deg: number) => [{ x: centre.x + radiusPx(deg, viewing), y: centre.y }];
  // Twice the reading radius: too far to read, near enough to recognise.
  assert.deepEqual(legibleUnits(el, [el], at(2 * r), viewing, 1).includes(0), false);
  assert.deepEqual(recognisedUnits(el, [0], at(2 * r), viewing, 1), [0]);
  assert.deepEqual(recognisedUnits(el, [0], at(RECOGNISE * r * 1.05), viewing, 1), []);
  assert.deepEqual(recognisedUnits(el, [1], at(0), viewing, 1), [1]);
  assert.deepEqual(recognisedUnits(el, [], at(0), viewing, 1), []);
});

it('a 24-bit BMP reads top-down and bottom-up, with row padding', () => {
  const bmp = (height: number) => {
    const w = 3, h = Math.abs(height), stride = 12;           // 3 px × 3 bytes, padded to 12
    const b = Buffer.alloc(54 + stride * h);
    b.write('BM', 0, 'latin1'); b.writeUInt32LE(54, 10); b.writeInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(height, 22);
    b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(0, 30);
    // Row 0 in file order: blue, green, red (BGR bytes); row 1: white.
    [[255, 0, 0], [0, 255, 0], [0, 0, 255]].forEach((p, i) => p.forEach((v, k) => { b[54 + i * 3 + k] = v; }));
    for (let i = 0; i < 9; i++) b[54 + stride + i] = 255;
    return b;
  };
  const top = parseBmp(bmp(-2));
  assert.deepEqual([...top.rgb.slice(0, 9)], [0, 0, 255, 0, 255, 0, 255, 0, 0]);
  const bottom = parseBmp(bmp(2));
  assert.deepEqual([...bottom.rgb.slice(0, 3)], [255, 255, 255]);
  assert.deepEqual([...bottom.rgb.slice(9, 12)], [0, 0, 255]);
});

it('colour cues read through typos and shades, and a lone word of the right length guides most', () => {
  assert.deepEqual(cueColour('whtie'), [250, 250, 250]);
  assert.ok(cueColour('light blue')![2] > cueColour('blue')![2] - 1 && cueColour('light blue')![0] > cueColour('blue')![0]);
  assert.equal(cueColour('multicolor'), undefined);
  assert.equal(cueColour('red and white'), undefined);
  const el = (id: number, words: string[]): PerceivedElement => ({ ...line(0), id, words: words.map((text) => ({ text, box: { x: 0, y: 0, width: 10, height: 10 } })) } as PerceivedElement);
  const g = guidanceMap([el(0, ['Play']), el(1, ['Settings', 'and', 'privacy']), el(2, ['Plan'])], 'Play');
  assert.equal(g.get(0), 1);
  assert.equal(g.get(2), 1);                                  // same length: shape can't tell them apart
  assert.ok(g.get(1)! < 0.35);                                // only "and", 3 letters, inside a longer line, at half
});

it('faint text is recognised no further than it can be read: the reach falls from 4.5:1 to none at 2.5:1', () => {
  assert.equal(recognitionReach(4.5), RECOGNISE); assert.equal(recognitionReach(21), RECOGNISE);
  assert.equal(recognitionReach(2.5), 1); assert.equal(recognitionReach(1.5), 1);
  const mid = recognitionReach(3.35); assert.ok(mid > 1 && mid < RECOGNISE, `${mid}`);
  // Light grey on white, 2.5:1: twice the reading radius is too far for it.
  const faint = { ...line(0), color: 'rgb(162, 162, 162)' } as PerceivedElement;
  const w = faint.words[0]!;
  const r = legibleRadiusDeg({ spacingDeg: sizeDeg(w.box.width / 7, viewing), capHeightDeg: sizeDeg(10, viewing) }, 1, LEGIBILITY);
  const at = [{ x: w.box.x + w.box.width / 2 + radiusPx(2 * r, viewing), y: 108.5 }];
  assert.deepEqual(recognisedUnits(faint, [0], at, viewing, 1), []);
  assert.deepEqual(recognisedUnits(line(0), [0], at, viewing, 1), [0]);
});
