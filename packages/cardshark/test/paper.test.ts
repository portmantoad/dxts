import assert from 'node:assert/strict';
import { it } from 'node:test';
import { inView, layout, mannWhitneyGreater, paperMarkdown, paperRun, summarise, type PaperFile, type PaperSet, type PaperTask } from '../src/paper.ts';
import { loadAbility } from '@dxts/core/personas.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import type { Archetype } from '@dxts/core/types.ts';

const SET: PaperSet = { id: 'settings', title: 'your account settings', viewport: 8, cards: [
  { id: 'password', label: 'Change password' }, { id: 'email', label: 'Change email' }, { id: 'delete', label: 'Delete account' },
  { id: 'paper', label: 'Default paper', rows: 3 }, { id: 'size', label: 'Default print size' }, { id: 'border', label: 'White border' },
  { id: 'texts', label: 'Order updates by text' }, { id: 'news', label: 'Newsletter' },
], current: [
  { group: 'Account', cards: ['password', 'email', 'delete'], more: ['delete'] },
  { group: 'Printing', cards: ['paper', 'size', 'border'] },
  { group: 'Notifications', cards: ['texts', 'news'], more: ['texts', 'news'] },
] };
const FILE: PaperFile = { app: 'Larkspur, a photo printing site', sets: [SET] };
const who: Archetype = { id: 'customer', context: 'Orders prints of family photos now and then.', domainKnowledge: 0, timePressure: 1,
  knowledge: { familiar: ['print', 'photo'], unfamiliar: ['newsletter'], habits: [] }, goals: [] } as unknown as Archetype;
const task = (cards: string[], extra: Partial<PaperTask> = {}): PaperTask => ({ id: 't', set: 'settings', prompt: 'Do the thing.', cards, maxActions: 6, ...extra });

const stub = (want: RegExp, open?: RegExp, seen: string[] = []): Complete => (async ({ user }) => {
  seen.push(user);
  const rows = [...user.matchAll(/^(\d+)\. +(.+)$/gm)].map((m) => ({ n: Number(m[1]), text: m[2]! }));
  const hit = rows.find((r) => want.test(r.text) && r.text.includes('[control]'));
  if (hit) return { model: 'stub', value: { thought: 't', action: 'set', item: hit.n } };
  const fold = open && rows.find((r) => open.test(r.text) && r.text.startsWith('▸'));
  if (fold) return { model: 'stub', value: { thought: 't', action: 'open', item: fold.n } };
  return { model: 'stub', value: { thought: 't', action: 'scroll_down' } };
}) as Complete;

it('the panel lays out headers, cards with their heights, folds and "More", and only some of it is in view', () => {
  const rows = layout(SET, new Set());
  assert.deepEqual(rows.map((r) => `${r.kind}:${r.label}@${r.top}`), ['header:Account@0', 'card:Change password@1', 'card:Change email@2', 'more:More in Account@3',
    'header:Printing@4', 'card:Default paper@5', 'card:Default print size@8', 'card:White border@9', 'fold:Notifications@10']);
  assert.deepEqual(inView(rows, 0, 8).map((r) => r.label).at(-1), 'Default paper', 'a tall card partly in view is shown');
  const opened = layout(SET, new Set(['g2', 'm0']));
  assert.ok(opened.some((r) => r.label === 'Delete account') && opened.some((r) => r.label === 'Newsletter'));
});

it('a control below the fold costs scrolls and time; one in view costs neither', async () => {
  const ability = await loadAbility('typical');
  const near = await paperRun({ variation: 'v', file: FILE, task: task(['email']), archetype: who, ability, seed: 0, complete: stub(/Change email/) });
  const far = await paperRun({ variation: 'v', file: FILE, task: task(['border']), archetype: who, ability, seed: 0, complete: stub(/White border/) });
  assert.equal(near.found, true);
  assert.equal(near.scrolls, 0);
  assert.equal(far.found, true);
  assert.equal(far.scrolls, 1);
  assert.ok(far.seconds > near.seconds, `${far.seconds} against ${near.seconds}`);
  for (const k of ['reading', 'deciding', 'choosing', 'pointing', 'setting']) assert.ok(near.time[k]! > 0, k);
  assert.ok(far.time.scroll! > 0);
});

