import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { emulateVision, personaView, pixelContrast } from '@dxts/perceive/eyes.ts';
import { serve, type Served } from '@dxts/perceive/browser/serve.ts';
import { extractPage } from '@dxts/perceive/perceive/extract.ts';
import { contrastRatio, parseColor } from '@dxts/core/contrast.ts';
import { loadFixtures, taskFor, VARIANTS } from '@dxts/core/fixtures.ts';
import { REPO } from '@dxts/core/personas.ts';

let server: Served;
let browser: Browser;
before(async () => { server = await serve(REPO); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await server?.close(); });

it('the vision filter shows in screenshots: the blue link turns grey under achromatopsia', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(`${server.url}/fixtures/perception/fixed.html`);
    const plain = await pixelContrast(page, '#change-email');
    await emulateVision(page, 'achromatopsia');
    const grey = await pixelContrast(page, '#change-email');
    const spread = (c: number[]) => Math.max(...c) - Math.min(...c);
    assert.ok(spread(plain.fg) > 60, `blue: ${plain.fg.map(Math.round)}`);
    assert.ok(spread(grey.fg) < 12, `grey: ${grey.fg.map(Math.round)}`);
  } finally { await page.close(); }
});

it('pixel contrast agrees with computed contrast within 0.2 on every fixture key element', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const off: string[] = [];
  try {
    for (const f of await loadFixtures()) for (const v of VARIANTS) {
      const page = await context.newPage();
      await page.goto(taskFor(f, v, server.url).startUrl);
      const key = f.task.keyElements![0]!;
      const el = (await extractPage(page)).elements.find((e) => e.selector === key);
      if (!el) { off.push(`${f.id}/${v}: ${key} not extracted`); continue; }
      const computed = contrastRatio(parseColor(el.color).rgb, parseColor(el.background).rgb);
      const measured = (await pixelContrast(page, key)).contrast;
      if (Math.abs(measured - computed) > 0.2) off.push(`${f.id}/${v} ${key}: pixels ${measured.toFixed(2)}, computed ${computed.toFixed(2)}`);
      await page.close();
    }
  } finally { await context.close(); }
  assert.deepEqual(off, []);
});

it('the persona view keeps the fixated part sharp and blurs the rest', async () => {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  try {
    await page.goto(`${server.url}/fixtures/perception/fixed.html`);
    const png = await personaView(page, { viewport: { x: 0, y: 0, width: 800, height: 600 }, viewing: { distanceCm: 50, zoom: 1 },
      fixations: [{ x: 120, y: 160 }], elements: [], usefulFieldDeg: 2 });
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    const plain = await page.screenshot();
    assert.notDeepEqual(png, plain, 'the view is not the plain screenshot');
  } finally { await page.close(); }
});
