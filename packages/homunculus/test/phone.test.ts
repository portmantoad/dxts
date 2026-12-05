import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import { chromium } from 'playwright';
import { contextFor } from '@dxts/perceive/browser/session.ts';
import { pxPerDegree, viewingOf } from '@dxts/perceive/attention/visual-field.ts';
import { loadAbility, REPO } from '@dxts/core/personas.ts';
import { drivePersona } from '../src/runners/direct.ts';
import { hitAreaInPage } from '../src/director/persona-run.ts';
import { RunStore, type PersonaRunRecord } from '../src/runners/runs.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import type { Turn } from '@dxts/core/brief.ts';
import { marksIn, turn } from '../../../test/data/agents.ts';

let records: string;
let store: RunStore;
before(async () => { records = await mkdtemp(join(tmpdir(), 'homunculus-phone-')); store = new RunStore(REPO, records); });
after(async () => { await store?.close(); await rm(records, { recursive: true, force: true }); });

it('a phone profile is a mobile browser at phone size; the large-text one has half the CSS px', async () => {
  const browser = await chromium.launch();
  try {
    for (const [id, width] of [['typical-phone', 390], ['marguerite-phone', 195]] as const) {
      const page = await (await contextFor(browser, await loadAbility(id))).newPage();
      await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><p>x</p>');
      const got = await page.evaluate(() => ({ width: innerWidth, coarse: matchMedia('(pointer: coarse)').matches, hover: matchMedia('(hover: hover)').matches,
        mobile: /Android.*Mobile/.test(navigator.userAgent), touch: navigator.maxTouchPoints > 0, dpr: devicePixelRatio }));
      assert.deepEqual(got, { width, coarse: true, hover: false, mobile: true, touch: true, dpr: id === 'typical-phone' ? 3 : 6 }, id);
    }
  } finally { await browser.close(); }
});

it("a CSS px on a phone at 32 cm subtends about what it does on a laptop at 50 cm", async () => {
  const phone = pxPerDegree(viewingOf(await loadAbility('typical-phone'))), laptop = pxPerDegree(viewingOf(await loadAbility('typical')));
  assert.ok(Math.abs(phone - 33.7) < 0.3 && Math.abs(laptop - 33) < 0.3, `${phone} ${laptop}`);
});

