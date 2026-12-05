// A stub decision model: no call leaves the machine.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { serve, type Served } from '@dxts/perceive/browser/serve.ts';
import { emphasis, walkFeature, type FeatureFile } from '../src/coverage.ts';
import { REPO } from '@dxts/core/personas.ts';
import type { Decide } from '../src/runners/decision.ts';
import { RunStore } from '../src/runners/runs.ts';

let server: Served, browser: Browser, store: RunStore, records: string;
before(async () => { server = await serve(REPO); browser = await chromium.launch(); records = await mkdtemp(join(tmpdir(), 'homunculus-coverage-')); store = new RunStore(REPO, records); });
after(async () => { await store?.close(); await browser?.close(); await server?.close(); await rm(records, { recursive: true, force: true }); });

const stubFor = (labels: string[]): Decide => async (_state, _q, options) => {
  const seen = (l: string) => Object.entries(options).find(([k, d]) => !k.startsWith('look') && d.includes(`"${l}"`));
  const look = ['look top', 'look top left', 'look middle', 'look left'].find((k) => k in options);
  const deepest = [...labels].reverse().map(seen).find(Boolean);
  const pick = seen(labels.at(-1)!) ?? (look ? [look] : deepest);
  return { probabilities: pick ? { [pick[0]]: 1 } : { give_up: 1 }, model: 'stub', cost: 0 };
};
const file: FeatureFile = { app: 'Test', start: '/test/data/pages/coverage-app.html', features: [
  { id: 'begin', where: 'home', want: 'Start right away', path: ['Begin'], needs: 'here' },
  { id: 'theme', where: 'settings', want: 'Make it dark', path: ['Settings', 'Theme'], needs: 'here' },
  { id: 'gone', where: 'settings', want: 'Something removed', path: ['Settings', 'Not here any more'], needs: 'here' },
] };
const archetype = join(REPO, 'fixtures/archetypes/returning-customer.yaml');

it('a feature on the first screen, and one two steps deep, are found when each step is chosen', async () => {
  for (const [id, labels] of [['begin', ['Begin']], ['theme', ['Settings', 'Theme']]] as const) {
    const row = await walkFeature({ browser, store, baseUrl: server.url, file, feature: file.features.find((f) => f.id === id)!, ability: 'typical', archetype, seeds: 1, decide: stubFor([...labels]) });
    assert.equal(row.broken, undefined, id);
    assert.equal(row.steps.length, labels.length, id);
    assert.ok(Math.abs(row.found - 1) < 1e-9, `${id}: ${JSON.stringify(row.steps)}`);
    assert.ok(row.steps[0]!.firstScreen && row.steps.every((s) => s.named));
  }
});

it('a step whose control is gone is reported as a broken path, not a miss', async () => {
  const row = await walkFeature({ browser, store, baseUrl: server.url, file, feature: file.features.find((f) => f.id === 'gone')!, ability: 'typical', archetype, seeds: 1, decide: stubFor(['Settings']) });
  assert.match(row.broken ?? '', /no control for "Not here any more" at step 2/);
  assert.equal(row.found, 0);
});

it('a persona who goes elsewhere gives the step no chance, and says where it went', async () => {
  const row = await walkFeature({ browser, store, baseUrl: server.url, file, feature: file.features.find((f) => f.id === 'theme')!, ability: 'typical', archetype, seeds: 1, decide: stubFor(['Begin']) });
  assert.equal(row.found, 0);
  assert.match(row.steps[0]!.instead ?? '', /"Begin" 100 %/);
});

it('important and hard to find is underemphasised; unimportant and easy, overemphasised', () => {
  const rows = [{ feature: 'a', found: 0.1 }, { feature: 'b', found: 0.9 }, { feature: 'c', found: 0.9 }].map((r) => ({ ...r, where: '', needs: 'here', ability: 'typical', steps: [] }));
  rows.push({ feature: 'd', found: 0.9, where: '', needs: 'here', ability: 'typical', steps: [] });
  const e = emphasis(rows, [{ feature: 'a', importance: 0.9, use: 0.8, byArchetype: {} }, { feature: 'b', importance: 0.1, use: 0.1, byArchetype: {} },
    { feature: 'c', importance: 0.9, use: 0.9, byArchetype: {} }, { feature: 'd', importance: 0.8, use: 0.2, byArchetype: {} }]);
  assert.deepEqual(e.under.map((x) => x.feature), ['a']);
  assert.deepEqual(e.over.map((x) => x.feature).sort(), ['b', 'd']);
});

it('a second try: after a wrong first pick, the target among what is left', async () => {
  const half: Decide = async (_s, _q, options) => {
    const begin = Object.entries(options).find(([, d]) => d.includes('"Begin"'))?.[0], settings = Object.entries(options).find(([, d]) => d.includes('"Settings"'))?.[0];
    const look = ['look top', 'look top left', 'look middle'].find((k) => k in options);
    return { probabilities: begin && settings ? { [begin]: 0.5, [settings]: 0.5 } : look ? { [look]: 1 } : { give_up: 1 }, model: 'stub', cost: 0 };
  };
  const feature = file.features.find((f) => f.id === 'begin')!;
  const one = await walkFeature({ browser, store, baseUrl: server.url, file, feature, ability: 'typical', archetype, seeds: 1, decide: half });
  const two = await walkFeature({ browser, store, baseUrl: server.url, file, feature, ability: 'typical', archetype, seeds: 1, decide: half, tries: 2 });
  assert.ok(Math.abs(one.found - 0.5) < 1e-9, `one try: ${one.found}`);
  assert.ok(Math.abs(two.found - 1) < 1e-9, `two tries: ${two.found}`);
});

it('typing in a field keeps the person on the screen: only what leaves it counts against the step', async () => {
  const field: Decide = async (_s, _q, options) => {
    const begin = Object.entries(options).find(([, d]) => d.includes('"Begin"'))?.[0], note = Object.entries(options).find(([, d]) => /text field/.test(d))?.[0];
    const look = ['look top', 'look top left', 'look middle'].find((k) => k in options);
    return { probabilities: begin && note ? { [note]: 0.8, [begin]: 0.2 } : look ? { [look]: 1 } : { give_up: 1 }, model: 'stub', cost: 0 };
  };
  const row = await walkFeature({ browser, store, baseUrl: server.url, file, feature: file.features.find((f) => f.id === 'begin')!, ability: 'typical', archetype, seeds: 1, decide: field });
  assert.ok(Math.abs(row.found - 1) < 1e-9, `found ${row.found}: ${JSON.stringify(row.steps)}`);
});
