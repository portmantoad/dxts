import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { listRuns, runsMarkdown } from '../src/report/runs-list.ts';

it('lists what the results folder holds, newest first, with what each holds', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'homunc-runs-'));
  mkdirSync(join(dir, 'jobs'));
  const put = (name: string, body: string, minutesAgo: number) => {
    writeFileSync(join(dir, name), body);
    const t = new Date(Date.now() - minutesAgo * 60_000);
    utimesSync(join(dir, name), t, t);
  };
  put('goals-2026-11-03T10-00-00-000Z.json', JSON.stringify({ made: { model: 'claude-opus-5-5' }, rows: [
    { goal: 'checkout', ability: 'typical', outcome: 'success' }, { goal: 'checkout', ability: 'teo', outcome: 'gave_up' },
    { goal: 'refund', ability: 'typical', outcome: 'success' }] }), 30);
  put('findings.json', JSON.stringify([{ severity: 'high' }, { severity: 'high' }, { severity: 'low' }]), 20);
  put('brief-goals-2026-11-03.md', '# Handoff: the shop\n\nbody', 10);
  put('jobs/job-goals-abc123.log', 'started\nWrote runs/goals.json\n', 5);
  put('clutter.json', '{}', 1);
  const r = await listRuns(dir);
  assert.deepEqual(r.map((e) => e.kind), ['job', 'handoff', 'findings', 'goals'], 'newest first; other files left out');
  assert.equal(r[3]!.summary, '3 runs of 2 goals (typical, teo): 2 succeeded; claude-opus-5-5');
  assert.equal(r[2]!.summary, '3 findings (2 high, 1 low)');
  assert.equal(r[1]!.summary, 'Handoff: the shop');
  assert.equal(r[0]!.summary, 'Wrote runs/goals.json');
  assert.equal((await listRuns(dir, { limit: 2 })).length, 2);
  assert.match(runsMarkdown(r.slice(0, 2), dir, 4), /the newest 2 of 4; --all for every one/);
  assert.deepEqual(await listRuns(join(dir, 'none')), []);
});
