import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { buildFindings, huntFor, runFindings } from '../src/report/findings.ts';
import { recheck, verdict } from '../src/report/recheck.ts';
import { RunStore, type PersonaRunRecord } from '../src/runners/runs.ts';
import { drivePersona } from '../src/runners/direct.ts';
import { loadFixtures, loadFixtureSuite, type Fixture } from '@dxts/core/fixtures.ts';
import { REPO } from '@dxts/core/personas.ts';
import { perRun, scripted, SOLUTIONS } from '../../../test/data/agents.ts';

const ARCHETYPE = join(REPO, 'fixtures/archetypes/returning-customer.yaml');
let records: string;
let store: RunStore;
let comprehension: Fixture;
let jargon: string[];

before(async () => {
  records = await mkdtemp(join(tmpdir(), 'homunculus-findings-'));
  store = new RunStore(REPO, records);
  comprehension = (await loadFixtures()).find((f) => f.id === 'comprehension')!;
  jargon = (await loadFixtureSuite()).jargon;
});
after(async () => { await store?.close(); await rm(records, { recursive: true, force: true }); });

// Short, so a persona that can't find the link runs out of steps quickly.
const task = (variant: string) => ({ ...comprehension.task, maxActions: 12, startUrl: `/fixtures/comprehension/${variant}.html` });
const knowsInvite = () => scripted(SOLUTIONS.comprehension!);

async function play(variant: string, seed: string): Promise<PersonaRunRecord> {
  const r = await store.startPersonaRun({ task: task(variant), ability: 'typical', archetype: ARCHETYPE, jargon, seed });
  await drivePersona(store, r.id, knowsInvite());
  return store.get(r.id) as PersonaRunRecord;
}

it('verdicts: gone, reduced, unclear, still there', () => {
  assert.equal(verdict({ affected: 3, of: 3 }, { affected: 0, of: 6 }), 'gone');
  assert.equal(verdict({ affected: 3, of: 3 }, { affected: 1, of: 6 }), 'reduced');
  assert.equal(verdict({ affected: 2, of: 3 }, { affected: 1, of: 3 }), 'unclear', 'the spec\'s example: not a fix');
  assert.equal(verdict({ affected: 2, of: 3 }, { affected: 4, of: 6 }), 'still there');
});

describe('findings from runs', () => {
  let runs: PersonaRunRecord[];
  before(async () => { runs = [await play('broken', 's1'), await play('broken', 's2'), await play('fixed', 's3')]; });

  it('a run that never used the key element yields one blocking finding on it; a run that did, none', () => {
    const [a, , fixed] = runs;
    assert.notEqual(a!.summary!.outcome, 'success');
    const f = runFindings(a!);
    assert.equal(f.length, 1);
    assert.equal(f[0]!.selector, '#invite');
    assert.equal(f[0]!.blocking, true);
    assert.notEqual(f[0]!.tag, 'Search cost');
    assert.ok(f[0]!.key && f[0]!.why.length > 0, 'evidence of how far the persona got with it');
    assert.equal(fixed!.summary!.outcome, 'success');
    assert.deepEqual(runFindings(fixed!).filter((x) => x.blocking), [], 'at most a search cost');
  });

  it('groups, ranks and writes everything findings.json needs', () => {
    const [f, ...rest] = buildFindings(runs.slice(0, 2));
    assert.equal(rest.length, 0);
    assert.equal(f!.severity, 'critical', 'blocked the goal in two runs');
    assert.deepEqual(f!.frequency, { affected: 2, of: 2 });
    assert.equal(f!.blocked, 2);
    assert.equal(Object.values(f!.tags).reduce((a, b) => a + b!, 0), 2, 'one tag per affected run');
    assert.equal(f!.selector, '#invite');
    assert.match(f!.id, /^f-[0-9a-f]{8}$/);
    assert.ok(f!.measured && f!.measured.fontPx > 0 && f!.measured.contrast > 1, 'measured properties');
    assert.match(f!.evidence[0]!.replay, /replay\.html#turn-\d+$/);
    assert.deepEqual(f!.rerun.seeds, ['s1', 's2']);
    assert.equal(f!.rerun.archetype, ARCHETYPE);
    assert.equal(f!.recheck, `homunculus recheck ${f!.id}`);
    assert.ok(f!.direction.length > 20 && !/click|button/i.test(f!.direction), 'a direction in property terms');
  });

  it('recheck: unchanged, the finding is still there; with the fixed twin swapped in, it is gone', async () => {
    const [f] = buildFindings(runs.slice(0, 2));
    const same = await recheck({ finding: f!, store, complete: perRun(knowsInvite), stamp: 'same' });
    assert.equal(same.runs.length, 5, 'two original seeds and three new');
    assert.equal(same.verdict, 'still there', same.line);
    assert.ok(same.audit?.found, 'the Audit for the key element');
    const fixed = await recheck({ finding: f!, store, complete: perRun(knowsInvite), startUrl: '/fixtures/comprehension/fixed.html', stamp: 'fixed' });
    assert.equal(fixed.verdict, 'gone', fixed.line);
    assert.equal(fixed.line, '2 of 2 → 0 of 5');
  });
});

describe('search cost', () => {
  const record = (ability: string, use: number, away: number[] = []): PersonaRunRecord => ({
    id: `${ability}-${use}`, kind: 'persona', status: 'done', created: '', turns: [], ability, archetype: 'a', jargon: [], seed: 's', brief: '', dir: '/x',
    task: { id: 'goal', prompt: 'p', startUrl: '/', maxActions: 20, keyElements: ['#k'] },
    summary: { outcome: 'success', patienceLeft: 9, patienceMax: 10 } as PersonaRunRecord['summary'],
    personaTurns: Array.from({ length: use + 1 }, (_, i) => ({
      n: i + 1, clockAtEnd: (i + 1) * 5, resolved: i + 1 === use ? 'click [1] #k' : 'look', target: i + 1 === use ? '#k' : undefined,
      turn: { action: { type: i + 1 === use ? 'click' : i + 1 === use + 1 ? 'done' : 'look' } },
      keys: away.includes(i + 1) || i + 1 > use ? undefined : [{ selector: '#k', element: '#k', zone: 'legible', legible: 1, words: 1, misunderstood: [], nearestFixationDeg: 0, fontPx: 16, contrast: 7, region: 'left', inFirstViewport: true }],
    })) as unknown as PersonaRunRecord['personaTurns'],
  });

  it('counts the hunt from reaching the page to using the element, trips away included', () => {
    const r = record('marguerite', 9, [2, 3, 4, 5, 6, 7]);
    assert.deepEqual(huntFor(r, '#k'), { turns: 9, seconds: 45 });
    assert.match(runFindings(r)[0]!.why, /9 turns from reaching its page/);
  });

  it('with baseline runs, a hunt is a search cost only when well over the baseline; double its time is major', () => {
    const slow = record('marguerite', 9, [2, 3, 4, 5, 6, 7]);
    const [f] = buildFindings([slow, record('baseline', 2)]);
    assert.equal(f!.tag, 'Search cost');
    assert.equal(f!.severity, 'major', '45 s against the baseline\'s 10 s');
    assert.match(f!.evidence[0]!.why, /the baseline took 2 turns and 10 s/);
    assert.deepEqual(buildFindings([slow, record('baseline', 7)]), [], '9 turns against 7 is not a long hunt');
  });
});
