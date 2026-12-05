import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { checkGrid } from '../src/grid.ts';

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

const PAGE = (extra: string) => `<!doctype html><style>body{margin:0;font:17px/24px Arial} main{display:grid;grid-template-columns:repeat(12,1fr);column-gap:24px;width:1056px;margin:48px}
  main>*{grid-column:1/-1;margin:0 0 24px} .btn{display:inline-flex;align-items:center;height:48px;padding:12px 24px;line-height:24px;box-sizing:border-box;margin:-12px 0;width:max-content} ${extra}</style>
  <main><p>Body text on the grid.</p><p>A second paragraph.</p><a class="btn">A button</a><p class="last">After the button.</p></main>`;

it("finds nothing off a page on its grid, a button's label included", async () => {
  const p = await browser.newPage(); await p.setContent(PAGE(''));
  const g = await checkGrid(p, { baseline: 24, columns: 12, gutter: 24 });
  assert.deepEqual(g.misses, []);
  assert.equal(g.baselines, 4);
  await p.close();
});

it('finds a paragraph pushed half a line off, and a block off its column', async () => {
  const p = await browser.newPage(); await p.setContent(PAGE('.last { margin-top: 12px; } main > p:nth-child(2) { margin-left: 30px; }'));
  const g = await checkGrid(p, { baseline: 24, columns: 12, gutter: 24 });
  assert.ok(g.misses.some((m) => m.what === 'baseline' && /After the button/.test(m.text) && m.offBy === 12), JSON.stringify(g.misses));
  assert.ok(g.misses.some((m) => m.what === 'column' && /second/.test(m.text)), JSON.stringify(g.misses));
  await p.close();
});

it('lets body-size text named in fineOk sit a quarter line off, and still flags it elsewhere', async () => {
  const p = await browser.newPage(); await p.setContent(PAGE('.last { position: relative; top: -6px; }'));
  const strict = await checkGrid(p, { baseline: 24, columns: 12, gutter: 24, fine: 6, bodyPx: 17 });
  assert.ok(strict.misses.some((m) => m.what === 'baseline' && /After the button/.test(m.text) && m.offBy === 6), JSON.stringify(strict.misses));
  const allowed = await checkGrid(p, { baseline: 24, columns: 12, gutter: 24, fine: 6, bodyPx: 17, fineOk: '.last' });
  assert.deepEqual(allowed.misses.filter((m) => m.what === 'baseline'), []);
  await p.close();
});

it("measures a field's value: on the grid in a field a line tall, half a line off in one a line and a half tall", async () => {
  const field = 'select,input{display:block;height:24px;padding:0 6px;border:0;font:inherit;box-sizing:border-box;width:200px}';
  const p = await browser.newPage();
  await p.setContent(PAGE(field).replace('<p class="last">', '<select><option>A choice</option><option>Another</option></select><input value="Typed"><p class="last">'));
  const g = await checkGrid(p, { baseline: 24, columns: 12, gutter: 24 });
  assert.deepEqual(g.misses, []);
  assert.equal(g.baselines, 6);
  await p.setContent(PAGE(field + ' select{height:36px;margin-bottom:12px}').replace('<p class="last">', '<select><option>A choice</option></select><p class="last">'));
  const off = await checkGrid(p, { baseline: 24, columns: 12, gutter: 24 });
  assert.deepEqual(off.misses.map((m) => m.text), ['A choice']);
  assert.ok(Math.abs(off.misses[0]!.offBy - 6) <= 1, String(off.misses[0]!.offBy));
  await p.close();
});
