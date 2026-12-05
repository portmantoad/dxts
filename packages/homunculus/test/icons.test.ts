import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { extractPage } from '@dxts/perceive/perceive/extract.ts';
import { PageView } from '@dxts/perceive/view.ts';
import { Chances, mulberry32 } from '@dxts/core/chance.ts';
import { loadAbility } from '@dxts/core/personas.ts';
import { NEUTRAL_ARCHETYPE, RunStore, type PersonaRunRecord } from '../src/runners/runs.ts';
import { drivePersona } from '../src/runners/direct.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { REPO } from '@dxts/core/personas.ts';
import { marksIn, turn } from '../../../test/data/agents.ts';

const svg = (d: string) => `<svg width="16" height="16" viewBox="0 0 16 16"><path d="${d}"/></svg>`;
const ROWS = ['Grain', 'Condition', 'Darkness', 'Contrast', 'Brightness', 'Halation'];
const PAGE = `<!doctype html><title>Icons</title><style>body{font:16px Arial;margin:24px} .row{display:flex;gap:12px;margin:10px 0}
  button{font:16px Arial;padding:6px 10px}</style>
  ${ROWS.map((r, i) => `<div class="row"><span>${r}</span><button aria-label="Animate ${r}">⏱</button><button aria-label="Reset ${r}">${svg('M2 2 L14 14')}</button>${i === 0 ? `<button aria-label="Other">${svg('M8 1 L15 15 L1 15 Z')}</button>` : ''}</div>`).join('')}
  <button id="open" type="button" onclick="document.getElementById('d').hidden=false">Settings</button>
  <div id="d" role="dialog" aria-label="Settings" hidden><p>Nothing here.</p><button type="button" onclick="this.parentElement.hidden=true">Close</button></div>`;

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

it('identical icons share a look, and whether one is understood is drawn once for all of them', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.setContent(PAGE);
  const extract = await extractPage(page);
  const icons = extract.elements.filter((e) => e.icon).map((e) => e.icon!);
  assert.equal(icons.length, 7, 'six identical drawings and one other; the ⏱ glyph is text the persona reads');
  assert.equal(new Set(icons).size, 2, icons.join(', '));
  const ability = await loadAbility('typical');
  const chances = new Chances(7);
  const view = new PageView(ability, NEUTRAL_ARCHETYPE, [], { distanceCm: ability.senses.viewingDistanceCm, zoom: 1 }, chances, mulberry32(7), extract);
  const at = extract.elements.filter((e) => e.icon).map((e) => ({ x: e.box.x + e.box.width / 2, y: e.box.y + e.box.height / 2 }));
  view.glance({ newPage: true, count: 4, flustered: false, lookAt: at });
  const drawn = chances.log.filter((c) => c.check === 'understanding').map((c) => c.subject);
  assert.deepEqual([...new Set(drawn)].length, drawn.length, 'no icon look drawn twice');
  assert.ok(drawn.length <= 2, drawn.join(', '));
  await page.close();
});

it('a term not understood is charged once per page, even after a dialog opens and closes', async () => {
  const records = await mkdtemp(join(tmpdir(), 'homunculus-icons-'));
  const store = new RunStore(REPO, records);
  try {
    const url = `data:text/html,${encodeURIComponent(PAGE)}`;
    const r0 = await store.startPersonaRun({ task: { id: 'icons', prompt: 'Change how grainy it looks.', startUrl: url, success: { kind: 'url', matches: 'never' }, maxActions: 8 },
      ability: 'typical', seed: 'icons' });
    let n = 0;
    await drivePersona(store, r0.id, (async ({ user }) => {
      const step = n++, m = marksIn(user);
      const settings = m.find((x) => /Settings/.test(x.label)), close = m.find((x) => /Close/.test(x.label));
      const action = step === 0 ? { type: 'look', text: 'left' } : step === 1 && settings ? { type: 'click', target: settings.mark }
        : step === 2 && close ? { type: 'click', target: close.mark } : step === 3 ? { type: 'look', text: 'left' } : { type: 'give_up', text: 'x' };
      return { value: turn(action as never) as never, model: 'x' };
    }) as Complete);
    const r = store.get(r0.id) as PersonaRunRecord;
    const charged = r.summary!.damage.filter((d) => d.event === 'comprehension_failed').map((d) => d.detail);
    assert.ok(charged.length <= 2, `at most once per look: ${charged.join('; ')}`);
  } finally { await store.close(); await rm(records, { recursive: true, force: true }); }
});

