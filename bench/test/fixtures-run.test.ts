import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import { budgeted, pairedFriction, runFixtures, scoreFixtures, type FixtureRow } from '../src/fixtures/fixtures-run.ts';
import { RunStore } from '@dxts/homunc/runners/runs.ts';
import { REPO } from '@dxts/core/personas.ts';
import type { Variant } from '@dxts/core/fixtures.ts';

let records: string;
let store: RunStore;
before(async () => { records = await mkdtemp(join(tmpdir(), 'homunculus-fx-')); store = new RunStore(REPO, records); });
after(async () => { await store?.close(); await rm(records, { recursive: true, force: true }); });

const row = (fixture: string, variant: Variant, ability: string, outcome: string, actions = 5, seconds = 20): FixtureRow => ({
  fixture, variant, ability, seed: 0, run: 'r', outcome, actions, seconds, patienceLeft: 5, patienceMax: 10, looks: 0, leakingTurns: 0, models: [],
});

it('scores recall, false alarms and limit bite by majority of valid seeds', () => {
  const rows = [
    // perception: caught (2 of 3 broken fail), fixed passes, baseline passes both. A voided run doesn't count.
    row('perception', 'broken', 'marguerite', 'gave_up'), row('perception', 'broken', 'marguerite', 'abandoned'),
    row('perception', 'broken', 'marguerite', 'success', 12, 80), row('perception', 'broken', 'marguerite', 'invalid'),
    row('perception', 'fixed', 'marguerite', 'success', 6, 40), row('perception', 'fixed', 'marguerite', 'partial_success', 6, 40),
    row('perception', 'fixed', 'marguerite', 'success', 8, 60),
    row('perception', 'broken', 'baseline', 'success', 3, 10), row('perception', 'fixed', 'baseline', 'success', 3, 10),
    // position: missed (1 of 3), and the fixed twin fails 2 of 3: a false alarm.
    row('position', 'broken', 'marguerite', 'gave_up'), row('position', 'broken', 'marguerite', 'success', 6, 40),
    row('position', 'broken', 'marguerite', 'success', 6, 40),
    row('position', 'fixed', 'marguerite', 'out_of_budget'), row('position', 'fixed', 'marguerite', 'false_success'),
    row('position', 'fixed', 'marguerite', 'success', 6, 40),
    row('position', 'broken', 'baseline', 'success', 3, 10), row('position', 'fixed', 'baseline', 'gave_up'),
  ];
  const s = scoreFixtures(rows);
  const p = s.fixtures.find((f) => f.fixture === 'perception')!;
  assert.deepEqual(p.profiles[0], { ability: 'marguerite', brokenFails: 2, brokenCostly: 1, brokenSeeds: 3, fixedFails: 0, fixedSeeds: 3, caught: true, fixedPasses: true,
    eligible: true, keyRead: { read: 3, of: 3 } });
  assert.equal(p.met, true);
  const q = s.fixtures.find((f) => f.fixture === 'position')!;
  assert.equal(q.profiles[0]!.caught, false);
  assert.equal(q.profiles[0]!.fixedPasses, false);
  assert.equal(q.baseline!.passes, false, 'the baseline failed one of two twins');
  assert.equal(q.met, false);
  assert.equal(s.recall.marguerite, 0.5);
  // Twins judged: marguerite fixed ×2 (one fails), baseline ×4 (position fixed fails): 2 of 6.
  assert.equal(s.falseAlarmRate, 2 / 6);
  assert.equal(s.limitBite.marguerite!.actions, 2, 'median 6 actions against the baseline\'s 3');
});

it('a broken twin that is finished but costs twice the fixed twin catches the persona; a little extra doesn\'t', () => {
  const slow = [row('a', 'broken', 'm', 'success', 12, 90), row('a', 'broken', 'm', 'success', 12, 85), row('a', 'broken', 'm', 'success', 6, 45),
    row('a', 'fixed', 'm', 'success', 6, 40), row('a', 'fixed', 'm', 'success', 6, 42), row('a', 'fixed', 'm', 'success', 6, 40)];
  const p = scoreFixtures(slow).fixtures[0]!.profiles[0]!;
  assert.equal(p.brokenFails, 0);
  assert.equal(p.brokenCostly, 2, '90 s and 85 s against a median 40 s');
  assert.equal(p.caught, true);
});

