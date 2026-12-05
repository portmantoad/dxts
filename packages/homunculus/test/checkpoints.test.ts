import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { drivePersona } from '../src/runners/direct.ts';
import { RunStore, type PersonaRunRecord } from '../src/runners/runs.ts';
import { loadFixtures } from '@dxts/core/fixtures.ts';
import { REPO } from '@dxts/core/personas.ts';
import { stepsOf } from '../src/goals-run.ts';
import { turn } from '../../../test/data/agents.ts';

let records: string;
let store: RunStore;
before(async () => { records = await mkdtemp(join(tmpdir(), 'homunculus-steps-')); store = new RunStore(REPO, records); });
after(async () => { await store?.close(); await rm(records, { recursive: true, force: true }); });

it('records the turn each step first held, and null for one never reached', async () => {
  const f = (await loadFixtures()).find((x) => x.id === 'perception')!;
  const checkpoints = [
    { id: 'there', label: 'on the account page', check: { kind: 'url' as const, matches: 'perception/fixed\\.html' } },
    { id: 'never', label: 'somewhere else', check: { kind: 'url' as const, matches: 'nowhere\\.html' } },
  ];
  const run = await store.startPersonaRun({ task: { ...f.task, startUrl: '/fixtures/perception/fixed.html', maxActions: 4, checkpoints }, ability: 'typical', seed: 's1' });
  const steps = [{ type: 'look', text: 'middle' }, { type: 'give_up', text: 'No.' }];
  let i = 0;
  await drivePersona(store, run.id, (async () => ({ value: turn(steps[i++] as never) as never, model: 'fake' })) as Complete);
  const sum = (store.get(run.id) as PersonaRunRecord).summary as { checkpoints?: { id: string; turn: number | null }[] };
  assert.deepEqual(sum.checkpoints?.map((c) => [c.id, c.turn]), [['there', 1], ['never', null]]);
});

it('a row counts the steps reached and names the first missed', () => {
  assert.deepEqual(stepsOf(undefined), {});
  assert.deepEqual(stepsOf([{ label: 'keep', turn: 3 }, { label: 'change', turn: null }, { label: 'flip', turn: 9 }]), { steps: { reached: 2, of: 3, stuckAt: 'change' } });
  assert.deepEqual(stepsOf([{ label: 'keep', turn: 3 }]), { steps: { reached: 1, of: 1 } });
});
