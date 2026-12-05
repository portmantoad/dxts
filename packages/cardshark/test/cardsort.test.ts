import assert from 'node:assert/strict';
import { it } from 'node:test';
import { acrossSets, agreement, capsFor, sortKey, cardsMarkdown, consensus, cooccurrence, groupMissing, lintTemplate, readSet, sortCards, type CardsFile, type CardTemplate, type Sort } from '../src/cardsort.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import type { Archetype } from '@dxts/core/types.ts';

const FILE: CardsFile = { app: 'Larkspur', sets: [{ id: 'settings', title: 'the settings of your account', cards: [
  { id: 'email', label: 'Change email' }, { id: 'password', label: 'Change password' }, { id: 'delete', label: 'Delete account' },
  { id: 'paper', label: 'Default paper' }, { id: 'size', label: 'Default print size' }, { id: 'border', label: 'White border' },
], current: [
  { group: 'Account', cards: ['password'] },
  { group: 'Printing', cards: ['email', 'paper', 'size', 'border'] },
  { group: 'More', cards: ['delete'], hidden: true },
] }] };
const SET = FILE.sets[0]!;
const who: Archetype = { id: 'customer', context: 'Orders prints of family photos now and then.', domainKnowledge: 0,
  knowledge: { familiar: ['print', 'photo'], unfamiliar: ['border'], habits: [] }, timePressure: 1, goals: [] } as unknown as Archetype;

const sorter = (mode: 'sense' | 'closed'): Complete => (async ({ user }) => {
  const cards = [...user.matchAll(/^(\d+)\. (.+)$/gm)].map((m) => ({ n: Number(m[1]), label: m[2]! }));
  const account = cards.filter((c) => /email|password|account/i.test(c.label)).map((c) => c.n);
  const printing = cards.filter((c) => !/email|password|account/i.test(c.label)).map((c) => c.n);
  if (mode === 'closed') return { model: 'stub', value: { thought: 't', placements: [...account.map((card) => ({ card, section: 'Account' })), ...printing.map((card) => ({ card, section: 'Printing' }))] } };
  return { model: 'stub', value: { thought: 't', groups: [{ name: 'My account', cards: account }, { name: 'Prints', cards: printing }],
    inView: cards.filter((c) => /email|delete/i.test(c.label)).map((c) => c.n) } };
}) as Complete;

