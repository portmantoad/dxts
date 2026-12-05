// The measure is "noticed in the first glance and understood".
import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { serve, type Served } from '@dxts/perceive/browser/serve.ts';
import { whatIf, type WhatIfResult } from '@dxts/perceive/audit/whatif.ts';
import { loadFixtureArchetypes, loadFixtures, loadFixtureSuite } from '@dxts/core/fixtures.ts';
import { loadAbility, REPO } from '@dxts/core/personas.ts';

let server: Served;
let browser: Browser;
const results = new Map<string, WhatIfResult>();

before(async () => {
  server = await serve(REPO);
  browser = await chromium.launch();
  const [archetype] = await loadFixtureArchetypes();
  const jargon = (await loadFixtureSuite()).jargon;
  const ability = await loadAbility('marguerite');
  for (const f of await loadFixtures()) {
    results.set(f.id, await whatIf({ browser, url: `${server.url}/fixtures/${f.id}/broken.html`, ability, archetype: archetype!, jargon,
      selector: f.task.keyElements![0]!, seed: `whatif/${f.id}`, draws: 400 }));
  }
});
after(async () => { await browser?.close(); await server?.close(); });

const gain = (id: string, change: string) => results.get(id)!.outcomes.find((o) => o.change === change)?.gain;
const top = (id: string) => results.get(id)!.outcomes.filter((o) => !o.change.includes('+') && o.change !== 'baseline')[0]!.change;

it('position: moving the link up gains the most, and nothing else helps a link below the fold', () => {
  assert.equal(top('position'), 'move');
  for (const c of ['bigger', 'contrast', 'filled']) assert.equal(gain('position', c), 0, c);
});

it('comprehension: only a plain-language label removes the chance of not understanding it', () => {
  // The score multiplies noticing by understanding, so a louder "Orbit" can outscore a plain label.
  const outcomes = results.get('comprehension')!.outcomes;
  const plain = outcomes.find((o) => o.change === 'plain-label')!;
  assert.equal(plain.comprehension, 'nothing to understand');
  assert.ok(plain.gain > 0);
  for (const o of outcomes.filter((x) => !x.change.includes('plain-label'))) assert.match(o.comprehension, /"Orbit": 50 % chance to understand/, o.change);
  assert.ok(gain('comprehension', 'contrast')! <= 0, 'its contrast is already fine');
});

it('perception: fixing contrast gains, size alone barely does, and a filled button gains most (the model\'s prediction)', () => {
  assert.ok(gain('perception', 'contrast')! > 0);
  assert.ok(gain('perception', 'bigger')! <= 10, `size alone: ${gain('perception', 'bigger')} of 1000`);
  assert.ok(gain('perception', 'contrast')! > 10 * Math.max(1, gain('perception', 'bigger')!));
  assert.equal(top('perception'), 'filled');
});

it('a pair never combines two changes that set the same property', () => {
  for (const r of results.values()) {
    const pair = r.outcomes.find((o) => o.change.includes('+'));
    if (pair) assert.ok(!['filled+contrast', 'contrast+filled'].includes(pair.change), pair.change);
  }
});
