import assert from 'node:assert/strict';
import { it } from 'node:test';
import { lintFlows, shortest, walkthrough, type FlowFile } from '../src/flows.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import type { Archetype, Task } from '@dxts/core/types.ts';

const client = { id: 'client', context: 'Orders flyers.', domainKnowledge: -1, knowledge: { familiar: ['pay'], unfamiliar: ['handover'], habits: [] }, timePressure: 1,
  goals: ['pay', 'files'] } as unknown as Archetype;
const F: FlowFile = { app: 'Demo', audiences: { client: 'client' }, goals: { pay: { start: 'home', ends: ['paid'] }, files: { start: 'home', ends: ['files'] } }, maps: { client: [
  { id: 'home', title: 'Waiting on you', says: ['Invoice: £60'], actions: [{ label: 'Pay £60', to: 'pay' }, { label: 'Files', to: 'files' }] },
  { id: 'pay', title: 'Pay', says: ['£60'], actions: [{ label: 'Pay now', to: 'paid' }], slow: true, states: { error: 'Payment failed.' } },
  { id: 'paid', title: 'Done', says: ['Thanks.'], actions: [{ label: 'Home', to: 'home' }] },
  { id: 'files', title: 'Handover', says: ['Your files'], back: false, success: true },
] } };

it('the flow lint finds an end that does not confirm success, a slow step with no progress, an error with no fix, and unknown words', () => {
  const f = lintFlows(F, [client]);
  const kinds = f.map((x) => `${x.kind}: ${x.detail}`).join('\n');
  assert.match(kinds, /no confirmation: pay ends on paid/);
  assert.match(kinds, /no progress: pay/);
  assert.match(kinds, /error without a fix: pay: "Payment failed\."/);
  assert.match(kinds, /unfamiliar word: files: "handover"/);
  assert.equal(shortest(F.maps.client!, 'home', ['paid']), 2);
});

it('the walkthrough scores found, and passing the end without noticing', async () => {
  const goal = { id: 'pay', prompt: 'Pay for the flyer.', startUrl: '', maxActions: 0 } as Task;
  const script = (steps: object[]) => { let n = 0; return (async () => ({ model: 'stub', value: { thought: 't', ...steps[n++] } })) as Complete; };
  const ok = await walkthrough({ flows: F, archetype: client, goal, seed: 0, complete: script([{ choice: 'act', action: 'Pay £60' }, { choice: 'act', action: 'Pay now' }, { choice: 'done' }]) });
  assert.deepEqual([ok.found, ok.steps, ok.leastSteps], [true, 3, 2]);
  const missed = await walkthrough({ flows: F, archetype: client, goal, seed: 0, complete: script([{ choice: 'act', action: 'Pay £60' }, { choice: 'act', action: 'Pay now' }, { choice: 'act', action: 'Home' }, { choice: 'give_up' }]) });
  assert.deepEqual([missed.found, missed.reachedWithoutNoticing, missed.gaveUp], [false, true, true]);
});

it('an action is matched by its words, not only its exact label', async () => {
  const { matchAction } = await import('../src/flows.ts');
  const acts = [{ label: 'Go ahead with the website (£1,200)', to: 'x' }, { label: 'Review the brand guide', to: 'y' }];
  assert.equal(matchAction(acts, 'Go ahead with the website')?.to, 'x');
  assert.equal(matchAction(acts, '"Review the brand guide"')?.to, 'y');
  assert.equal(matchAction(acts, 'Something else'), undefined);
});

it('a goal can be walked in its own scenario, and a link to the same screen is a finding', async () => {
  const { lintFlows: lint, mapFor } = await import('../src/flows.ts');
  const f: FlowFile = { ...F, goals: { ...F.goals, files: { start: 'home', ends: ['files'], map: 'later' } }, maps: { ...F.maps,
    later: [{ id: 'home', title: 'Home', actions: [{ label: 'Files', to: 'files' }, { label: 'Refresh', to: 'home' }] }, { id: 'files', title: 'Files', success: true }] } };
  assert.equal(mapFor(f, 'client', 'files'), 'later');
  assert.equal(mapFor(f, 'client', 'pay'), 'client');
  assert.ok(lint(f, [client]).some((x) => x.kind === 'goes nowhere' && x.map === 'later' && /Refresh/.test(x.detail)));
});