it('a slider, checkbox or field with no words of its own is no icon: its label explains it', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.setContent(`<label>Grain <input type="range"></label><label><input type="checkbox"> Animate</label>
    <div role="slider" tabindex="0" aria-valuenow="3" style="width:80px;height:12px;background:#888"></div>
    <button aria-label="Reset">${svg('M2 2 L14 14')}</button>`);
  const extract = await extractPage(page);
  const controls = extract.elements.filter((e) => e.kind === 'control' && e.words.length === 0);
  assert.deepEqual(controls.map((e) => [e.role, !!e.icon]), [['slider', false], ['checkbox', false], ['slider', false], ['button', true]]);
  await page.close();
});

const NAMED = `<!doctype html><title>Conventions</title><style>body{font:16px Arial;margin:24px} button{padding:6px 10px}</style>
  <div style="display:flex;gap:12px"><span>Grain</span>
  <button aria-label="Turn off Grain (H)">${svg('M1 8 Q8 1 15 8 Q8 15 1 8 Z')}</button>
  <button aria-label="Remove Grain">${svg('M3 3 L13 3 L12 15 L4 15 Z')}</button>
  <button aria-label="Grain: more actions">${svg('M2 8 L3 8 M8 8 L9 8 M13 8 L14 8')}</button>
  <button aria-label="Animate Grain">${svg('M8 1 L15 15 L1 15 Z')}</button></div>`;

it('conventional icons need no check for those who know the kind of software, and are shown by their look', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.setContent(NAMED);
  const extract = await extractPage(page);
  await page.close();
  assert.deepEqual(extract.elements.filter((e) => e.icon).map((e) => e.iconName), ['Turn off Grain (H)', 'Remove Grain', 'Grain: more actions', 'Animate Grain']);
  const ability = await loadAbility('typical');
  const at = extract.elements.filter((e) => e.icon).map((e) => ({ x: e.box.x + e.box.width / 2, y: e.box.y + e.box.height / 2 }));
  const run = (software?: string[]) => {
    const archetype = { ...NEUTRAL_ARCHETYPE, knowledge: { ...NEUTRAL_ARCHETYPE.knowledge, ...(software ? { software } : {}) } };
    const chances = new Chances(7);
    const view = new PageView(ability, archetype, [], { distanceCm: ability.senses.viewingDistanceCm, zoom: 1 }, chances, mulberry32(7), extract);
    view.glance({ newPage: true, count: 4, flustered: false, lookAt: at });
    return { checked: chances.log.filter((c) => c.check === 'understanding').map((c) => c.subject), text: view.observation('fine').text };
  };
  const editor = run(['image editor']), novice = run();
  const [eye, , , other] = extract.elements.filter((e) => e.icon).map((e) => `icon:${e.icon}`);
  assert.deepEqual(editor.checked, [other], 'only the unconventional icon is a check');
  assert.deepEqual(novice.checked, [eye, other], "the eye is a check for someone who hasn't used an image editor; the bin and ⋯ are not");
  assert.match(editor.text, /eye icon button/);
  assert.match(editor.text, /bin icon button/);
  assert.match(editor.text, /⋯ icon button/);
  assert.match(editor.text, /\] icon button/, 'an icon no convention covers is shown without a look');
  assert.match(novice.text, /bin icon button/);
});