it('a folded section is opened by hand; opening the wrong one counts, and the wrong control costs Patience', async () => {
  const ability = await loadAbility('typical');
  const seen: string[] = [];
  const r = await paperRun({ variation: 'v', file: FILE, task: task(['delete']), archetype: who, ability, seed: 0, complete: stub(/Delete account/, /More in Account/, seen) });
  assert.equal(r.found, true);
  assert.equal(r.opens, 1);
  assert.equal(r.wrongOpens, 0);
  assert.match(seen[0]!, /▸ More in Account/);
  const wrong = await paperRun({ variation: 'v', file: FILE, task: task(['delete']), archetype: who, ability, seed: 0,
    complete: (async ({ user }) => user.includes('You opened Notifications') ? { model: 's', value: { thought: 't', action: 'give_up' } } : stub(/Delete account/, /Notifications/)({ system: '', user, schema: undefined as never })) as Complete });
  assert.equal(wrong.wrongOpens, 1);
  assert.equal(wrong.gaveUp, true);
  const tried = await paperRun({ variation: 'v', file: FILE, task: task(['email']), archetype: who, ability, seed: 0,
    complete: (async ({ user }) => user.includes('You tried') ? stub(/Change email/)({ system: '', user, schema: undefined as never }) : stub(/Change password/)({ system: '', user, schema: undefined as never })) as Complete });
  assert.equal(tried.wrongSets, 1);
  assert.equal(tried.found, true);
  assert.ok(tried.patienceLeft < ability.stats.patience);
});

it('an unfamiliar word is sometimes not understood, the same way in every variation', async () => {
  const ability = await loadAbility('typical');
  const masked = async (variation: string, seed: number) => {
    const seen: string[] = [];
    await paperRun({ variation, file: FILE, task: task(['news']), archetype: { ...who, domainKnowledge: -2 } as Archetype, ability, seed, complete: stub(/Newsletter|word you don't/, /Notifications/, seen) });
    return seen.some((u) => /a word you don't know/.test(u));
  };
  const a: boolean[] = [], b: boolean[] = [];
  for (let seed = 0; seed < 6; seed++) { a.push(await masked('one', seed)); b.push(await masked('two', seed)); }
  assert.ok(a.some(Boolean), 'an unfamiliar word is sometimes not understood');
  assert.deepEqual(a, b, 'the same seeds mask the same words in another variation');
});

it('Patience ends a run that goes nowhere', async () => {
  const ability = { ...(await loadAbility('typical')), attention: { ...(await loadAbility('typical')).attention, secondsPerPatience: 1 } };
  const r = await paperRun({ variation: 'v', file: FILE, task: task(['news'], { maxActions: 50 }), archetype: who, ability, seed: 0,
    complete: (async () => ({ model: 's', value: { thought: 't', action: 'scroll_up' } })) as Complete });
  assert.equal(r.found, false);
  assert.equal(r.ranOut, true);
  assert.ok(r.steps < 200);
});

it('the one-sided Mann-Whitney test, and the report', () => {
  assert.equal(mannWhitneyGreater([1, 2, 3], [4, 5, 6]), 1 / 20);
  assert.equal(mannWhitneyGreater([4, 5, 6], [1, 2, 3]), 1);
  assert.ok(mannWhitneyGreater([1, 2, 3, 4], [1, 2, 3, 4]) > 0.4);
  const big = Array.from({ length: 15 }, (_, i) => i), bigger = big.map((x) => x + 10);
  assert.ok(mannWhitneyGreater(big, bigger) < 0.01, 'the normal approximation, past 20 values');
  const run = (variation: string, seconds: number) => ({ variation, task: 't', archetype: 'a', seed: 0, found: true, gaveUp: false, ranOut: false, seconds, steps: 1,
    scrolls: 0, opens: 0, wrongOpens: 0, wrongSets: 0, first: 'set x', patienceLeft: 10, path: [], thoughts: [], time: {} });
  const runs = [run('fixed', 5), run('fixed', 6), run('fixed', 7), run('broken', 15), run('broken', 16), run('broken', 17)];
  const s = summarise(runs, ['fixed', 'broken']);
  assert.equal(s.find((x) => x.variation === 'broken')!.pSlower, 1 / 20);
  assert.match(paperMarkdown('x', ['fixed', 'broken'], runs, 'today'), /\| broken \| 3\/3 \| 16\.0 \|/);
});
