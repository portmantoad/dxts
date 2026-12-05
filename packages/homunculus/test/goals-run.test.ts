import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { doneRuns, failedPairs, loadProjectGoals, loadResults, runKey, stopsTheBatch } from '../src/goals-run.ts';

it('loads confirmed archetypes with their confirmed goals; drafts and unsupported goals stay out', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'homunculus-goals-'));
  try {
    await mkdir(join(dir, 'archetypes')); await mkdir(join(dir, 'goals'));
    await writeFile(join(dir, 'archetypes/a.yaml'), 'id: a\ncontext: x\nknowledge: { familiar: [], unfamiliar: [] }\ngoals: [g1, g2, g3, gone]\n');
    await writeFile(join(dir, 'archetypes/b.yaml'), 'id: b\ncontext: y\nknowledge: { familiar: [], unfamiliar: [] }\ngoals: [g1]\nunconfirmed: true\n');
    await writeFile(join(dir, 'goals/g1.yaml'), 'id: g1\nprompt: p\nstartUrl: /\nmaxActions: 5\nsuccess: { kind: url, matches: done }\n');
    await writeFile(join(dir, 'goals/g2.yaml'), 'id: g2\nprompt: p\nstartUrl: /\nmaxActions: 5\nunconfirmed: true\n');
    await writeFile(join(dir, 'goals/g3.yaml'), 'id: g3\nprompt: p\nstartUrl: /\nmaxActions: 5\nunsupported: true\n');
    const p = await loadProjectGoals(dir);
    assert.deepEqual(p.map((x) => [x.archetype.id, x.goals.map((g) => g.id)]), [['a', ['g1']]]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('refuses a goal whose necessity is not a known level, before any run starts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'homunculus-goals-'));
  try {
    await mkdir(join(dir, 'archetypes')); await mkdir(join(dir, 'goals'));
    await writeFile(join(dir, 'archetypes/a.yaml'), 'id: a\ncontext: x\nknowledge: { familiar: [], unfamiliar: [] }\ngoals: [g1]\n');
    await writeFile(join(dir, 'goals/g1.yaml'), 'id: g1\nprompt: p\nstartUrl: /\nmaxActions: 5\nnecessity: should\nsuccess: { kind: url, matches: done }\n');
    await assert.rejects(loadProjectGoals(dir), /goal g1: necessity "should" is not one of must, want, browse/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('reruns only the pairs that did not succeed, by their last row; errors are not results', () => {
  const pairs = failedPairs([
    { goal: 'a', ability: 'typical', outcome: 'gave_up' }, { goal: 'a', ability: 'typical', outcome: 'success' },
    { goal: 'a', ability: 'marguerite', outcome: 'success' }, { goal: 'b', ability: 'typical', outcome: 'out_of_budget' },
    { goal: 'c', ability: 'typical', outcome: 'error' },
  ]);
  assert.deepEqual([...pairs], ['b/typical']);
});

it('resumes by archetype, goal, profile and seed; an error is played again; a batch ID keeps other batches out', async () => {
  const row = (goal: string, seed: number, outcome: string) => ({ archetype: 'a', goal, ability: 'typical', seed, outcome });
  const done = doneRuns([row('g1', 0, 'success'), row('g1', 1, 'gave_up'), row('g2', 0, 'error')]);
  assert.deepEqual([...done], ['a/g1/typical/0', 'a/g1/typical/1']);
  assert.ok(!done.has(runKey({ archetype: 'b', goal: 'g1', ability: 'typical', seed: 0 })), 'another archetype with the same goal is its own run');
  const dir = await mkdtemp(join(tmpdir(), 'homunculus-resume-'));
  try {
    await writeFile(join(dir, 'goals-1.json'), JSON.stringify({ made: { batch: 'old' }, rows: [row('g1', 0, 'success')] }));
    await writeFile(join(dir, 'goals-2.json'), JSON.stringify({ made: { batch: 'new' }, rows: [row('g2', 0, 'success')] }));
    await writeFile(join(dir, 'findings.json'), '{}');
    assert.deepEqual((await loadResults(dir)).rows.map((r) => r.goal), ['g1', 'g2']);
    assert.deepEqual((await loadResults(dir, 'new')).rows.map((r) => r.goal), ['g2']);
    assert.deepEqual((await loadResults(join(dir, 'goals-1.json'))).rows.map((r) => r.goal), ['g1']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('stops the batch on a usage limit or a sign-out, not on one run\'s own failure', () => {
  assert.ok(stopsTheBatch("claude -p failed: You've hit your session limit · resets 4:30pm (America/Vancouver)"));
  assert.ok(stopsTheBatch('Claude AI usage limit reached|1761523200'));
  assert.ok(stopsTheBatch('the claude CLI is not signed in (Invalid API key): run `claude auth login`'));
  assert.ok(!stopsTheBatch('call budget of 400 reached'));
  assert.ok(!stopsTheBatch('the reply does not match the schema: expected string'));
  assert.ok(!stopsTheBatch('page.goto: net::ERR_CONNECTION_REFUSED'));
});