it('a menubar and a picture thumbnail are no icons; a button with hidden text still is', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.setContent(`<!doctype html><title>Not icons</title><style>.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}</style>
    <div role="menubar" aria-label="Menus" tabindex="0" style="display:flex;gap:8px"><button role="menuitem">File</button><button role="menuitem">Edit</button></div>
    <button aria-label="Picture: parrot.png" style="width:180px;height:120px"><img alt="" style="width:170px;height:110px" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></button>
    <button id="x"><span class="sr">Close</span>${svg('M2 2 L14 14 M14 2 L2 14')}</button>`);
  const extract = await extractPage(page);
  await page.close();
  assert.deepEqual(extract.elements.filter((e) => e.icon).map((e) => [e.selector, e.iconName]), [['#x', 'Close']]);
});

it('a button whose label ends in a caret is a drop-down to the persona', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.setContent(`<!doctype html><title>Film</title><style>body{font:20px Arial;margin:24px} button,select{font:20px Arial;margin:12px}</style>
    <p>Film stock</p><button id="stock">Kodak Portra 400 ▾</button><button id="plain">Reset</button>
    <select id="halation"><option>As made</option><option>Removed</option></select>`);
  const extract = await extractPage(page);
  await page.close();
  const ability = await loadAbility('baseline');
  const view = new PageView(ability, NEUTRAL_ARCHETYPE, [], { distanceCm: ability.senses.viewingDistanceCm, zoom: 1 }, new Chances(7), mulberry32(7), extract);
  view.glance({ newPage: true, count: 4, flustered: false });
  const text = view.observation('fine').text;
  assert.match(text, /drop-down "Kodak Portra 400 ▾"/);
  assert.match(text, /button "Reset"/);
  assert.match(text, /drop-down "As made"/);
});

it('knows an icon by its library drawing before its name, and the theme, bell, house and person conventions', async () => {
  const { conventionOf } = await import('@dxts/perceive/perceive/icons.ts');
  assert.equal(conventionOf({ iconDrawing: 'settings-2' })?.look, 'gear');
  assert.equal(conventionOf({ iconDrawing: 'trash-2', iconName: 'Remove Grain' })?.look, 'bin');
  assert.equal(conventionOf({ iconDrawing: 'circle-user-round' })?.look, 'person silhouette');
  assert.equal(conventionOf({ iconDrawing: 'sparkles', iconName: 'Settings' })?.look, 'gear', 'an unknown drawing falls back to the name');
  assert.equal(conventionOf({ iconName: 'Toggle theme' })?.look, 'moon or sun');
  assert.equal(conventionOf({ iconName: 'Notifications' })?.look, 'bell');
  assert.equal(conventionOf({ iconName: 'Your account menu' })?.look, 'person silhouette');
  assert.equal(conventionOf({ iconName: 'Open recent' }), undefined);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.setContent(`<!doctype html><body style="font:16px Arial">
    <button id="a" aria-label="x"><svg class="lucide lucide-settings" width="20" height="20"><path d="M1 1 L19 19"/></svg></button>
    <button id="b"><i data-lucide="moon"></i><svg width="20" height="20"><path d="M2 2 L18 2"/></svg></button>
    <button id="c"><svg width="20" height="20"><use href="#icon-bell"/></svg></button>
    <button id="e" class="icon-link"><svg width="20" height="20"><path d="M4 4 L16 4"/></svg></button>
    <button id="d" class="fa-solid fa-lg"><svg width="20" height="20"><path d="M3 3 L17 3"/></svg></button></body>`);
  const els = (await extractPage(page)).elements.filter((e) => e.icon);
  const by = (id: string) => els.find((e) => e.selector === `#${id}`);
  assert.deepEqual(['a', 'b', 'c', 'd', 'e'].map((id) => by(id)?.iconDrawing), ['settings', 'moon', 'bell', undefined, undefined], 'a style class is no drawing');
  await page.close();
});
