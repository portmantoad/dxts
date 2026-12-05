// The endpoint is stubbed: no call leaves the machine.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import { decideFirstClick, markOptions, openRouterDecide, seededUniform, type Decide } from '../src/runners/decision.ts';
import { REPO } from '@dxts/core/personas.ts';
import { RunStore, type FirstClickRun } from '../src/runners/runs.ts';

let records: string, store: RunStore;
before(async () => { records = await mkdtemp(join(tmpdir(), 'homunculus-decision-')); store = new RunStore(REPO, records); });
after(async () => { await store?.close(); await rm(records, { recursive: true, force: true }); });

it('asks OpenRouter\'s decisions endpoint one choice question, and reads its probabilities', async () => {
  let sent: { url: string; body: Record<string, unknown>; auth: string } | undefined;
  const fetcher = (async (url: string, init: RequestInit) => {
    sent = { url, body: JSON.parse(String(init.body)), auth: (init.headers as Record<string, string>).Authorization! };
    return new Response(JSON.stringify({ model: 'microsoft/microsoft-decision-1-20261009', answers: { choice: { type: 'choice', choice: '2', probabilities: { 1: 0.2, 2: 0.8 } } }, usage: { cost: 0.000003 } }));
  }) as typeof fetch;
  const a = await openRouterDecide({ apiKey: 'k', fetcher })('a state', 'which?', { 1: 'one', 2: 'two' });
  assert.equal(sent!.url, 'https://openrouter.ai/api/alpha/decisions');
  assert.equal(sent!.auth, 'Bearer k');
  assert.deepEqual(sent!.body, { model: 'microsoft/microsoft-decision-1', state: 'a state', questions: { choice: { type: 'choice', instructions: 'which?', criteria: { 1: 'one', 2: 'two' } } } });
  assert.deepEqual(a, { probabilities: { 1: 0.2, 2: 0.8 }, model: 'microsoft/microsoft-decision-1-20261009', cost: 0.000003 });
  const failing = (async () => new Response('slow down', { status: 429 })) as unknown as typeof fetch;
  await assert.rejects(openRouterDecide({ apiKey: 'k', fetcher: failing })('s', 'q', { 1: 'x' }), /decisions 429: slow down/);
});

it('the options are the marks a persona was shown, and giving up', () => {
  assert.deepEqual(markOptions('Page: "x"\nYou can read:\n  [3] button "Begin" (pink, bottom)\n  [12] link "History"\nYou feel: fine'),
    { 3: 'button "Begin" (pink, bottom)', 12: 'link "History"', give_up: 'Nothing here looks right: give up' });
});

it('a seed draws the same point every time, inside [0, 1)', () => {
  assert.equal(seededUniform('first-click/x/typical/0'), seededUniform('first-click/x/typical/0'));
  const us = Array.from({ length: 200 }, (_, i) => seededUniform(`s${i}`));
  assert.ok(us.every((u) => u >= 0 && u < 1) && new Set(us).size === 200);
  assert.ok(Math.abs(us.reduce((s, u) => s + u, 0) / us.length - 0.5) < 0.08, 'roughly uniform');
});

it('a first-click run takes the spread as given: recorded in full, the key marked, the click drawn from it', async () => {
  let run!: FirstClickRun;
  for (let s = 0; s < 40; s++) {
    run = await store.startFirstClick({ url: '/fixtures/position/fixed.html', ability: 'typical', goal: 'You want to stop paying every month.',
      keySelectors: ['#cancel-subscription'], seed: `first-${s}` });
    if (Object.values(run.marks).some((m) => m.selector === '#cancel-subscription')) break;
    store.get(run.id).status = 'cancelled';
  }
  const marks = Object.entries(run.marks);
  const key = marks.find(([, m]) => m.selector === '#cancel-subscription');
  assert.ok(key, `the key is among the marks: ${marks.map(([n, m]) => `${n} ${m.selector}`).join(', ')}`);
  const other = marks.find(([n]) => n !== key[0])!;
  const decide: Decide = async (state, instructions, options) => {
    assert.match(state, /What you want: You want to stop paying every month\./);
    assert.doesNotMatch(state, /This is a first-click test/, 'the looking rules are left out');
    assert.ok(key[0] in options && 'give_up' in options);
    return { probabilities: { [key[0]]: 0.9, [other[0]]: 0.1, give_up: 0 }, model: 'stub-decision', cost: 0 };
  };
  const d = await decideFirstClick(store, run.id, decide, 'seed-a');
  const rec = store.get(run.id) as FirstClickRun;
  assert.equal(rec.status, 'done');
  assert.deepEqual(rec.models, ['stub-decision']);
  assert.equal(d.spread[0]!.mark, Number(key[0]));
  assert.ok(d.spread[0]!.key && Math.abs(d.spread[0]!.p - 0.9) < 1e-9);
  assert.deepEqual(rec.spread, d.spread);
  assert.ok(rec.result?.outcome === 'clicked' || rec.result?.outcome === 'dead_click');
  let onKey = 0, seen = 0;
  for (let s = 0; s < 24; s++) {
    const r = await store.startFirstClick({ url: '/fixtures/position/fixed.html', ability: 'typical', goal: 'You want to stop paying every month.', keySelectors: ['#cancel-subscription'], seed: `glance-${s}` });
    const k = Object.entries(r.marks).find(([, m]) => m.selector === '#cancel-subscription')?.[0];
    const o = Object.keys(r.marks).find((n) => n !== k);
    if (!k || !o) { store.get(r.id).status = 'cancelled'; continue; }
    seen++;
    await decideFirstClick(store, r.id, async () => ({ probabilities: { [k]: 0.9, [o]: 0.1 }, model: 'stub', cost: 0 }), `seed-${s}`);
    if ((store.get(r.id) as FirstClickRun).result?.key) onKey++;
  }
  assert.ok(seen >= 6, `the key was seen in ${seen} of 24 glances`);
  assert.ok(onKey / seen > 0.7 && onKey / seen <= 1, `${onKey} of ${seen} on the key`);
});

it('a look is played and the model chooses again from what it then sees', async () => {
  let run!: FirstClickRun;
  for (let s = 0; s < 40; s++) {
    run = await store.startFirstClick({ url: '/fixtures/position/fixed.html', ability: 'typical', goal: 'You want to stop paying every month.', keySelectors: ['#cancel-subscription'], seed: `look-${s}` });
    if (Object.values(run.marks).some((m) => m.selector === '#cancel-subscription')) break;
    store.get(run.id).status = 'cancelled';
  }
  const key = Object.entries(run.marks).find(([, m]) => m.selector === '#cancel-subscription')![0];
  const seen: Record<string, string>[] = [];
  const decide: Decide = async (_state, _q, options) => {
    seen.push(options);
    return seen.length === 1 ? { probabilities: { 'look bottom': 1 }, model: 'stub', cost: 0.001 } : { probabilities: { [key]: 1 }, model: 'stub', cost: 0.001 };
  };
  const d = await decideFirstClick(store, run.id, decide, 'look-seed');
  const rec = store.get(run.id) as FirstClickRun;
  assert.equal(d.decisions, 2);
  assert.ok('look bottom' in seen[0]! && 'look top left' in seen[0]!, 'looking is an option');
  assert.equal(rec.looks.length, 1);
  assert.equal(rec.looks[0]!.target, 'bottom');
  assert.equal(rec.result?.key, true);
  assert.ok(Math.abs(d.cost - 0.002) < 1e-9);
});
