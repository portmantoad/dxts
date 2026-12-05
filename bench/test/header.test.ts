import assert from 'node:assert/strict';
import { it } from 'node:test';
import { fixtureRows, grid, header, outcomeNow, reportMarkdown } from '../src/triage/header.ts';
import type { PersonaRunRecord } from '@dxts/homunc/runners/runs.ts';

let n = 0;
const rec = (fixture: string, variant: string, ability: string, seed: number, outcome: string, extra: Partial<PersonaRunRecord> = {}, silently = false): PersonaRunRecord => ({
  id: `persona-${n++}`, kind: 'persona', status: 'done', created: `2026-10-13T0${n % 10}:00:00Z`, turns: [], task: { id: `fixture-${fixture}-${variant}`, prompt: '', startUrl: `/fixtures/${fixture}/${variant}.html`, maxActions: 25 },
  ability, archetype: 'returning-customer', jargon: [], seed: `fixtures/${fixture}/${variant}/${ability}/${seed}`, brief: '', dir: '/x',
  summary: { outcome, succeededWithoutNoticing: silently, actions: ability === 'baseline' ? 4 : 8, seconds: ability === 'baseline' ? 10 : 40, patienceLeft: 6, patienceMax: 10, looks: 1, leakingTurns: 0 } as PersonaRunRecord['summary'],
  ...extra,
});

it('a false success after the check had passed is a success today', () => {
  assert.equal(outcomeNow(rec('p', 'fixed', 'm', 0, 'false_success', {}, true)), 'success');
  assert.equal(outcomeNow(rec('p', 'fixed', 'm', 0, 'false_success')), 'false_success');
});

it('the header prints every measure, with not measured where there is no data', () => {
  const records = [
    rec('perception', 'broken', 'marguerite', 0, 'gave_up'), rec('perception', 'broken', 'marguerite', 1, 'abandoned'),
    rec('perception', 'fixed', 'marguerite', 0, 'success'), rec('perception', 'fixed', 'marguerite', 1, 'false_success', {}, true),
    rec('perception', 'broken', 'baseline', 0, 'success'), rec('perception', 'fixed', 'baseline', 0, 'success'),
    rec('perception', 'fixed', 'marguerite', 2, 'gave_up', { patience: { recovery: true } }),
  ];
  const rows = fixtureRows(records);
  assert.equal(rows.length, 6);
  const m = header({ rows, mutations: { mutations: [{ id: 'small-grey', caught: true, how: '' }], nulls: [{ id: 'decoration', moved: false }] },
    reviewPairs: [{ fixture: 'a', overall: 'A' }, { fixture: 'b', overall: 'inconsistent' }] });
  const v = Object.fromEntries(m.map((x) => [x.name, x.value]));
  assert.equal(v['Fixture recall'], 'marguerite 100 %');
  assert.equal(v['Mutation score'], '1 of 1 (Audit only, for now)');
  assert.match(v['False-alarm rate']!, /^0 % \(0 of 4/);
  assert.match(v['Attention fit']!, /^not measured/);
  assert.match(v['Limit bite']!, /marguerite 2\.0× actions, 4\.0× time/);
  assert.equal(v['Review consistency'], '1 of 2 design pairs prefer the fixed twin in both orders');
  const g = grid(records);
  assert.deepEqual(g.goals, ['fixture-perception-broken', 'fixture-perception-fixed']);
  assert.deepEqual(g.cells.get('returning-customer · marguerite|fixture-perception-fixed'), { runs: 2, successes: 2, medianActions: 8, medianSeconds: 40, medianPatienceLost: 4 });
  assert.match(reportMarkdown(m, g), /\| returning-customer · marguerite \| 0\/2 · 8 · 40 s · 4 \| 2\/2 · 8 · 40 s · 4 \|/);
});
