import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { blocksOf, layoutsFor, orderPatch, rankLayouts, layoutsMarkdown, type LayoutScore } from '../src/layouts.ts';

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

const file = { url: 'x', goals: [{ id: 'g', prompt: 'p', keys: ['#a'] }], blocks: [{ name: 'A', sel: '#a' }, { name: 'B', sel: '#b' }, { name: 'C', sel: '#c' }] };

it('lists the layout as it is first, then every distinct single move, or every order', () => {
  const moves = layoutsFor(file);
  assert.equal(moves[0]!.id, 'as it is');
  assert.deepEqual(moves.map((l) => l.order!.join('')), ['012', '102', '120', '021', '201'], 'six moves, four distinct, and as it is');
  assert.equal(new Set(moves.map((l) => l.id)).size, moves.length);
  const orders = layoutsFor({ ...file, generate: 'orders' });
  assert.equal(orders.length, 6);
  assert.equal(layoutsFor({ ...file, generate: 'orders', max: 3 }).length, 3);
  assert.deepEqual(layoutsFor({ ...file, layouts: [{ id: 'by hand', patch: 'document.body.dataset.x = 1' }] }).at(-1), { id: 'by hand', patch: 'document.body.dataset.x = 1' });
});

it('puts blocks in each other\'s places, across parents, and refuses a missing block or one inside another', async () => {
  const page = await browser.newPage();
  const html = '<main><section id="a">A</section><p>stays</p><section id="b">B</section></main><aside><section id="c">C</section></aside>';
  await page.setContent(html);
  await page.evaluate(orderPatch(blocksOf(file), [2, 0, 1]));
  assert.equal(await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').trim()), 'C stays A B');
  await page.setContent(html.replace('id="c"', 'id="z"'));
  await assert.rejects(page.evaluate(orderPatch(blocksOf(file), [1, 0, 2])), /layout: no #c/);
  await page.setContent('<div id="a"><div id="b">B</div></div><div id="c"></div>');
  await assert.rejects(page.evaluate(orderPatch(blocksOf(file), [1, 0, 2])), /one block holds another/);
  await page.close();
});

it('ranks by the mean over goals and shows the goal a layout hurts most', () => {
  const s = (layout: string, goal: string, keyP: number, error?: string): LayoutScore => ({ layout, goal, ability: 'typical', seed: 0, keyP, ...(error ? { error } : {}) });
  const ranks = rankLayouts([s('as it is', 'g1', 0.2), s('as it is', 'g2', 0.6), s('B first', 'g1', 0.9), s('B first', 'g2', 0.4), s('C first', 'g1', 0.1), s('C first', 'g2', 0.5), s('C first', 'g2', 0, 'layout: no #c')], ['g1', 'g2']);
  assert.deepEqual(ranks.map((r) => r.layout), ['B first', 'as it is', 'C first']);
  assert.equal(ranks[0]!.worst.goal, 'g2');
  assert.ok(Math.abs(ranks[0]!.worst.change + 0.2) < 1e-9);
  assert.equal(ranks[2]!.errors, 1, 'one of its three runs failed: last');
  const one = rankLayouts([...Array(20)].map((_, i) => s('as it is', 'g1', 0.5, i === 0 ? 'x' : undefined)).concat([s('B', 'g1', 0.4)]), ['g1']);
  assert.deepEqual(one.map((r) => r.layout), ['as it is', 'B'], 'one failure in twenty is still ranked');
  const md = layoutsMarkdown(ranks, ['g1', 'g2'], { 'B first': { g1: { key: 4, n: 5 }, g2: { key: 2, n: 5 } } });
  assert.match(md, /\| B first \| 65 % \| 90 % \| 40 % \| g2 -20 \| 4\/5, 2\/5 \|/);
});
