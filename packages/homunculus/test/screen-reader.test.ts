import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import { chromium } from 'playwright';
import { ScreenReader } from '../src/director/screen-reader.ts';
import { buildFindings } from '../src/report/findings.ts';
import { drivePersona } from '../src/runners/direct.ts';
import { RunStore, type PersonaRunRecord } from '../src/runners/runs.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import type { Turn } from '@dxts/core/brief.ts';
import { loadFixtures, type Fixture } from '@dxts/core/fixtures.ts';
import { REPO } from '@dxts/core/personas.ts';
import { turn } from '../../../test/data/agents.ts';

let records: string;
let store: RunStore;
let fixtures: Fixture[];
before(async () => { records = await mkdtemp(join(tmpdir(), 'homunculus-sr-')); store = new RunStore(REPO, records); fixtures = await loadFixtures(); });
after(async () => { await store?.close(); await rm(records, { recursive: true, force: true }); });

const heard = (user: string) => [...user.slice(user.lastIndexOf('You hear the page')).matchAll(/^\s+\[(\d+)\] "([^"]*)"/gm)].map((m) => ({ mark: Number(m[1]), phrase: m[2]! }));

function listener(want: RegExp): Complete {
  let step = 0, mark = 0;
  return async ({ user }) => {
    let action: Turn['action'];
    if (step === 0) { action = { type: 'sr', text: 'elements list' }; step++; }
    else if (step === 1) {
      const hit = heard(user).find((h) => want.test(h.phrase));
      if (hit) { mark = hit.mark; action = { type: 'focus', target: mark }; step++; } else action = { type: 'give_up', text: 'Nothing says what I need.' };
    } else if (step === 2) { action = { type: 'click', target: mark }; step++; }
    else if (step === 3 && /You hear the page[\s\S]*Page: "(Receipt|Order placed|Delivery addresses)/.test(user)) action = { type: 'done', text: 'Done.' };
    else action = { type: 'give_up', text: 'It did nothing.' };
    return { value: turn(action) as never, model: 'scripted' };
  };
}

async function run(id: string, variant: 'broken' | 'fixed', agent: Complete): Promise<PersonaRunRecord> {
  const f = fixtures.find((x) => x.id === id)!;
  const r = await store.startPersonaRun({ task: { ...f.task, startUrl: `/fixtures/${id}/${variant}.html` }, ability: 'ren',
    archetype: join(REPO, 'fixtures/archetypes/returning-customer.yaml'), jargon: ['Orbit'], seed: 's1' });
  await drivePersona(store, r.id, agent);
  return store.get(r.id) as PersonaRunRecord;
}

it("a plain overlay doesn't hide the page from the reader: Ren focuses a checkbox under it and ticks it; focus on it again is no lap round the page", async () => {
  let step = 0, mark = 0;
  const agent: Complete = async ({ user }) => {
    let action: Turn['action'];
    if (step === 0) action = { type: 'sr', text: 'elements list' };
    else if (step === 1) { mark = heard(user).find((h) => /^checkbox, Spacious/.test(h.phrase))?.mark ?? 0; action = mark ? { type: 'focus', target: mark } : { type: 'give_up', text: 'No checkbox.' }; }
    else if (step === 2) action = { type: 'focus', target: mark };
    else if (step === 3) action = { type: 'click', target: mark };
    else action = { type: 'done', text: 'Ticked.' };
    step++;
    return { value: turn(action) as never, model: 'scripted' };
  };
  const r = await store.startPersonaRun({ task: { id: 'overlay', prompt: 'You want a roomy sit.', startUrl: '/test/data/pages/overlay-checkbox.html', maxActions: 10,
    success: { kind: 'state', expression: "document.querySelector('#spacious').checked" }, keyElements: [] } as never,
    ability: 'ren', archetype: join(REPO, 'fixtures/archetypes/returning-customer.yaml'), seed: 's1' });
  await drivePersona(store, r.id, agent);
  const rec = store.get(r.id) as PersonaRunRecord;
  const resolved = rec.personaTurns!.map((t) => t.resolved);
  assert.match(resolved[1]!, /focus \[\d+\]: 1 Tab stops/, resolved.join(' → '));
  assert.match(resolved[2]!, /it has focus already/);
  assert.match(resolved[3]!, /^activate/);
  assert.equal(rec.summary!.outcome, 'success', resolved.join(' → '));
});

it('a modal dialog: the reader goes into it with focus, its list keeps to it, and its marks are its own controls', async () => {
  let step = 0, mark = 0;
  const seen: string[] = [];
  const agent: Complete = async ({ user }) => {
    const h = heard(user);
    seen.push(user.slice(user.lastIndexOf('You hear the page')));
    let action: Turn['action'];
    if (step === 0) action = { type: 'sr', text: 'elements list' };
    else if (step === 1) { mark = h.find((x) => /^button, Time in session/.test(x.phrase))!.mark; action = { type: 'focus', target: mark }; }
    else if (step === 2) action = { type: 'click', target: mark };
    else if (step === 3) action = { type: 'sr', text: 'elements list' };
    else if (step === 4) { mark = h.find((x) => /^radio, Timer/.test(x.phrase))?.mark ?? -1; action = { type: 'focus', target: mark }; }
    else if (step === 5) action = { type: 'click', target: mark };
    else action = { type: 'done', text: 'Timer.' };
    step++;
    return { value: turn(action) as never, model: 'scripted' };
  };
  const r = await store.startPersonaRun({ task: { id: 'modal', prompt: 'You want to be told when your time is up.', startUrl: '/test/data/pages/modal-clock.html', maxActions: 10,
    success: { kind: 'state', expression: "document.body.dataset.mode === 'timer'" }, keyElements: [] } as never,
    ability: 'ren', archetype: join(REPO, 'fixtures/archetypes/returning-customer.yaml'), seed: 's1' });
  await drivePersona(store, r.id, agent);
  const rec = store.get(r.id) as PersonaRunRecord;
  const resolved = rec.personaTurns!.map((t) => t.resolved);
  assert.match(seen[3]!, /"dialog, Session Clock"[\s\S]*"radio, Time in session/, seen[3]);
  assert.doesNotMatch(seen[3]!, /starts reading/, 'not read as a new page');
  assert.doesNotMatch(seen[4]!, /Compassionate|Setup/, 'the list keeps to the dialog');
  assert.match(resolved[4]!, /focus \[\d+\]: 1 Tab stops/, resolved.join(' → '));
  assert.equal(rec.summary!.outcome, 'success', resolved.join(' → '));
});

it('the first observation is what the reader says, with marks, and costs speech time, not glances', async () => {
  let first = '';
  const r = await run('unnamed-icon', 'fixed', async ({ user }) => { first ||= user; return { value: turn({ type: 'look', text: 'left' }) as never, model: 'x' }; });
  assert.match(first, /You hear the page through a screen reader\.\nPage: "Your orders – Larkspur"\nThe screen reader starts reading:/);
  assert.match(first, /\[\d+\] "link, Larkspur"/);
  assert.ok(!/You glanced at|You can read/.test(first), 'no sheet observation');
  const t = r.personaTurns![0]!;
  assert.match(t.resolved, /look: not available by screen reader/);
  assert.ok(r.summary!.timeBy.speech! > 0 && !r.summary!.timeBy.glance, JSON.stringify(r.summary!.timeBy));
});

it('unnamed icon: Ren hears "link" with no name on the broken twin, and gets the receipt on the fixed one', async () => {
  const fixed = await run('unnamed-icon', 'fixed', listener(/Download receipt/));
  assert.equal(fixed.summary!.outcome, 'success', fixed.personaTurns!.map((t) => t.resolved).join(' → '));
  const broken = await run('unnamed-icon', 'broken', listener(/Download receipt/));
  assert.equal(broken.summary!.outcome, 'gave_up');
  assert.ok(broken.personaTurns![0]!.reply.includes('"link"'), 'the unnamed link is announced by its role alone');
  const [f] = buildFindings([broken]);
  assert.equal(f!.selector, '#receipt');
  assert.equal(f!.tag, 'Comprehension');
  assert.match(f!.direction, /a label in the user's words/);
});

it('tab order: Ren hears "Reorder"; Tab never reaches it on the broken twin, but he can activate it from the reading cursor, at a cost', async () => {
  const fixed = await run('tab-order', 'fixed', listener(/Reorder/));
  assert.equal(fixed.summary!.outcome, 'success', fixed.personaTurns!.map((t) => t.resolved).join(' → '));
  const focus = fixed.personaTurns!.find((t) => t.turn.action.type === 'focus')!;
  assert.match(focus.resolved, /Tab stops/);
  const passed = Number(focus.resolved.match(/(\d+) Tab stops/)![1]);
  assert.ok(passed > 1 && (focus.reply.match(/^\s+\[\d+\] "/gm) ?? []).length >= passed, 'every element tabbed past is announced');
  assert.match(focus.reply, /"button, Reorder"/);
  const broken = await run('tab-order', 'broken', listener(/Reorder/));
  assert.match(broken.personaTurns!.find((t) => t.turn.action.type === 'focus')!.resolved, /can't reach it with Tab/);
  assert.match(broken.personaTurns!.find((t) => t.turn.action.type === 'click')!.resolved, /from the reading cursor/);
  assert.equal(broken.summary!.outcome, 'success', 'NVDA-style activation gets there');
  assert.ok(broken.summary!.patienceLeft < fixed.summary!.patienceLeft, 'but the dead focus costs Patience');
});

it('on the reading cursor, a screen-reader click activates without focus', async () => {
  let n = 0, mark = 0;
  const r = await run('tab-order', 'fixed', async ({ user }) => {
    if (n++ === 0) return { value: turn({ type: 'sr', text: 'elements list' }) as never, model: 'x' };
    mark ||= heard(user).find((h) => /Reorder/.test(h.phrase))!.mark;
    return { value: turn(n === 2 ? { type: 'click', target: mark } : { type: 'done', text: 'x' }) as never, model: 'x' };
  });
  assert.match(r.personaTurns![1]!.resolved, /from the reading cursor/);
  assert.equal(r.summary!.outcome, 'success');
});

it('a toggled checkbox is announced in its new state, by key or by click', async () => {
  const b = await chromium.launch();
  try {
    const page = await b.newPage();
    await page.setContent(`<!doctype html><title>t</title><main><h1>Setup</h1><button>Before</button>
      <label><input type="checkbox" id="body"><span>Body &amp; sensations</span></label></main>`);
    const sr = new ScreenReader(page); await sr.attach();
    await page.focus('text=Before'); let was = await sr.focusedPt(); await sr.focusChange(was);
    was = await sr.focusedPt(); await page.keyboard.press('Tab');
    assert.match((await sr.focusChange(was))[0]!.phrase, /Body & sensations, not checked/);
    was = await sr.focusedPt(); await page.keyboard.press('Space');
    assert.deepEqual((await sr.focusChange(was)).map((h) => h.phrase), ['checked']);
    was = await sr.focusedPt(); await page.keyboard.press('Space');
    assert.deepEqual((await sr.focusChange(was)).map((h) => h.phrase), ['not checked']);
  } finally { await b.close(); }
});

it('a slider is in the elements list, and an arrow key is answered with its new value', async () => {
  const b = await chromium.launch();
  try {
    const page = await b.newPage();
    await page.setContent(`<!doctype html><title>t</title><main><h1>Setup</h1><button>Before</button>
      <input type="range" id="g" min="0" max="4" value="2" aria-label="Guidance Level" aria-valuetext="2 of 4">
      <input type="range" id="p" min="0" max="4" value="1" aria-label="Pace"></main>
      <script>const g = document.getElementById('g'); g.addEventListener('input', () => g.setAttribute('aria-valuetext', g.value + ' of 4'))</script>`);
    const sr = new ScreenReader(page); await sr.attach();
    const list = (await sr.command('list')).map((h) => h.phrase);
    assert.ok(list.some((p) => /^slider, Guidance Level/.test(p)) && list.some((p) => /^slider, Pace/.test(p)), list.join(' / '));
    await page.focus('#g'); let was = await sr.focusedPt(); await sr.focusChange(null);
    was = await sr.focusedPt(); await page.keyboard.press('ArrowLeft');
    assert.deepEqual((await sr.focusChange(was)).map((h) => h.phrase), ['1 of 4']);
    await page.focus('#p'); await sr.focusChange(was);
    was = await sr.focusedPt(); await page.keyboard.press('ArrowRight');
    assert.deepEqual((await sr.focusChange(was)).map((h) => h.phrase), ['2'], 'no valuetext: the value');
  } finally { await b.close(); }
});

it('a checkbox an app ticks in script is read as checked, as a real screen reader reads it', async () => {
  const b = await chromium.launch();
  try {
    const page = await b.newPage();
    await page.setContent(`<!doctype html><title>t</title><main><h1>Setup</h1>
      <label><input type="checkbox" id="body"><span>Body &amp; sensations</span></label></main>
      <script>document.getElementById('body').checked = true</script>`);
    const sr = new ScreenReader(page); await sr.attach();
    const heard = [...await sr.command('next'), ...await sr.command('next'), ...await sr.command('next')].map((h) => h.phrase).join(' / ');
    assert.match(heard, /Body & sensations, checked/, heard);
    assert.doesNotMatch(heard, /not checked/);
    assert.match((await sr.command('list')).map((h) => h.phrase).join(' / '), /Body & sensations, checked/);
  } finally { await b.close(); }
});
