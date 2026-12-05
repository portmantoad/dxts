// Arial from 8 to 48 px, measured in Chromium. Independent check: Legge's visual span, about five letters either side
// of fixation above the critical print size (x-height about 0.2°), fewer below it.
import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { legibleRadiusDeg, crowdingRadiusDeg, acuityRadiusDeg } from '@dxts/perceive/attention/legibility.ts';
import { radiusPx, sizeDeg, type Viewing } from '@dxts/perceive/attention/visual-field.ts';
import { measureFontInPage } from '@dxts/perceive/perceive/font-metrics.ts';

const SIZES = [8, 11, 14, 16, 20, 24, 32, 48];
const WORDS = 'the quick brown fox jumps over the lazy dog account settings change email cancel subscription'.split(' ');
const TYPICAL: Viewing = { distanceCm: 50, zoom: 1 };
const MARGUERITE: Viewing = { distanceCm: 55, zoom: 2 };

interface Row { size: number; spacingPx: number; capHeightPx: number; xHeightPx: number }
let browser: Browser;
let rows: Row[];

before(async () => {
  browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent('<body style="margin:0">' + SIZES.map((s) =>
    `<p data-size="${s}" style="font:400 ${s}px Arial;white-space:nowrap">${WORDS.map((w) => `<span>${w}</span>`).join(' ')}</p>`,
  ).join('') + '</body>');
  const measured = await page.evaluate(() => [...document.querySelectorAll('p')].map((p) => ({
    size: Number((p as HTMLElement).dataset.size),
    spacings: [...p.querySelectorAll('span')].map((s) => s.getBoundingClientRect().width / s.textContent!.length),
  })));
  rows = [];
  for (const m of measured) {
    const metrics = await page.evaluate(measureFontInPage, `400 ${m.size}px Arial`);
    const sorted = [...m.spacings].sort((a, b) => a - b);
    rows.push({ size: m.size, spacingPx: sorted[Math.floor(sorted.length / 2)]!, ...metrics });
  }
});

after(async () => { await browser?.close(); });

function radius(row: Row, v: Viewing, acuity: number) {
  const word = { spacingDeg: sizeDeg(row.spacingPx, v), capHeightDeg: sizeDeg(row.capHeightPx, v) };
  const deg = legibleRadiusDeg(word, acuity);
  return { deg, px: radiusPx(deg, v), letters: radiusPx(deg, v) / row.spacingPx, word };
}

it('crowding, not acuity, limits reading at typical acuity for every size', () => {
  for (const row of rows) {
    const { word } = radius(row, TYPICAL, 1);
    assert.ok(crowdingRadiusDeg(word.spacingDeg) < acuityRadiusDeg(word.capHeightDeg, 1), `${row.size} px`);
  }
});

it('reproduces the visual span: 4 to 5 letters either side above the critical print size, growing with size', () => {
  let previous = 0;
  for (const row of rows) {
    const { letters } = radius(row, TYPICAL, 1);
    assert.ok(letters > previous, `${row.size} px: the span in letters grows with size toward its limit`);
    previous = letters;
    if (sizeDeg(row.xHeightPx, TYPICAL) >= 0.2) assert.ok(letters >= 4 && letters <= 5, `${row.size} px: ${letters.toFixed(2)} letters`);
  }
});

it('matches the examples in the spec', () => {
  const at = (size: number) => rows.find((r) => r.size === size)!;
  const r14 = radius(at(14), TYPICAL, 1), r32 = radius(at(32), TYPICAL, 1);
  assert.ok(Math.abs(r14.deg - 0.8) < 0.05, `14 px: ${r14.deg.toFixed(3)}°`);
  assert.ok(Math.abs(r14.px - 27) < 2, `14 px: ${r14.px.toFixed(1)} px`);
  assert.ok(Math.abs(r32.deg - 2.1) < 0.05, `32 px: ${r32.deg.toFixed(3)}°`);
  assert.ok(Math.abs(r32.px - 70) < 3, `32 px: ${r32.px.toFixed(1)} px`);
});

it('Marguerite (acuity 0.3, zoom 2) is limited by acuity on small text and by crowding from 16 px up', () => {
  const at = (size: number) => radius(rows.find((r) => r.size === size)!, MARGUERITE, 0.3);
  assert.ok(at(8).deg < 0, `8 px: unreadable even when fixated (${at(8).deg.toFixed(2)}°)`);
  assert.ok(Math.abs(at(11).px - 13) < 1.5, `11 px: ${at(11).px.toFixed(1)} CSS px`);
  assert.ok(Math.abs(at(14).px - 27) < 2, `14 px: ${at(14).px.toFixed(1)} CSS px`);
  for (const size of [8, 11, 14]) {
    const { word } = at(size);
    assert.ok(acuityRadiusDeg(word.capHeightDeg, 0.3) < crowdingRadiusDeg(word.spacingDeg), `${size} px: acuity binds`);
  }
  for (const size of [16, 20, 24, 32, 48]) {
    const { word } = at(size);
    assert.ok(crowdingRadiusDeg(word.spacingDeg) <= acuityRadiusDeg(word.capHeightDeg, 0.3), `${size} px: crowding binds`);
  }
});

it('at acuity 0.3 without zoom, 14 px text is unreadable even when fixated', () => {
  const r = radius(rows.find((row) => row.size === 14)!, TYPICAL, 0.3);
  assert.ok(r.deg < 0, `radius ${r.deg.toFixed(2)}°`);
});
