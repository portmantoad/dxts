import assert from 'node:assert/strict';
import { it } from 'node:test';
import { lintIa, treeTest, type Ia } from '../src/ia.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import type { Archetype, Task } from '@dxts/core/types.ts';

const IA: Ia = { app: 'Demo', audiences: { client: 'client' }, trees: { client: [
  { label: 'Action required', holds: ['pay'] },
  { label: 'Your work', children: [{ label: 'Proofs', holds: ['review'] }, { label: 'Billing', holds: ['pay'] }] },
  { label: 'Billing' },
  { label: 'Deliverables', holds: ['files'] },
] } };
const client: Archetype = { id: 'client', context: 'Runs a bar; orders flyers.', domainKnowledge: -1,
  knowledge: { familiar: ['flyer', 'pay', 'download'], unfamiliar: ['proofs'], habits: [] }, timePressure: 1, goals: ["review", "pay", "files", "contract"] } as unknown as Archetype;
const goal = (id: string, prompt: string) => ({ id, prompt, startUrl: '', maxActions: 0 }) as Task;

it('the lint finds goals with no home, one label in two places, and words the audience may not know', () => {
  const f = lintIa(IA, [client], []);
  assert.ok(f.some((x) => x.kind === 'no home' && /contract/.test(x.detail)));
  assert.ok(f.some((x) => x.kind === 'same label' && /Billing/.test(x.detail)));
  assert.ok(f.some((x) => x.kind === 'unfamiliar word' && /Proofs/.test(x.detail)), 'on the archetype\'s unfamiliar list');
  assert.ok(f.some((x) => x.kind === 'not their word' && /Deliverables/.test(x.detail)), 'neither everyday nor theirs');
});

it('the tree test follows the persona level by level and scores found, direct and first choice', async () => {
  const seen: string[] = [];
  const script = [{ choice: 'open', label: 'Billing' }, { choice: 'back' }, { choice: 'open', label: 'Your work' }, { choice: 'here', label: 'Billing' }];
  let n = 0;
  const complete = (async ({ user }) => { seen.push(user); return { model: 'stub', value: { thought: 't', ...script[n++] } }; }) as Complete;
  const r = await treeTest({ ia: IA, archetype: client, goal: goal('pay', 'I owe for last week\'s flyer.'), complete, seed: 0 });
  assert.equal(r.found, false);
  assert.equal(r.endedAt, 'Billing');
  assert.equal(r.steps, 1);
  n = 2;
  const r2 = await treeTest({ ia: IA, archetype: client, goal: goal('pay', 'I owe for last week\'s flyer.'), complete, seed: 0 });
  assert.deepEqual([r2.found, r2.direct, r2.endedAt], [true, true, 'Your work › Billing']);
  assert.match(seen.at(-1)!, /You are at: Your work/);
});
