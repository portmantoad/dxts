// The first three mutations, applied to a fixed twin, should reproduce its broken twin in the Audit; the other four are
// checked in code. Null mutants should not move the Audit beyond its seed-to-seed noise.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { auditFixture } from '../src/fixtures/audit-fixtures.ts';
import type { KeyAudit } from '@dxts/perceive/audit/audit.ts';
import { serve, type Served } from '@dxts/perceive/browser/serve.ts';
import { contextFor } from '@dxts/perceive/browser/session.ts';
import { axeCheck } from '../src/calibrate/axe.ts';
import { applyMutation, NULL_MUTANTS, SLOW_REQUEST_MS, type MutationId, type NullMutantId } from '../src/calibrate/mutations.ts';
import { drivePersona } from '@dxts/homunc/runners/direct.ts';
import { RunStore, type PersonaRunRecord } from '@dxts/homunc/runners/runs.ts';
import { extractPage } from '@dxts/perceive/perceive/extract.ts';
import { loadFixtureArchetypes, loadFixtures, loadFixtureSuite, type Fixture } from '@dxts/core/fixtures.ts';
import { loadAbility, REPO } from '@dxts/core/personas.ts';
import type { AbilityProfile, Archetype } from '@dxts/core/types.ts';
import { scripted, SOLUTIONS, type Step } from '../../test/data/agents.ts';

let server: Served;
let browser: Browser;
let fixtures: Fixture[];
let archetype: Archetype;
let jargon: string[];
let marguerite: AbilityProfile;

before(async () => {
  server = await serve(REPO);
  browser = await chromium.launch();
  fixtures = await loadFixtures();
  [archetype] = (await loadFixtureArchetypes()) as [Archetype];
  jargon = (await loadFixtureSuite()).jargon;
  marguerite = await loadAbility('marguerite');
});
after(async () => { await browser?.close(); await server?.close(); });

const fixture = (id: string) => fixtures.find((f) => f.id === id)!;
const keyOf = async (id: string, variant: 'broken' | 'fixed', opts: { mutate?: MutationId | NullMutantId; seed?: string } = {}): Promise<KeyAudit> => {
  const f = fixture(id);
  const r = await auditFixture(browser, server.url, f, variant, marguerite, archetype, jargon, 1000, {
    ...(opts.mutate ? { mutate: (c) => applyMutation(c, opts.mutate!, f.task.keyElements![0]!, { jargon: jargon[0]! }) } : {}),
    ...(opts.seed ? { seed: opts.seed } : {}) });
  return r.keys[0]!;
};

describe('mutations a fixed twin into its broken twin, as the Audit sees it', () => {
  // Same seed for the mutated fixed twin and the broken twin, so the difference is the page, not the dice.
  for (const [id, mutation] of [['perception', 'small-grey'], ['position', 'to-footer'], ['comprehension', 'jargon-label']] as const) {
    it(`${id}: ${mutation}`, async () => {
      const seed = `mutation/${id}`;
      const broken = await keyOf(id, 'broken', { seed }), fixed = await keyOf(id, 'fixed', { seed });
      const mutated = await keyOf(id, 'fixed', { mutate: mutation, seed });
      const near = (a: number, b: number) => Math.abs(a - b) <= 100;          // within 10 % of 1,000 draws
      for (const k of ['noticedFirstGlance', 'noticedWithin3s', 'readWithin3s'] as const) {
        assert.ok(near(mutated[k], broken[k]), `${k}: mutated ${mutated[k]}, broken ${broken[k]}, fixed ${fixed[k]}`);
      }
      assert.deepEqual(mutated.comprehension.map((c) => c.term), broken.comprehension.map((c) => c.term));
      if (id !== 'comprehension') assert.ok(mutated.noticedWithin3s < fixed.noticedWithin3s, 'moves the way the broken twin does');
      else assert.ok(mutated.comprehension.length > fixed.comprehension.length, 'brings the comprehension roll');
    });
  }
});

