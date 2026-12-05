import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { LEGIBILITY } from '@dxts/perceive/attention/legibility.ts';
import { boumaSweep, saccadeSteps } from '../src/calibrate/bouma.ts';
import { serve, type Served } from '@dxts/perceive/browser/serve.ts';
import { loadFixtureArchetypes, loadFixtures, loadFixtureSuite } from '@dxts/core/fixtures.ts';
import { loadAbility, REPO } from '@dxts/core/personas.ts';
import type { Archetype } from '@dxts/core/types.ts';

let server: Served;
let browser: Browser;
before(async () => { server = await serve(REPO); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await server?.close(); });

it('the sweep audits every twin at each b and puts b back', async () => {
  const fixtures = (await loadFixtures()).filter((f) => f.id === 'perception');
  const [archetype] = (await loadFixtureArchetypes()) as [Archetype];
  const r = await boumaSweep({ browser, baseUrl: server.url, fixtures, abilities: [await loadAbility('marguerite')], archetype,
    jargon: (await loadFixtureSuite()).jargon, draws: 200 });
  assert.equal(r.rows.length, 3 * 2);
  assert.equal(LEGIBILITY.bouma, 0.2);
});

it('reading saccades shorten as b grows, and fall in readers\' 7 to 9 characters or near it at b = 0.20', async () => {
  const typical = await loadAbility('typical');
  const [a, b, c] = [await saccadeSteps({ browser, ability: typical, b: 0.2 }), await saccadeSteps({ browser, ability: typical, b: 0.24 }),
    await saccadeSteps({ browser, ability: typical, b: 0.3 })];
  assert.ok(a.steps > 20, `${a.steps} steps`);
  assert.ok(a.meanChars > b.meanChars && b.meanChars > c.meanChars, `${a.meanChars}, ${b.meanChars}, ${c.meanChars}`);
  assert.ok(a.meanChars >= 6 && a.meanChars <= 12, `${a.meanChars} characters at 0.20`);
  assert.equal(LEGIBILITY.bouma, 0.2);
});
