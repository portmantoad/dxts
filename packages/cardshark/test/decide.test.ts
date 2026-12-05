import assert from 'node:assert/strict';
import { it } from 'node:test';
import { applyFlowPatch, applyIaPatch, decisionsMarkdown, favoured, reading, runDecision, touchedGoals, variants, type Decision } from '../src/decide.ts';
import type { FlowFile } from '../src/flows.ts';
import type { Ia } from '../src/ia.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import type { Archetype, Task } from '@dxts/core/types.ts';

const client = { id: 'client', context: 'Orders flyers.', domainKnowledge: 0, knowledge: { familiar: ['pay'], unfamiliar: [], habits: [] }, timePressure: 1,
  goals: ['okay', 'pay'] } as unknown as Archetype;
const goals = [{ id: 'okay', prompt: 'Check this week\'s flyer and okay it.', startUrl: '' }, { id: 'pay', prompt: 'Pay what I owe.', startUrl: '' }] as Task[];
const F: FlowFile = { app: 'Demo', audiences: { client: 'client' }, goals: { okay: { start: 'home', ends: ['okayed'] }, pay: { start: 'home', ends: ['paid'] } }, maps: {
  client: [
    { id: 'home', title: 'Waiting on you', actions: [{ label: 'Check the flyer', to: 'flyer' }, { label: 'Pay £60', to: 'paid' }] },
    { id: 'flyer', title: 'Flyer', actions: [{ label: 'Okay it', to: 'okayed' }] },
    { id: 'okayed', title: 'Flyer okayed', success: true },
    { id: 'paid', title: 'Paid', success: true },
  ],
  other: [{ id: 'flyer', title: 'Flyer', actions: [{ label: 'Okay it', to: 'okayed' }] }, { id: 'okayed', title: 'Flyer okayed', success: true }],
} };
const IA: Ia = { app: 'Demo', audiences: { client: 'client' }, trees: { client: [
  { label: 'Waiting on you', holds: ['okay', 'pay'] },
  { label: 'Your projects', children: [{ label: 'Proofs', holds: ['okay'] }, { label: 'Payments', holds: ['pay'] }] },
] } };

it('a flows patch removes screens with the actions to them, merges screens, replaces text and moves goals', () => {
  const f = applyFlowPatch(F, { remove: ['paid'], screens: [{ id: 'flyer', says: ['Needed by Wednesday.'] }, { id: 'paid2', title: 'Paid', success: true, maps: ['client'] }],
    replace: [{ from: 'Okay it', to: 'Approve it' }], goals: { pay: { ends: ['paid2'] } } });
  const home = f.maps.client!.find((s) => s.id === 'home')!;
  assert.deepEqual(home.actions!.map((a) => a.label), ['Check the flyer']);
  const flyer = f.maps.client!.find((s) => s.id === 'flyer')!;
  assert.deepEqual(flyer.says, ['Needed by Wednesday.']);
  assert.equal(flyer.actions![0]!.label, 'Approve it');
  assert.equal(f.maps.other!.find((s) => s.id === 'flyer')!.says![0], 'Needed by Wednesday.', 'an existing screen changes in every map that has it');
  assert.deepEqual(f.goals.pay, { start: 'home', ends: ['paid2'] });
  assert.equal(F.maps.client!.length, 4, 'the base is not changed');
  assert.throws(() => applyFlowPatch(F, { screens: [{ id: 'new', title: 'New' }] }), /new screens need maps/);
});

it('an IA patch renames, removes, adds and sets right answers by path', () => {
  const ia = applyIaPatch(IA, { replace: [{ from: 'Proofs', to: 'Designs to review' }], remove: ['client › Your projects › Payments'],
    add: [{ under: 'client', node: { label: 'All payments', holds: ['pay'] } }], holds: { 'client › Your projects › Designs to review': ['okay'] } });
  assert.deepEqual(ia.trees.client!.map((n) => n.label), ['Waiting on you', 'Your projects', 'All payments']);
  assert.deepEqual(ia.trees.client![1]!.children!.map((n) => n.label), ['Designs to review']);
  assert.throws(() => applyIaPatch(IA, { remove: ['client › Nowhere'] }), /no "Nowhere"/);
});

const okayDecision: Decision = { id: 'approve-word', question: 'The word for approving a flyer', options: {
  a: { label: 'Okay it', flows: {} }, b: { label: 'Approve it', flows: { replace: [{ from: 'Okay it', to: 'Approve it' }] } } },
  probes: [{ id: 'okay-neutral', archetype: 'client', prompt: 'Look at the flyer and tell the designer it can go.' }] };

it('a decision touches only the goals whose screens differ, plus its probes; a goal worded like one option is flagged', () => {
  const probeFlows = { ...okayDecision, options: { a: { label: 'Okay it', flows: { goals: { 'okay-neutral': { start: 'home', ends: ['okayed'] } } } },
    b: { label: 'Approve it', flows: { replace: [{ from: 'Okay it', to: 'Approve it' }], goals: { 'okay-neutral': { start: 'home', ends: ['okayed'] } } } } } } as Decision;
  const vs = variants(probeFlows, { flows: F });
  const touched = touchedGoals(probeFlows, vs, [client]);
  assert.deepEqual(touched.map((t) => t.goal), ['okay', 'okay-neutral'], 'paying never passes the flyer screen');
  const fav = favoured(vs, { okay: goals[0]!.prompt });
  assert.deepEqual(fav, [{ option: 'a', goal: 'okay', words: ['okay'] }]);
});

it('a decision run tests each option on the same goals and seeds, reuses cached runs, and reports side by side', async () => {
  let calls = 0;
  const complete = (async (req) => {
    calls++;
    const can = /You can: (.*)/.exec(req.user)?.[1] ?? '';
    const pick = /"(Okay it|Approve it|Check the flyer)"/.exec(can)?.[1];
    return { model: 'stub', value: req.user.includes('Screen: Flyer okayed') ? { thought: 'done', choice: 'done' } : pick ? { thought: 'go', choice: 'act', action: pick } : { thought: 'lost', choice: 'give_up' } };
  }) as Complete;
  const d = { ...okayDecision, probes: [] } as Decision;
  const cache = new Map();
  const r = await runDecision({ d, base: { flows: F }, archetypes: [client], goals, complete, seeds: 1, cache });
  assert.deepEqual(r.options.map((o) => `${o.key}: ${o.walk.filter((w) => w.found).length}/${o.walk.length}`), ['a: 1/1', 'b: 1/1']);
  assert.equal(r.options[0]!.least.okay, 2);
  const before = calls;
  await runDecision({ d, base: { flows: F }, archetypes: [client], goals, complete, seeds: 1, cache });
  assert.equal(calls, before, 'the second run is served from the cache');
  assert.match(reading(r), /no difference/);
  assert.deepEqual(r.changed, ['flyer']);
  assert.match(reading({ ...r, options: r.options.map((o) => ({ ...o, walk: o.walk.map((w) => ({ ...w, path: ['home', 'paid'] })) })) }), /no run reached a changed screen/);
  const md = decisionsMarkdown({ app: 'Demo', goals: '.', decisions: [{ ...d, pick: 'b', cannot: 'whether the word feels formal' }] }, [r], '2026-10-14');
  assert.match(md, /\| 1 \| The word for approving a flyer \| walkthrough \| no difference/);
  assert.match(md, /Walkthrough: found \| 1\/1 \| 1\/1/);
  assert.match(md, /okay shares "okay" with a only/);
  assert.match(md, /Builder's pick: b/);
});