it('one seed decides alone: a single failing broken run is caught, a single failing fixed run is a false alarm', () => {
  const s = scoreFixtures([row('a', 'broken', 'm', 'gave_up'), row('a', 'fixed', 'm', 'gave_up')]);
  assert.equal(s.fixtures[0]!.profiles[0]!.caught, true);
  assert.equal(s.fixtures[0]!.profiles[0]!.fixedPasses, false);
});

it('runs every requested twin and seed, and stops live work at the call budget', async () => {
  const giveUp = async () => ({ value: { reaction: '', expectationMet: 'n/a', remark: 'Not for me.', action: { type: 'give_up', text: 'No.' },
    expectation: '', expectSee: [], confidence: 0.5 } as never, model: 'stub' });
  const complete = budgeted(giveUp, 2);
  const seen: string[] = [];
  const r = await runFixtures({ store, complete, abilities: ['typical'], seeds: 3, only: 'perception', variants: ['broken'], onRow: (x) => seen.push(x.outcome) });
  assert.deepEqual(seen, ['gave_up', 'gave_up', 'error']);
  assert.match(r.stopped!, /call budget of 2 reached/);
  assert.equal(complete.used(), 2);
  assert.deepEqual(r.rows[0]!.models, ['stub']);
  assert.equal(store.get(r.rows[2]!.run).status, 'cancelled', 'the unfinished run is closed');
});

it('persistence mode pairs runs by seed: the broken twin is caught when it costs 1.25 times the fixed twin or more in most seeds', () => {
  const r = (variant: Variant, seed: number, outcome: string, seconds: number): FixtureRow => ({ ...row('a', variant, 'm', outcome, 10, seconds), seed });
  const caught = pairedFriction([r('broken', 0, 'success', 90), r('fixed', 0, 'success', 40), r('broken', 1, 'out_of_budget', 120), r('fixed', 1, 'success', 45),
    r('broken', 2, 'success', 44), r('fixed', 2, 'success', 40)]);
  assert.deepEqual(caught[0]!.pairs.map((p) => p.ratio), [2.25, 2.67, 1.1]);
  assert.equal(caught[0]!.caught, true);
  const close = pairedFriction([r('broken', 0, 'success', 44), r('fixed', 0, 'success', 40), r('broken', 1, 'success', 48), r('fixed', 1, 'success', 45)]);
  assert.equal(close[0]!.caught, false);
});

it('a profile that rarely reads the fixed twin\'s key element is not counted on that fixture; another profile carries the gate', () => {
  const read = (r: FixtureRow, keyRead: boolean): FixtureRow => ({ ...r, keyRead });
  const rows = [
    row('comprehension', 'broken', 'marguerite', 'success'), row('comprehension', 'broken', 'marguerite', 'success'), row('comprehension', 'broken', 'marguerite', 'gave_up'),
    read(row('comprehension', 'fixed', 'marguerite', 'success'), true), read(row('comprehension', 'fixed', 'marguerite', 'success'), false), read(row('comprehension', 'fixed', 'marguerite', 'success'), false),
    row('comprehension', 'broken', 'typical', 'gave_up'), row('comprehension', 'broken', 'typical', 'gave_up'), row('comprehension', 'broken', 'typical', 'success'),
    read(row('comprehension', 'fixed', 'typical', 'success'), true), read(row('comprehension', 'fixed', 'typical', 'success'), true), read(row('comprehension', 'fixed', 'typical', 'success'), false),
    row('comprehension', 'broken', 'baseline', 'success'), row('comprehension', 'fixed', 'baseline', 'success'),
  ];
  const s = scoreFixtures(rows);
  const f = s.fixtures[0]!;
  const m = f.profiles.find((p) => p.ability === 'marguerite')!, t = f.profiles.find((p) => p.ability === 'typical')!;
  assert.deepEqual([m.eligible, m.keyRead], [false, { read: 1, of: 3 }]);
  assert.equal(t.eligible, true);
  assert.equal(f.met, true, 'met on the profile that can read the label');
  assert.ok(Number.isNaN(s.recall.marguerite!), 'nothing judged for her');
  assert.equal(s.recall.typical, 1);
  assert.equal(scoreFixtures(rows.filter((r) => r.ability !== 'typical')).fixtures[0]!.met, false);
});
