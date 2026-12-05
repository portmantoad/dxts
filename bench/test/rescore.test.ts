import assert from 'node:assert/strict';
import { it } from 'node:test';
import { defaults, finishes, gate, quitPoints, spentByTurn, variations } from '../src/calibrate/rescore.ts';
import type { PersonaRunRecord } from '@dxts/homunc/runners/runs.ts';

const P = { patience: 10, secondsPerPatience: 20, errorMultiplier: 1.5, timePressure: 1 };

// Each turn takes 10 s.
function record(id: string, task: string, events: string[][], successTurn: number | null, necessity = 'want'): PersonaRunRecord {
  return {
    id, kind: 'persona', ability: 'marguerite', task: { id: task, necessity },
    personaTurns: events.map((es, i) => ({ n: i + 1, clockAtEnd: (i + 1) * 10, damage: es.map((event) => ({ event, points: 1 })) })),
    summary: { persist: true, successTurn },
  } as unknown as PersonaRunRecord;
}

it('spends the damage table per event, errors times the temperament, and a point of time per 20 s', () => {
  const r = record('a', 'fixture-x-broken', [['dead_end'], ['error'], []], null);
  assert.deepEqual([...spentByTurn(r, defaults(P), P).values()], [3, 3 + 3 + 1, 7 + 0]);
});

it('quit points move with the table and the multipliers; finishing means the check passed before the quit point', () => {
  const r = record('a', 'fixture-x-broken', [['dead_end'], ['dead_end'], ['dead_end'], ['dead_end']], 3);
  assert.deepEqual(quitPoints(r, defaults(P), P), { must: null, want: 3, browse: 2 });
  assert.equal(finishes(r, defaults(P), P), false);
  const softer = { ...defaults(P), damage: { ...defaults(P).damage, dead_end: 2 } };
  assert.equal(finishes(r, softer, P), true, 'at 2 a dead end, 7 of 10 spent when the check passes on turn 3');
});

it('the gate: a broken twin that quits in most seeds is caught; the default row comes first', () => {
  const fixed = [1, 2, 3].map((s) => record(`f${s}`, 'fixture-x-fixed', [[], ['dead_click']], 2));
  const broken = [1, 2, 3].map((s) => record(`b${s}`, 'fixture-x-broken', Array.from({ length: 6 }, () => ['dead_end']), 6));
  const [row] = gate([...fixed, ...broken], defaults(P), P);
  assert.deepEqual(row, { fixture: 'x', broken: { finished: 0, of: 3, costly: 0 }, fixed: { finished: 3, of: 3 }, caught: true, fixedPasses: true });
  assert.equal(variations(P)[0]![0], 'default');
});
