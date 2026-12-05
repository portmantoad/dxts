import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { parse } from 'yaml';
import { initFromPitch } from '../src/pitch.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';

const PITCH = 'A little platform for freelance design work: contracts, invoices, mockup review and file handover.';

it('drafts archetypes and goals from the pitch alone, unconfirmed, and lists what newcomers want that nothing serves', async () => {
  const calls: string[] = [];
  const complete = (async ({ user }) => {
    calls.push(user);
    if (/Propose three to six archetypes/.test(user)) return { model: 'stub', value: { archetypes: [{
      id: 'freelance-designer', name: 'Freelance designer', bio: 'b', context: 'Runs client jobs alone.', domainKnowledge: 1, familiar: ['invoice'], unfamiliar: [], habits: [], timePressure: 1,
      goals: [{ id: 'get-paid', prompt: 'I want the deposit before I start.', scentGoal: 's', necessity: 'must', frequency: 'weekly' }] }] } };
    if (/List four to ten things/.test(user)) return { model: 'stub', value: { goals: [{ id: 'pay', prompt: 'Pay the designer', who: 'a client' }, { id: 'deposit', prompt: 'Ask for a deposit', who: 'a designer' }] } };
    return { model: 'stub', value: { matches: [{ newcomer: 'deposit', serves: 'get-paid', why: 'same' }, { newcomer: 'pay', serves: null, why: 'no client goal' }] } };
  }) as Complete;
  const out = await mkdtemp(join(tmpdir(), 'homunculus-pitch-'));
  try {
    const d = await initFromPitch({ pitch: PITCH, out, complete });
    assert.equal(calls.length, 3);
    assert.ok(!calls[1]!.includes('get-paid'), 'the newcomer pass never sees the drafted goals');
    assert.deepEqual(d.unserved.map((u) => u.id), ['pay']);
    const goal = parse(await readFile(join(out, 'goals', 'get-paid.yaml'), 'utf8'));
    assert.equal(goal.unconfirmed, true);
    assert.equal(goal.startUrl, undefined, 'no start URL until there is something to run');
    assert.equal(goal.frequency, 'weekly');
    assert.deepEqual(await readdir(join(out, 'archetypes')), ['freelance-designer.yaml']);
  } finally { await rm(out, { recursive: true, force: true }); }
});
