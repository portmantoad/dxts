import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { serve, type Served } from '@dxts/perceive/browser/serve.ts';
import { REPO } from '@dxts/core/personas.ts';
import { checkSheet, sheetReport, type SheetResult } from '../src/sheet.ts';

let server: Served, browser: Browser;
before(async () => { server = await serve(REPO); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await server?.close(); });

async function sheet(query = ''): Promise<SheetResult> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });   // axe wants a context
  const page = await context.newPage();
  await page.goto(`${server.url}/test/data/pages/sheet.html${query}`);
  const r = await checkSheet(page);
  await context.close();
  return r;
}
const found = (r: SheetResult) => r.findings.map((f) => `${f.check} · ${f.component}: ${f.detail}`);

it('finds each planted fault, by its component', async () => {
  const r = await sheet();
  const f = found(r);
  const has = (re: RegExp) => assert.ok(f.some((x) => re.test(x)), `${re} not in:\n${f.join('\n')}`);
  has(/^focus · button \(default\): no focus style/);
  has(/^name · icon button: no accessible name/);
  has(/^menu · menu button: Tab in its open menu stays in the menu/);
  has(/^menu · menu button: Escape closes its menu, but focus doesn't go back/);
  has(/^slider · range: ArrowRight moves it 0\.01 % of its range, under 1 %/);
  has(/^slider · custom slider: ArrowRight moves it, but what it shows \("0\.5"\) doesn't change/);
  has(/^overflow · label box: its content runs \d+ px past its box/);
  has(/^tab · last link: Tab never reaches it/);
  assert.match(sheetReport(r), /FAIL menus let go: 2 found/);
});

it('finds none of them in the fixed twin', async () => {
  const r = await sheet('?fixed');
  assert.deepEqual(found(r).filter((x) => !x.startsWith('lint')), [], sheetReport(r));
  assert.ok((r.ran.slider ?? 0) >= 2 && (r.ran.menu ?? 0) >= 1, JSON.stringify(r.ran));
});
