import assert from 'node:assert/strict';
import { it } from 'node:test';
import { join } from 'node:path';
import { chanceOf, Chances, describe, mulberry32, seedFrom } from '@dxts/core/chance.ts';
import { identityHits, modelFacingFields } from '@dxts/core/identity-lint.ts';
import { loadAbility, loadArchetype, REPO } from '@dxts/core/personas.ts';

it('the same seed gives the same draws; different streams differ', () => {
  const draws = (seed: number) => { const c = new Chances(seed); return Array.from({ length: 50 }, () => c.draw()); };
  assert.deepEqual(draws(seedFrom('suite', 'marguerite', 'perception', 1, 'dice')), draws(seedFrom('suite', 'marguerite', 'perception', 1, 'dice')));
  assert.notDeepEqual(draws(seedFrom('a', 'dice')), draws(seedFrom('a', 'scanpath')));
});

it('100,000 percentile draws are uniform: chi-square below the p = 0.01 critical value', () => {
  const c = new Chances(seedFrom('uniformity'));
  const counts = new Array(100).fill(0);
  for (let i = 0; i < 100_000; i++) counts[c.draw()]++;
  const expected = 100_000 / 100;
  const chi2 = counts.reduce((s, n) => s + (n - expected) ** 2 / expected, 0);
  assert.ok(chi2 < 134.64, `chi-square ${chi2.toFixed(1)} with 99 degrees of freedom`);
  const r = mulberry32(7);
  for (let i = 0; i < 1000; i++) { const x = r(); assert.ok(x >= 0 && x < 1); }
});

it('chances equal a d20 roll against a difficulty, draw for draw: 5 points a step, never above 95 %', () => {
  // The d20 rule, kept only to prove the chances equal to it: d20 + modifier against a DC, a natural 1 always fails;
  // advantage keeps the higher of two, disadvantage the lower.
  const old = (r: () => number, dc: number, mod: number, mode: 'normal' | 'advantage' | 'disadvantage') => {
    const d = () => 1 + Math.floor(r() * 20);
    const rolls = mode === 'normal' ? [d()] : [d(), d()];
    const kept = mode === 'advantage' ? Math.max(...rolls) : mode === 'disadvantage' ? Math.min(...rolls) : rolls[0]!;
    return kept !== 1 && kept + mod >= dc;
  };
  const tries = { normal: 'one', advantage: 'second chance', disadvantage: 'both needed' } as const;
  for (let dc = 0; dc <= 26; dc++) for (let mod = -3; mod <= 3; mod++) for (const mode of ['normal', 'advantage', 'disadvantage'] as const) {
    const seed = seedFrom('equal', dc, mod, mode);
    const r = mulberry32(seed), c = new Chances(seed);
    for (let i = 0; i < 200; i++) {
      const was = old(r, dc, mod, mode);
      const now = c.check({ check: 'x', subject: 'x', effects: [{ name: 'start', points: 5 * (21 - dc) }, { name: 'stat', points: 5 * mod }], tries: tries[mode] }).success;
      assert.equal(now, was, `DC ${dc}, ${mod >= 0 ? '+' : ''}${mod}, ${mode}, draw ${i}`);
    }
  }
  assert.equal(chanceOf([{ name: 'a', points: 200 }]), 0.95);
  assert.equal(chanceOf([{ name: 'a', points: 50 }], 'second chance'), 0.75);
  assert.equal(describe({ points: 35, tries: 'one', effects: [{ name: 'to start', points: 65 }, { name: 'contrast under 3:1', points: -30 }] }),
    'a 35 % chance: 65 to start, −30 contrast under 3:1');
});

it('identity lint blocks ages, diagnoses and demographic words, and passes the shipped personas', async () => {
  for (const [text, word] of [['a 71-year-old who reads slowly', '71-year-old'], ['someone who is dyslexic', 'dyslexic'],
    ['She distrusts ads', 'she'], ['a retired bookkeeper', 'retired'], ['has glaucoma', 'glaucoma'], ['aged 40', 'aged 40']]) {
    const hits = identityHits({ voice: text! });
    assert.ok(hits.some((h) => h.word.toLowerCase() === word), `"${text}" should be blocked for "${word}": ${JSON.stringify(hits)}`);
  }
  for (const ok of ['Careful and thorough.', 'Scrolls before reading.', 'Expects settings under My account.',
    'Reads status from icons and words.', 'Prefers black text on white.', 'Keeps family albums here.']) {
    assert.deepEqual(identityHits({ voice: ok }), [], ok);
  }
  const archetype = await loadArchetype(join(REPO, 'fixtures/archetypes/returning-customer.yaml'));
  for (const id of ['marguerite', 'baseline']) {
    assert.deepEqual(identityHits(modelFacingFields(archetype, await loadAbility(id))), [], id);
  }
});