describe('mutations checked in code', () => {
  let records: string;
  let store: RunStore;
  before(async () => { records = await mkdtemp(join(tmpdir(), 'homunculus-mut-')); store = new RunStore(REPO, records); });
  after(async () => { await store?.close(); await rm(records, { recursive: true, force: true }); });

  const play = async (id: string, steps: Step[], mutation: MutationId) => {
    const f = fixture(id);
    const r = await store.startPersonaRun({ task: { ...f.task, startUrl: `/fixtures/${id}/fixed.html` }, ability: 'typical',
      archetype: join(REPO, 'fixtures/archetypes/returning-customer.yaml'), jargon, seed: 's1', mutation: { id: mutation, target: f.task.keyElements![0]! }, setupContext: (ctx) => applyMutation(ctx, mutation, f.task.keyElements![0]!) });
    await drivePersona(store, r.id, scripted(steps));
    return store.get(r.id) as PersonaRunRecord;
  };

  it('slow-request: the response takes 4 s and deals wait damage', async () => {
    const r = await play('perception', SOLUTIONS.perception!, 'slow-request');
    assert.ok(r.summary!.timeBy.response! >= SLOW_REQUEST_MS / 1000, `response ${r.summary!.timeBy.response} s`);
    assert.ok(r.summary!.damage.some((d) => d.event === 'wait'), 'a 4 s wait costs a point');
  });

  it('clear-on-error: the fixed form twin loses its fields like the broken one', async () => {
    const steps = SOLUTIONS['input-lost']!.map((x) => (typeof x === 'object' && 'into' in x && x.into === 'Postcode' ? { ...x, type: 'ab12cd' } : x)).filter((x) => x !== 'done');
    const r = await play('input-lost', [...steps, 'done'], 'clear-on-error');
    assert.ok(r.summary!.damage.some((d) => d.event === 'input_lost'), JSON.stringify(r.summary!.damage.map((d) => d.event)));
  });

  it('hover-only: the menu item is not on the page until hovered, so touch and keyboard never get it', async () => {
    const context = await contextFor(browser, marguerite);
    try {
      await applyMutation(context, 'hover-only', '#invite');
      const page = await context.newPage();
      await page.goto(`${server.url}/fixtures/comprehension/fixed.html`);
      assert.equal((await extractPage(page)).elements.some((e) => e.selector === '#invite'), false, 'hidden without hover');
      await page.hover('nav[aria-label=Photos]');
      assert.equal((await extractPage(page)).elements.some((e) => e.selector === '#invite'), true, 'shown on hover');
    } finally { await context.close(); }
  });

  it('no-name: axe finds the key link without an accessible name, while its words stay on screen', async () => {
    const context = await browser.newContext();
    try {
      await applyMutation(context, 'no-name', '#change-email');
      const page = await context.newPage();
      await page.goto(`${server.url}/fixtures/perception/fixed.html`);
      assert.deepEqual((await axeCheck(page)).names.map((n) => [n.rule, n.selector]), [['link-name', '#change-email']]);
      assert.equal(await page.innerText('#change-email'), 'Change email');
    } finally { await context.close(); }
  });
});

describe('null mutants', () => {
  const ids = ['perception', 'position', 'comprehension'];
  const noise = new Map<string, number>();

  before(async () => {
    for (const id of ids) {
      const runs = [];
      for (let s = 0; s < 5; s++) runs.push(await keyOf(id, 'fixed', { seed: `noise/${id}/${s}` }));
      for (const k of ['noticedFirstGlance', 'noticedWithin3s', 'readWithin3s'] as const) {
        noise.set(`${id}/${k}`, Math.max(...runs.map((r) => r[k])) - Math.min(...runs.map((r) => r[k])));
      }
    }
  });

  for (const m of NULL_MUTANTS) {
    it(`${m.id} moves nothing beyond the noise`, async () => {
      for (const id of ids) {
        const seed = `null/${id}`;
        const plain = await keyOf(id, 'fixed', { seed }), mutated = await keyOf(id, 'fixed', { seed, mutate: m.id });
        for (const k of ['noticedFirstGlance', 'noticedWithin3s', 'readWithin3s'] as const) {
          // The 5-seed range, or two standard deviations of the difference between two runs of 1,000 draws, whichever
          // is larger: five seeds alone can come out narrow by luck.
          const p = plain[k] / plain.draws, sd = Math.sqrt(2 * p * (1 - p) * plain.draws);
          const moved = Math.abs(mutated[k] - plain[k]), allowed = Math.max(noise.get(`${id}/${k}`)!, Math.ceil(2 * sd));
          assert.ok(moved <= allowed, `${id} ${k}: moved ${moved} (${plain[k]} → ${mutated[k]}), noise ${allowed}`);
        }
      }
    });
  }
});
