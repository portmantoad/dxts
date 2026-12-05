import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { serve, type Served } from '@dxts/perceive/browser/serve.ts';
import { auditFixture } from '../src/fixtures/audit-fixtures.ts';
import type { AuditResult } from '@dxts/perceive/audit/audit.ts';
import { glance } from '@dxts/perceive/attention/glance.ts';
import { extractPage } from '@dxts/perceive/perceive/extract.ts';
import { contextFor } from '@dxts/perceive/browser/session.ts';
import { loadFixtureArchetypes, loadFixtures, loadFixtureSuite, taskFor, VARIANTS, type Fixture } from '@dxts/core/fixtures.ts';
import { loadAbility, REPO } from '@dxts/core/personas.ts';
import type { AbilityProfile, Archetype } from '@dxts/core/types.ts';

let server: Served;
let browser: Browser;
let fixtures: Fixture[];
let archetype: Archetype;
let jargon: string[];
let marguerite: AbilityProfile;
let baseline: AbilityProfile;
const results = new Map<string, AuditResult>();

before(async () => {
  server = await serve(REPO);
  browser = await chromium.launch();
  fixtures = await loadFixtures();
  [archetype] = (await loadFixtureArchetypes()) as [Archetype];
  jargon = (await loadFixtureSuite()).jargon;
  marguerite = await loadAbility('marguerite');
  baseline = await loadAbility('baseline');
  for (const f of fixtures) for (const v of VARIANTS) for (const a of [marguerite, baseline]) {
    results.set(`${f.id}/${v}/${a.id}`, await auditFixture(browser, server.url, f, v, a, archetype, jargon));
  }
});
after(async () => { await browser?.close(); await server?.close(); });

const key = (fixture: string, variant: string, ability: string) => results.get(`${fixture}/${variant}/${ability}`)!.keys[0]!;

it('Marguerite notices the planted key element less often in each broken twin than in its fixed one', () => {
  for (const id of ['perception', 'position']) {
    const broken = key(id, 'broken', 'marguerite'), fixed = key(id, 'fixed', 'marguerite');
    assert.ok(broken.noticedFirstGlance < fixed.noticedFirstGlance,
      `${id}: broken ${broken.noticedFirstGlance}/1000, fixed ${fixed.noticedFirstGlance}/1000 in the first glance`);
    assert.ok(broken.noticedWithin3s < fixed.noticedWithin3s, `${id}: within 3 s`);
  }
});

it('the comprehension twin gives "Orbit" a 50 % chance of being understood, and the fixed label nothing to understand', () => {
  assert.deepEqual(key('comprehension', 'broken', 'marguerite').comprehension.map((c) => [c.term, c.chance]), [['Orbit', 0.5]]);
  assert.deepEqual(key('comprehension', 'fixed', 'marguerite').comprehension, []);
});

it('the baseline notices every key element inside the first viewport in every draw', () => {
  for (const f of fixtures) for (const v of VARIANTS) {
    const k = key(f.id, v, 'baseline');
    assert.ok(k.found, `${f.id}/${v}`);
    if (k.inFirstViewport) assert.equal(k.noticedFirstGlance, k.draws, `${f.id}/${v}`);
    else assert.equal(k.noticedFirstGlance, 0, `${f.id}/${v}: below the fold needs a scroll`);
  }
});

it('the Audit is deterministic: the same seed gives the same result', async () => {
  const f = fixtures.find((x) => x.id === 'perception')!;
  const again = await auditFixture(browser, server.url, f, 'fixed', marguerite, archetype, jargon);
  assert.deepEqual(again, results.get('perception/fixed/marguerite'));
});

it('a glance opens with a gist fixation at the centre, honours the lookFirst habit, and does not stall', async () => {
  const context = await contextFor(browser, marguerite);
  const page = await context.newPage();
  await page.goto(taskFor(fixtures.find((x) => x.id === 'perception')!, 'fixed', server.url).startUrl);
  const extract = await extractPage(page);
  await context.close();
  const viewport = { x: 0, y: 0, width: extract.viewport.width, height: extract.viewport.height };
  const viewing = { distanceCm: marguerite.senses.viewingDistanceCm, zoom: marguerite.senses.zoom };
  const path = glance({ elements: extract.elements, viewport, viewing, count: 8, newPage: true, previous: [], lookFirst: 'top-right', random: () => 0 });
  assert.equal(path[0]!.reason, 'gist');
  assert.deepEqual([path[0]!.x, path[0]!.y], [viewport.width / 2, viewport.height / 2]);
  assert.equal(path[1]!.reason, 'habit');
  assert.ok(path[1]!.x > (2 / 3) * viewport.width && path[1]!.y < viewport.height / 3, `habit fixation at ${path[1]!.x}, ${path[1]!.y}`);
  for (let i = 1; i < path.length; i++) {
    assert.ok(path[i]!.x !== path[i - 1]!.x || path[i]!.y !== path[i - 1]!.y, `fixation ${i + 1} repeats the one before`);
  }
});
