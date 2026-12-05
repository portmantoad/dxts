import assert from 'node:assert/strict';
import { it } from 'node:test';
import { buildBrief } from '../src/report/brief.ts';
import { passed, type SuccessFlag } from '../src/report/findings.ts';
import { failedPairs } from '../src/goals-run.ts';
import type { PersonaRunRecord } from '../src/runners/runs.ts';

const run = (id: string, ability: string, outcome: string, successTurn: number | null, openEnded: boolean): PersonaRunRecord => ({
  id, kind: 'persona', status: 'done', created: '', turns: [], ability, archetype: 'a', jargon: [], seed: 's', brief: '', dir: '',
  task: { id: 'try-a-film', prompt: 'p', startUrl: '/', maxActions: 5, ...(openEnded ? { openEnded: true as const } : {}) },
  summary: { outcome, damage: [], successTurn } as never, personaTurns: [] as never,
}) as PersonaRunRecord;

it('a run passes by its outcome, or on an open-ended goal by reaching its check', () => {
  assert.equal(passed(run('a', 'typical', 'success', 3, false)), true);
  assert.equal(passed(run('b', 'typical', 'gave_up', 3, false)), false, 'a closed goal still needs the persona to say done');
  assert.equal(passed(run('c', 'typical', 'gave_up', 3, true)), true);
  assert.equal(passed(run('d', 'typical', 'gave_up', null, true)), false, 'never reached');
});

it('a reached open-ended goal is not rerun as failed', () => {
  const rows = [{ goal: 'g', ability: 'typical', outcome: 'gave_up', reached: true as const }, { goal: 'h', ability: 'typical', outcome: 'gave_up' }];
  assert.deepEqual([...failedPairs(rows)], ['h/typical']);
});

it('the brief counts reached runs on an open-ended goal, with the strict count beside, and notes them apart', () => {
  const runs = [run('r1', 'typical', 'gave_up', 4, true), run('r2', 'typical', 'success', 2, true), run('r3', 'teo', 'gave_up', null, true)];
  const flags: SuccessFlag[] = [{ run: 'r1', kind: 'succeeded_without_noticing', archetype: 'a', ability: 'typical', goal: 'try-a-film', why: 'the check passed', replay: '', at: '' }];
  const text = buildBrief({ project: 'demo', runs, findings: [], flags });
  assert.match(text, /\| try-a-film \| 2\/2 \(strict 1\) \| 0\/1 \|/);
  assert.match(text, /## Reached, and kept going/);
  assert.doesNotMatch(text, /## Worked, but the persona couldn't tell/);
});