it('a sort shows the cards shuffled and numbered, masks unfamiliar words, and maps the numbers back to cards', async () => {
  let seen = '';
  const spy = (async (req) => { seen = req.user; return sorter('sense')(req); }) as Complete;
  const s = await sortCards({ file: FILE, set: SET, archetype: who, seed: 0, kind: 'open', complete: spy });
  assert.deepEqual(s.groups.map((g) => [g.name, [...g.cards].sort()]), [['My account', ['delete', 'email', 'password']], ['Prints', ['border', 'paper', 'size']]]);
  assert.deepEqual([...s.inView].sort(), ['delete', 'email']);
  assert.match(seen, /^\d\. /m);
  const orders: string[] = [];
  for (const seed of [0, 1, 2]) { await sortCards({ file: FILE, set: SET, archetype: who, seed, kind: 'open', complete: spy }); orders.push([...seen.matchAll(/^\d\. (.+)$/gm)].map((m) => m[1]).join('|')); }
  assert.ok(new Set(orders).size > 1, 'a fresh order each seed');
  // "border" is on the unfamiliar list: some seed masks it.
  const masked: boolean[] = [];
  const spyClosed = (async (req) => { seen = req.user; return sorter('closed')(req); }) as Complete;
  for (const seed of [0, 1, 2, 3, 4, 5]) { await sortCards({ file: FILE, set: SET, archetype: { ...who, domainKnowledge: -2 } as Archetype, seed, kind: 'closed', complete: spyClosed }); masked.push(/a word you don't know/.test(seen)); }
  assert.ok(masked.some(Boolean), 'an unfamiliar word is sometimes not understood');
  assert.match(seen, /The sections:\n- Account\n- Printing\n\n|The sections:\n- Account\n- Printing$/, 'a group behind "more" is no section');
});

it('a kept sort is reused only when the same question is asked', async () => {
  let calls = 0;
  const counting = (async (req) => { calls++; return sorter('sense')(req); }) as Complete;
  const first = await sortCards({ file: FILE, set: SET, archetype: who, seed: 0, kind: 'open', complete: counting });
  const cache = new Map([['settings|customer|0|open', first]]);
  await sortCards({ file: FILE, set: SET, archetype: who, seed: 0, kind: 'open', complete: counting, cache });
  assert.equal(calls, 1);
  await sortCards({ file: { ...FILE, context: 'A photo printing site.' }, set: SET, archetype: who, seed: 0, kind: 'open', complete: counting, cache });
  assert.equal(calls, 2, 'the question changed');
  await sortCards({ file: FILE, set: SET, archetype: who, seed: 0, kind: 'open', complete: counting, cache, model: 'claude-opus-5-5' });
  assert.equal(calls, 2, 'the default model is the same question');
  const other = await sortCards({ file: FILE, set: SET, archetype: who, seed: 0, kind: 'open', complete: counting, cache, model: 'claude-haiku-5-5' });
  assert.equal(calls, 3, 'another model is another question');
  assert.equal(other.model, 'claude-haiku-5-5');
});

it('the consensus joins what is put together, and stops below one half', () => {
  const m = [[1, 0.9, 0.8, 0.1], [0.9, 1, 0.7, 0.2], [0.8, 0.7, 1, 0.3], [0.1, 0.2, 0.3, 1]];
  assert.deepEqual(consensus(m).map((c) => [...c].sort()), [[3], [0, 1, 2]]);
});

it('the analysis finds the misgrouped card, the buried one, and agreement well above chance', async () => {
  const sorts: Sort[] = [];
  for (let seed = 0; seed < 4; seed++) for (const kind of ['open', 'closed'] as const) sorts.push(await sortCards({ file: FILE, set: SET, archetype: who, seed, kind, complete: sorter(kind === 'open' ? 'sense' : 'closed') }));
  const r = readSet(FILE, SET, sorts);
  const card = (id: string) => r.cards.find((c) => c.id === id)!;
  assert.equal(card('email').misgrouped, true, 'filed under Printing; every closed sort puts it in Account');
  assert.equal(card('paper').misgrouped, false);
  assert.equal(card('delete').buried, true, 'behind "more", wanted in view');
  assert.equal(card('email').buried, false, 'wanted in view, and already in view');
  assert.deepEqual(r.groups.map((g) => [...g.cards].sort()), [['delete', 'email', 'password'], ['border', 'paper', 'size']].sort((a, b) => r.groups.findIndex((g) => g.cards.includes(a[0]!)) - r.groups.findIndex((g) => g.cards.includes(b[0]!))));
  assert.ok(r.groups[0]!.names.includes('my account') || r.groups[1]!.names.includes('my account'));
  assert.ok(r.agreement.observed > r.agreement.chance + 0.2, `${r.agreement.observed} against ${r.agreement.chance}`);
  const md = cardsMarkdown(FILE, [r], acrossSets(FILE), sorts, 'today');
  assert.match(md, /\*\*Misgrouped: most closed sorts put it elsewhere\*\*\n\n- Change email: in Printing; 100 % put it in Account, 0 % in Printing/);
  assert.match(md, /\*\*Buried: wanted in view, behind "more"\*\*\n\n- Delete account: 100 % of open sorts want it in view/);
});

it('open sorts name the cards they would never use and what they missed; the report keeps a third or more', async () => {
  const asked = (async (req) => {
    const r = await sorter('sense')(req);
    const n = (re: RegExp) => [...req.user.matchAll(/^(\d+)\. (.+)$/gm)].find((m) => re.test(m[2]!))![1];
    const seed = Number(/seed (\d)/.exec(req.user)?.[1] ?? 0);
    return { ...r, value: { ...(r.value as object), unneeded: [Number(n(/border|word you/)), ...(seed === 0 ? [Number(n(/paper/))] : [])], missing: ['gift wrapping'] } };
  }) as Complete;
  const sorts: Sort[] = [];
  for (let seed = 0; seed < 4; seed++) sorts.push(await sortCards({ file: FILE, set: SET, archetype: who, seed, kind: 'open',
    complete: ((req) => asked({ ...req, user: `${req.user}\nseed ${seed}` })) as Complete }));
  const r = readSet(FILE, SET, sorts);
  assert.equal(r.cards.find((c) => c.id === 'border')!.unneeded, 1);
  assert.equal(r.cards.find((c) => c.id === 'paper')!.unneeded, 0.25);
  assert.equal(r.missing.length, 4);
  const md = cardsMarkdown(FILE, [r], acrossSets(FILE), sorts, 'today');
  assert.match(md, /\*\*Unneeded: open sorts that would never use it\*\*\n\n- White border: 100 % of open sorts\n\n/, 'one sort in four is not enough');
  assert.match(md, /- 4 of 4 sorts \(customer\): "gift wrapping"/);
  const plain = await sortCards({ file: FILE, set: SET, archetype: who, seed: 0, kind: 'open', complete: sorter('sense') });
  assert.equal(plain.unneeded, undefined);
  assert.equal(plain.missing, undefined);
});

it('the same missing wish in different words is one group, counted by the sorts that asked', () => {
  const m = (words: string, archetype: string, seed: number) => ({ words, archetype, seed });
  const g = groupMissing([m('random seed / reroll the pattern', 'a', 0), m('random seed to reshuffle the stains', 'b', 0), m('save as preset', 'a', 0),
    m('Random seed, re-roll', 'a', 1), m('paper stock / absorbency', 'b', 1), m('a different paper stock', 'c', 0), m('paper colour', 'c', 1)]);
  assert.deepEqual(g.map((x) => [x.sorts, x.words.length]), [[3, 3], [2, 2], [1, 1], [1, 1]]);
  assert.deepEqual(g[0]!.archetypes, ['a', 'b']);
  assert.ok(g.some((x) => x.words.includes('paper colour') && x.words.length === 1), 'one shared word is not enough between longer phrases');
});

it('a card behind its group\'s own "More" is hidden: buried when most sorts want it in view', async () => {
  const pick = ['email', 'password', 'delete', 'paper', 'size', 'border'];
  const file: CardsFile = { ...FILE, sets: [{ ...SET, cards: SET.cards.filter((c) => pick.includes(c.id)),
    current: [{ group: 'Account', cards: ['password', 'email', 'delete'], more: ['email', 'delete'] }, { group: 'Printing', cards: ['paper', 'size', 'border'] }] }] };
  const set = file.sets[0]!;
  const sorts: Sort[] = [];
  for (let seed = 0; seed < 3; seed++) sorts.push(await sortCards({ file, set, archetype: who, seed, kind: 'open', complete: sorter('sense') }));
  const r = readSet(file, set, sorts);
  assert.equal(r.cards.find((c) => c.id === 'email')!.buried, true);
  assert.equal(r.cards.find((c) => c.id === 'password')!.buried, false);
  assert.match(cardsMarkdown(file, [r], [], sorts, 'today'), /- Account: Change password; behind its "More": Change email, Delete account/);
});

it('sorts that agree on nothing sit at chance', () => {
  const splits = [['email', 'paper', 'size'], ['password', 'paper', 'border'], ['email', 'delete', 'border'], ['password', 'size', 'delete']];
  const sorts = splits.map((a, i) => ({ set: 'settings', archetype: 'x', seed: i, kind: 'open', key: '', thought: '', inView: [], unplaced: [],
    groups: [{ name: 'a', cards: a }, { name: 'b', cards: SET.cards.map((c) => c.id).filter((c) => !a.includes(c)) }] }) as Sort);
  const a = agreement(sorts);
  assert.ok(Math.abs(a.observed - a.chance) < 0.1, `${a.observed} against ${a.chance}`);
  const m = cooccurrence(SET.cards.map((c) => c.id), sorts);
  assert.ok(m.flat().every((x) => x === 1 || x <= 0.5), 'no pair together in most sorts');
});

it('one card in different places across sets', () => {
  const two: CardsFile = { app: 'x', sets: [
    { id: 'a', title: 'a', cards: [{ id: 'dot', label: 'Dot size' }, { id: 'ink', label: 'Inks' }, { id: 'misreg', label: 'Misregistration' }], current: [{ group: 'g', cards: ['misreg', 'ink', 'dot'] }] },
    { id: 'b', title: 'b', cards: [{ id: 'dot', label: 'Dot size' }, { id: 'misreg', label: 'Misregistration' }, { id: 'paper', label: 'Paper' }], current: [{ group: 'g', cards: ['paper', 'dot', 'misreg'] }] },
  ] };
  const across = acrossSets(two);
  assert.deepEqual(across.map((x) => [x.id, x.spread]), [['misreg', 1], ['dot', 0.5]]);
});

it('the template lint flags a setting out of place and a key block over its cap, and passes a clean set', () => {
  const cards = [{ id: 'scale', label: 'Scale' }, { id: 'inks', label: 'Inks' }, { id: 'misreg', label: 'Misregistration' }, { id: 'grain', label: 'Grain' },
    { id: 'wear', label: 'Wear' }, { id: 'paper', label: 'Paper' }];
  const t: CardTemplate = { sections: ['Key controls', 'Process', 'Flaws', 'Surface'], first: ['scale'], last: ['paper'], key: { group: 'Key controls', max: 3 }, places: { misreg: 'Key controls', wear: 'Flaws' } };
  const clean = { id: 'clean', title: 'a', cards, current: [{ group: 'Key controls', cards: ['scale', 'inks', 'misreg'] }, { group: 'Process', cards: ['grain'] }, { group: 'Flaws', cards: ['wear'] }, { group: 'Surface', cards: ['paper'] }] };
  const out = { id: 'out', title: 'b', cards, current: [{ group: 'Key controls', cards: ['scale', 'inks', 'grain'] }, { group: 'Flaws', cards: ['misreg', 'wear'] }, { group: 'Surface', cards: ['paper'] }] };
  const big = { id: 'big', title: 'c', cards, current: [{ group: 'Key controls', cards: ['scale', 'inks', 'misreg', 'grain'] }, { group: 'Flaws', cards: ['wear'] }, { group: 'Surface', cards: ['paper'] }] };
  const f = (sets: CardsFile['sets']) => lintTemplate({ app: 'x', sets }, { ...t, spread: 2 });
  assert.deepEqual(f([clean]), []);
  assert.deepEqual(f([out]).map((x) => [x.kind, x.card]), [['out of place', 'misreg']]);
  assert.deepEqual(f([big]).map((x) => x.kind), ['key block over its cap']);
  const keyed = { ...clean, id: 'keyed', current: [{ group: 'Key controls', cards: ['scale', 'inks', 'wear'] }, { group: 'Process', cards: ['grain', 'misreg'] }, { group: 'Surface', cards: ['paper'] }] };
  assert.deepEqual(f([keyed]).map((x) => [x.kind, x.card]), [['out of place', 'misreg']], 'Wear in the key block is fine; Misregistration in Process is not');
  const swapped = { ...clean, id: 'swapped', current: [{ group: 'Surface', cards: ['paper'] }, ...clean.current.slice(0, 3)] };
  assert.deepEqual(f([swapped]).map((x) => x.kind).sort(), ['not first', 'not last', 'sections out of order']);
  const across = lintTemplate({ app: 'x', sets: [clean, { ...clean, id: 'clean2', current: [{ group: 'Key controls', cards: ['scale', 'grain', 'inks'] }, { group: 'Process', cards: ['misreg'] }, { group: 'Flaws', cards: ['wear'] }, { group: 'Surface', cards: ['paper'] }] }] }, { sections: t.sections });
  assert.deepEqual(across.map((x) => x.card), ['grain']);
});

it('caps sit below the uncapped sorts\' own group count, and a capped sort is asked for at most that many', async () => {
  const uncapped = (n: number) => ({ groups: Array.from({ length: n }, (_, i) => ({ name: `g${i}`, cards: [] })) }) as unknown as Sort;
  assert.deepEqual(capsFor([uncapped(9), uncapped(10)]), [4, 5, 6, 7, 8], 'Opus on 50 cards: 9.5 groups');
  assert.deepEqual(capsFor([uncapped(5)]), [3, 4], 'never below 3, no cap twice');
  assert.deepEqual(capsFor([uncapped(3)]), [], 'no caps where the uncapped sorts make 3 groups or fewer');
  assert.deepEqual(capsFor([]), []);
  let system = '';
  const spy = (async (req) => { system = req.system; return sorter('sense')(req); }) as Complete;
  const plain = await sortCards({ file: FILE, set: SET, archetype: who, seed: 1, kind: 'open', complete: spy });
  assert.doesNotMatch(system, /no more than/);
  const capped = await sortCards({ file: FILE, set: SET, archetype: who, seed: 1, kind: 'open', complete: spy, cap: 2 });
  assert.match(system, /name them in your own words\. Make no more than 2 groups\./);
  assert.equal(capped.cap, 2);
  assert.notEqual(capped.key, plain.key, 'a capped sort is another question');
  assert.notEqual(sortKey(capped), sortKey(plain), 'and both are kept: the uncapped one is the probe');
  const closed = await sortCards({ file: FILE, set: SET, archetype: who, seed: 1, kind: 'closed', complete: sorter('closed'), cap: 2 });
  assert.equal(closed.cap, undefined, 'closed sorts place into the sections; no cap');
});

it('the groups and what is wanted in view come from the uncapped sorts, the broad groups above them from the capped', () => {
  const sort = (cap: number | undefined, groups: string[][], inView: string[]): Sort =>
    ({ set: 'settings', archetype: 'customer', seed: 0, kind: 'open', key: 'k', groups: groups.map((cards, i) => ({ name: `g${i}`, cards })), inView, unplaced: [], thought: '', ...(cap ? { cap } : {}) });
  const fine = [['email', 'password'], ['delete'], ['paper', 'size'], ['border']];
  const broad = [['email', 'password', 'delete'], ['paper', 'size', 'border']];
  const sorts = [sort(undefined, fine, ['email', 'paper']), sort(undefined, fine, ['email']), sort(3, broad, []), sort(3, broad, [])];
  const r = readSet(FILE, SET, sorts);
  assert.deepEqual(r.groups.map((g) => [...g.cards].sort()), [['email', 'password'], ['delete'], ['paper', 'size'], ['border']].map((g) => g.sort()).sort((a, b) => r.groups.findIndex((g) => g.cards.includes(a[0]!)) - r.groups.findIndex((g) => g.cards.includes(b[0]!))));
  assert.equal(r.broad?.length, 2, 'the capped sorts\' two broad groups');
  assert.equal(r.cards.find((c) => c.id === 'email')!.inView, 1, 'both uncapped sorts want it in view; the capped aren\'t asked');
  assert.equal(r.cards.find((c) => c.id === 'paper')!.inView, 0.5);
  assert.equal(readSet(FILE, SET, sorts.slice(0, 2)).broad, undefined, 'no capped sorts, no broad groups');
  assert.match(cardsMarkdown(FILE, [r], acrossSets(FILE), sorts, 'today'), /\*\*The broad groups above them\*\* \(the capped sorts\)/);
});

it('a kept uncapped sort of the same cards stands though the prompt has changed; with other cards it is asked again', async () => {
  let calls = 0;
  const counting = (async (req) => { calls++; return sorter('sense')(req); }) as Complete;
  const old = { ...(await sortCards({ file: FILE, set: SET, archetype: who, seed: 0, kind: 'open', complete: counting })), key: 'an older prompt' };
  const cache = new Map([[sortKey(old), old]]);
  await sortCards({ file: FILE, set: SET, archetype: who, seed: 0, kind: 'open', complete: counting, cache, sameCards: true });
  assert.equal(calls, 1, 'kept');
  await sortCards({ file: FILE, set: SET, archetype: who, seed: 0, kind: 'open', complete: counting, cache });
  assert.equal(calls, 2, 'without sameCards, a changed prompt is asked again');
  const more = { ...SET, cards: [...SET.cards, { id: 'gift', label: 'Gift wrapping' }], current: [...SET.current, { group: 'Gifts', cards: ['gift'] }] };
  await sortCards({ file: FILE, set: more, archetype: who, seed: 0, kind: 'open', complete: counting, cache: new Map([[sortKey(old), old]]), sameCards: true });
  assert.equal(calls, 3, 'a card was added: asked again');
});
