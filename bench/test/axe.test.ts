import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { axeCheck, type AxeCheck } from '../src/calibrate/axe.ts';
import { serve, type Served } from '@dxts/perceive/browser/serve.ts';
import { FIXTURES_DIR } from '@dxts/core/fixtures.ts';
import { REPO } from '@dxts/core/personas.ts';

let server: Served;
let browser: Browser;
const checks: AxeCheck[] = [];

before(async () => {
  server = await serve(REPO);
  browser = await chromium.launch();
  const pages: string[] = [];
  for (const dir of ['shared', 'perception', 'position', 'comprehension', 'input-lost']) {
    for (const f of (await readdir(join(FIXTURES_DIR, dir))).filter((x) => x.endsWith('.html'))) pages.push(`/fixtures/${dir}/${f}`);
  }
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    for (const p of pages) {
      const page = await context.newPage();
      await page.goto(`${server.url}${p}`);
      checks.push(await axeCheck(page));
      await page.close();
    }
  } finally { await context.close(); }
});
after(async () => { await browser?.close(); await server?.close(); });

it('contrast agrees with axe within 0.1 on every text element axe can decide', () => {
  const pairs = checks.flatMap((c) => c.contrast.map((p) => ({ ...p, url: c.url })));
  assert.ok(pairs.length > 100, `${pairs.length} pairs compared`);
  const off = pairs.filter((p) => !p.agree).map((p) => `${p.url.split('/fixtures/')[1]} ${p.selector} "${p.text}": axe ${p.axe}, ours ${p.ours}`);
  assert.deepEqual(off, []);
});

it('axe and homunculus agree on the planted contrast failure', () => {
  const broken = checks.find((c) => c.url.endsWith('/perception/broken.html'))!;
  const key = broken.contrast.find((p) => p.selector === '#change-email')!;
  assert.ok(Math.abs(key.axe - 2.5) < 0.1, `axe ${key.axe}`);
});

it('every control has an accessible name', () => {
  assert.deepEqual(checks.flatMap((c) => c.names.map((n) => `${c.url.split('/fixtures/')[1]} ${n.rule} ${n.selector}`)), []);
});
