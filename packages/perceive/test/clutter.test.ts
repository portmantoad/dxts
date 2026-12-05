// Marguerite: for typical vision the quiet link is noticed anyway.
import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { serve, type Served } from '@dxts/perceive/browser/serve.ts';
import { contextFor } from '@dxts/perceive/browser/session.ts';
import { extractPage, type PageExtract } from '@dxts/perceive/perceive/extract.ts';
import { loadAbility, REPO } from '@dxts/core/personas.ts';
import { loadFixtureArchetypes } from '@dxts/core/fixtures.ts';
import { attentionClutter, inTheWay, onNoPath, priorityOrder } from '@dxts/perceive/audit/clutter.ts';
import type { AbilityProfile, Archetype } from '@dxts/core/types.ts';

let server: Served, browser: Browser, ability: AbilityProfile, archetype: Archetype, base: PageExtract;
const URL_ = () => `${server.url}/test/data/pages/clutter.html`;
const open = async (hide?: string) => {
  const context = await contextFor(browser, ability);
  try {
    const page = await context.newPage();
    await page.goto(URL_());
    if (hide) await page.addStyleTag({ content: `${hide} { display: none !important; }` });
    return { page: await extractPage(page) };
  } finally { await context.close(); }
};
before(async () => {
  server = await serve(REPO); browser = await chromium.launch();
  ability = await loadAbility('marguerite'); [archetype] = (await loadFixtureArchetypes()) as [Archetype];
  base = (await open()).page;
});
after(async () => { await browser?.close(); await server?.close(); });

const common = () => ({ page: base, ability, archetype, jargon: [], seed: 'clutter-test', draws: 120 });

it('the promo is on no path and takes more looking than the key link: it is not earning its place', () => {
  const none = onNoPath(base, ['#download']).map((e) => e.selector);
  assert.ok(!none.includes('#download'), 'the key is on the path');
  assert.ok(!none.includes('body > main > h1'), 'headings are the page\'s hierarchy, never clutter');
  const r = attentionClutter({ ...common(), keySelectors: ['#download'], keys: ['#download'] });
  assert.ok(r.pageShare > 0.2, `page clutter share ${r.pageShare}`);
  const promo = r.notEarning.find((n) => /summer sale/i.test(n.text));
  assert.ok(promo && promo.share > r.keyShare!, JSON.stringify(r));
  assert.ok(r.notEarning.every((n) => n.share > r.keyShare!), 'only what takes more looking than the key');
});

it('removing the promo helps the quiet link; the gain is measured removed and hidden in place', async () => {
  const way = await inTheWay({ ...common(), keySelectors: ['#download'], removed: (sel) => open(sel), top: 4 });
  const promo = way.find((w) => /summer sale/i.test(w.text));
  assert.ok(promo, JSON.stringify(way.map((w) => [w.text, w.best])));
  assert.ok(promo!.keys[0]!.removed.noticedWithin3s > 0);
  assert.equal(typeof promo!.keys[0]!.hidden.noticedWithin3s, 'number');
});

it('in the settings menu the needed item is read after three that no goal needs', () => {
  const order = priorityOrder({ ...common(), importance: new Map([['#export', 1.5]]) });
  const menu = order.find((g) => g.members.some((m) => m.selector === '#export'))!;
  assert.ok(menu, JSON.stringify(order.map((g) => g.group)));
  assert.equal(menu.members.length, 4);
  assert.ok(menu.agreement !== null && menu.agreement < 0, `agreement ${menu.agreement}`);
  assert.ok(menu.misplaced[0]!.before.length >= 1);
});