it("on a phone: hover does nothing, a field's keyboard hides the Save bar until Done, then a tap saves", async () => {
  let step = 0;
  const seen: string[] = [];
  const agent: Complete = async ({ user }) => {
    const latest = user.slice(user.lastIndexOf('Page: "'));
    seen.push(user.slice(user.lastIndexOf('You chose') >= 0 ? user.lastIndexOf('You chose') : 0));
    const marks = marksIn(user);
    const mark = (re: RegExp) => marks.find((m) => re.test(`${m.kind} ${m.label}`))?.mark;
    let action: Turn['action'];
    if (step === 0) action = { type: 'hover', target: mark(/Who sees/) };
    else if (step === 1) action = { type: 'type', target: mark(/text field/), text: 'Ada' };
    else if (step === 2) { assert.ok(!/button "Save"/.test(latest), `Save is under the keyboard:\n${latest}`); action = { type: 'press', text: 'Done' }; }
    else if (step === 3) { action = { type: 'click', target: mark(/button Save/) }; }
    else action = { type: 'done', text: 'Saved.' };
    step++;
    return { value: turn(action) as never, model: 'scripted' };
  };
  const r = await store.startPersonaRun({ task: { id: 'phone-form', prompt: 'You want other members to see you as Ada.', startUrl: '/test/data/pages/phone-form.html', maxActions: 10,
    success: { kind: 'state', expression: "document.body.dataset.saved === '1'" }, keyElements: [] } as never,
    ability: 'typical-phone', archetype: join(REPO, 'fixtures/archetypes/returning-customer.yaml'), seed: 's1' });
  await drivePersona(store, r.id, agent);
  const rec = store.get(r.id) as PersonaRunRecord;
  const resolved = rec.personaTurns!.map((t) => t.resolved);
  assert.match(resolved[0]!, /hover: not on a touchscreen/);
  assert.match(rec.personaTurns![1]!.reply, /keyboard comes up over the bottom of the screen/);
  assert.match(resolved[2]!, /press Done/);
  assert.match(rec.personaTurns![2]!.reply, /The keyboard goes away/);
  assert.match(resolved[3]!, /^tap \[\d+\] #save/);
  assert.equal(rec.summary!.outcome, 'success', resolved.join(' → '));
  assert.ok(rec.personaTurns!.flatMap((t) => t.clock).some((c) => /on the phone's keyboard/.test(c.what)), 'typing at the phone rate');
});

it("the keyboard shrinks the visual viewport, so a bar that follows it stays above the keys", async () => {
  let step = 0;
  const agent: Complete = async ({ user }) => {
    const latest = user.slice(user.lastIndexOf('Page: "'));
    const mark = (re: RegExp) => marksIn(user).find((m) => re.test(`${m.kind} ${m.label}`))?.mark;
    let action: Turn['action'];
    if (step === 0) action = { type: 'type', target: mark(/text field/), text: 'Ada' };
    else if (step === 1) { assert.match(latest, /button "Save"/, `Save rides above the keyboard:\n${latest}`); action = { type: 'click', target: mark(/button Save/) }; }
    else action = { type: 'done', text: 'Saved.' };
    step++;
    return { value: turn(action) as never, model: 'scripted' };
  };
  const r = await store.startPersonaRun({ task: { id: 'phone-form-lifted', prompt: 'You want other members to see you as Ada.', startUrl: '/test/data/pages/phone-form-lifted.html', maxActions: 10,
    success: { kind: 'state', expression: "document.body.dataset.saved === '1'" }, keyElements: [] } as never,
    ability: 'typical-phone', archetype: join(REPO, 'fixtures/archetypes/returning-customer.yaml'), seed: 's1' });
  await drivePersona(store, r.id, agent);
  const rec = store.get(r.id) as PersonaRunRecord;
  assert.match(rec.personaTurns![1]!.resolved, /^tap \[\d+\] #save/, rec.personaTurns!.map((x) => x.resolved).join(' → '));
  assert.equal(rec.summary!.outcome, 'success');
});

it("a tap's target is the area that takes it: a checkbox's label card, a clear ring and the link round a word count, a bare small button doesn't; a tap on a covered control lands on the cover", async () => {
  const sizes: Record<string, string> = {};
  let step = 0, ring: number | undefined;
  const agent: Complete = async ({ user }) => {
    const marks = marksIn(user);
    const m = (re: RegExp) => marks.find((x) => re.test(`${x.kind} ${x.label}`))?.mark;
    const qs = () => marks.filter((x) => /button/.test(x.kind) && x.label === '?').map((x) => x.mark);
    // The tap lands on the overlay, which closes. The second "?" is looked for first: which marks a glance shows
    // depends on the attention model, and this test is about tap areas.
    const plan: Turn['action'][] = [{ type: 'click', target: m(/Your sit/) }, { type: 'look', text: 'top' },
      { type: 'click', target: m(/Spacious/) }, { type: 'click', target: qs()[0] }, { type: 'look', text: 'the left' },
      { type: 'click', target: qs().find((q) => q !== ring) }, { type: 'click', target: m(/Settings/) }];
    if (step === 3) ring = qs()[0];
    const action = plan[step] ?? { type: 'give_up', text: 'x' };
    step++;
    return { value: turn(action) as never, model: 'scripted' };
  };
  const r = await store.startPersonaRun({ task: { id: 'taps', prompt: 'You want a roomy sit.', startUrl: '/test/data/pages/tap-areas.html', maxActions: 10,
    success: { kind: 'state', expression: 'false' }, keyElements: [] } as never, ability: 'typical-phone', archetype: join(REPO, 'fixtures/archetypes/returning-customer.yaml'), seed: 's1' });
  await drivePersona(store, r.id, agent);
  const rec = store.get(r.id) as PersonaRunRecord;
  for (const t of rec.personaTurns!) for (const c of t.checks ?? []) if (c.check === 'operating') sizes[c.subject] = c.effects?.[0]?.name ?? '';
  const resolved = rec.personaTurns!.map((t) => t.resolved);
  assert.match(resolved[0]!, /covered by div\.overlay|covered by div#ov|went to that/, resolved.join(' → '));
  assert.equal(resolved.length, 8, resolved.join(' → '));
  assert.match(resolved[6]!, /^tap \[\d+\] (#navset|#lab|.*navset.*)/, resolved.join(' → '));
  assert.ok(!Object.keys(sizes).some((k) => /navset|lab/.test(k)), `the link's 44 px counts, not its word's: ${JSON.stringify(sizes)}`);
  assert.ok(!('#spacious' in sizes) && !('#ring' in sizes), `no miss chance for a 44 px area: ${JSON.stringify(sizes)} | ${resolved.join(' → ')}`);
  assert.match(sizes["#bare"] ?? "", /touch target 2[01] px, under 24/, JSON.stringify(sizes) + " | " + resolved.join(" → "));
});

it("a word or icon tapped inside a control is measured as the control", async () => {
  const browser = await chromium.launch();
  try {
    const page = await (await contextFor(browser, await loadAbility('typical-phone'))).newPage();
    await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1"><nav>
      <a href="#" style="display:inline-flex;flex-direction:column;align-items:center;padding:6px 18px;min-height:44px;min-width:64px;box-sizing:border-box">
        <svg id="icon" width="22" height="22"></svg><span id="word" style="font-size:11px">Settings</span></a></nav>
      <p><span id="loose" style="font-size:11px">Not a control</span></p>`);
    await page.evaluate('globalThis.__name ??= (f) => f');
    for (const id of ['#word', '#icon']) {
      const hit = await page.locator(id).evaluate(hitAreaInPage);
      assert.ok(hit && hit.width >= 64 && hit.height >= 44, `${id}: ${JSON.stringify(hit)}`);
    }
    const loose = await page.locator('#loose').evaluate(hitAreaInPage);
    assert.ok(loose && loose.height < 24, `a word that is no control is its own size: ${JSON.stringify(loose)}`);
  } finally { await browser.close(); }
});
