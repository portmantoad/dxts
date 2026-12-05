import assert from 'node:assert/strict';
import { it } from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runGoals } from '../src/goals-run.ts';
import { contextFor, withWindow } from '@dxts/perceive/browser/session.ts';
import { loadAbility } from '@dxts/core/personas.ts';
import type { RunStore } from '../src/runners/runs.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';

it("a run that can't start is that run's error row, and the batch goes on", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'homunculus-start-'));
  try {
    await mkdir(join(dir, 'archetypes')); await mkdir(join(dir, 'goals'));
    await writeFile(join(dir, 'archetypes/a.yaml'), 'id: a\ncontext: x\nknowledge: { familiar: [], unfamiliar: [] }\ngoals: [g1]\n');
    await writeFile(join(dir, 'goals/g1.yaml'), 'id: g1\nprompt: p\nstartUrl: /\nmaxActions: 5\nsuccess: { kind: url, matches: done }\n');
    let starts = 0;
    const store = { startPersonaRun: async () => { starts++; throw new Error('CSP blocked the screen reader\nstack'); } } as unknown as RunStore;
    const r = await runGoals({ store, complete: (async () => { throw new Error('unused'); }) as unknown as Complete, dir, baseUrl: 'http://localhost:1', abilities: ['ren', 'typical'], seeds: 1 });
    assert.equal(starts, 2);
    assert.equal(r.stopped, undefined);
    assert.deepEqual(r.rows.map((x) => [x.ability, x.outcome, x.error]), [['ren', 'error', "couldn't start: CSP blocked the screen reader"], ['typical', 'error', "couldn't start: CSP blocked the screen reader"]]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it("the screen reader's window ignores the page's CSP; a goal's window sizes the context", async () => {
  const seen: Record<string, unknown>[] = [];
  const browser = { newContext: async (o: Record<string, unknown>) => { seen.push(o); return o; }, version: () => '1' } as never;
  await contextFor(browser, await loadAbility('ren'));
  await contextFor(browser, withWindow(await loadAbility('typical'), { width: 400, height: 800 }));
  assert.equal(seen[0]!.bypassCSP, true);
  assert.equal(seen[1]!.bypassCSP, undefined);
  assert.deepEqual(seen[1]!.viewport, { width: 400, height: 800 });
});
