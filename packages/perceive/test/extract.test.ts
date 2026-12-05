import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { serve, type Served } from '@dxts/perceive/browser/serve.ts';
import { extractPage, type PerceivedElement } from '@dxts/perceive/perceive/extract.ts';
import { loadFixtures, loadFixtureSuite, taskFor, VARIANTS, type Fixture } from '@dxts/core/fixtures.ts';
import { REPO } from '@dxts/core/personas.ts';
import { contrastRatio, parseColor } from '@dxts/core/contrast.ts';

const VIEWPORTS = [
  { name: '1280×800 at 100%', width: 1280, height: 800 },
  { name: '1280×800 at 200%', width: 640, height: 400 },
];

let server: Served;
let browser: Browser;
let fixtures: Fixture[];
let jargon: string[];

before(async () => {
  server = await serve(REPO);
  browser = await chromium.launch();
  fixtures = await loadFixtures();
  jargon = (await loadFixtureSuite()).jargon;
});
after(async () => { await browser?.close(); await server?.close(); });

async function withPage<T>(viewport: { width: number; height: number }, fn: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport });
  try { return await fn(await context.newPage()); } finally { await context.close(); }
}

const byId = (elements: PerceivedElement[], selector: string) => elements.find((e) => e.selector === selector);

for (const viewport of VIEWPORTS) {
  describe(`fixtures at ${viewport.name}`, () => {
    it('each key element comes out with the planted size, contrast, region and position', async () => {
      for (const fixture of fixtures) {
        const key = fixture.task.keyElements![0]!;
        const seen = {} as Record<string, PerceivedElement>;
        for (const variant of VARIANTS) {
          const el = await withPage(viewport, async (page) => {
            await page.goto(taskFor(fixture, variant, server.url).startUrl);
            const { elements } = await extractPage(page);
            return byId(elements, key);
          });
          const where = `${fixture.id}/${variant}`;
          assert.ok(el, `${where}: ${key} not extracted`);
          assert.equal(el.kind, 'control', where);
          assert.equal(el.role, ['input-lost', 'tab-order'].includes(fixture.id) ? 'button' : 'link', where);
          assert.equal(el.native, !(fixture.id === 'tab-order' && variant === 'broken'), `${where}: a span with the button role is a custom control`);
          seen[variant] = el;

          const props = {
            label: el.text,
            fontSizePx: el.font.sizePx,
            contrast: contrastRatio(parseColor(el.color).rgb, parseColor(el.background).rgb),
            landmark: el.landmarks[0],
            belowFold: el.box.y >= viewport.height,
            suiteJargon: jargon.includes(el.text),
          };
          const want = fixture.planted[variant];
          if (want.label !== undefined) assert.equal(props.label, want.label, `${where}: label`);
          if (want.fontSizePx !== undefined) assert.equal(props.fontSizePx, want.fontSizePx, `${where}: size`);
          if (want.contrast !== undefined) assert.ok(Math.abs(props.contrast - want.contrast) < 0.1, `${where}: contrast ${props.contrast}`);
          if (want.contrastAtLeast !== undefined) assert.ok(props.contrast >= want.contrastAtLeast, `${where}: contrast ${props.contrast}`);
          if (want.landmark !== undefined) assert.equal(props.landmark, want.landmark, `${where}: region`);
          if (want.belowFold !== undefined) assert.equal(props.belowFold, want.belowFold, `${where}: below the fold`);
          if (want.suiteJargon !== undefined) assert.equal(props.suiteJargon, want.suiteJargon, `${where}: jargon`);

          assert.equal(el.words.length, el.text ? el.text.split(' ').length : 0, `${where}: one box per word`);
          let right = -Infinity;
          for (const w of el.words) {
            assert.ok(w.box.x >= el.box.x - 1 && w.box.x + w.box.width <= el.box.x + el.box.width + 1, `${where}: "${w.text}" inside`);
            assert.ok(w.box.x >= right, `${where}: "${w.text}" in reading order`);
            right = w.box.x + w.box.width;
          }
        }
        for (const k of fixture.planted.same) {
          if (k === 'label') assert.equal(seen.broken!.text, seen.fixed!.text, `${fixture.id}: label same in both twins`);
          if (k === 'fontSizePx') assert.equal(seen.broken!.font.sizePx, seen.fixed!.font.sizePx, `${fixture.id}: size same`);
          if (k === 'color') assert.equal(seen.broken!.color, seen.fixed!.color, `${fixture.id}: colour same`);
          if (k === 'landmark') assert.equal(seen.broken!.landmarks[0], seen.fixed!.landmarks[0], `${fixture.id}: region same`);
        }
      }
    });
  });
}

describe('what a sighted persona can and cannot perceive', () => {
  const PROBE = `
    <style>
      body { font: 16px Arial; margin: 20px }
      .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0) }
      .card { cursor: pointer; padding: 8px; background: #eef }
    </style>
    <header><nav><a href="/a">Home</a></nav></header>
    <main>
      <p id="mixed">Hello <b>bold</b> world, <span>still</span> one block</p>
      <button id="icon" aria-label="Close dialog"><svg width="16" height="16"><rect width="16" height="16"/></svg></button>
      <img id="photo" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="A cat on a sofa" width="40" height="40">
      <span class="sr-only">Only for screen readers</span>
      <p style="display:none">Not displayed</p>
      <p style="opacity:0">Transparent</p>
      <p title="Hover title" id="titled">Plain words</p>
      <div class="card" id="card" onclick="void 0"><span>Open project</span> <small>edited today</small></div>
      <input id="search" placeholder="Search photos">
      <label for="search">Search</label>
      <button id="filled" style="background:#1a5fb4;color:#fff;border:0">Save</button>
      <div inert><button id="behind">Behind the dialog</button></div>
    </main>
    <footer><a href="/b">Terms</a></footer>`;
  let elements: PerceivedElement[];
  before(async () => {
    elements = await withPage({ width: 1000, height: 700 }, async (page) => {
      await page.setContent(PROBE);
      return (await extractPage(page)).elements;
    });
  });
  const text = () => elements.map((e) => e.text).join(' | ');

  it('groups inline text into one block', () => {
    const p = byId(elements, '#mixed')!;
    assert.equal(p.kind, 'text');
    assert.equal(p.text, 'Hello bold world, still one block');
    assert.equal(p.words.length, 6);
  });

  it('reads no hidden metadata: no aria-label, alt, title or visually hidden text', () => {
    for (const hidden of ['Close dialog', 'A cat on a sofa', 'Hover title', 'Only for screen readers', 'Not displayed', 'Transparent']) {
      assert.ok(!text().includes(hidden), `"${hidden}" leaked into: ${text()}`);
    }
    const icon = byId(elements, '#icon')!;
    assert.equal(icon.kind, 'control');
    assert.equal(icon.text, '', 'an icon-only button has no words');
    assert.equal(byId(elements, '#photo')?.kind, 'image');
  });

  it('finds custom clickables and marks them not native', () => {
    const card = byId(elements, '#card')!;
    assert.equal(card.kind, 'control');
    assert.equal(card.native, false);
    assert.equal(card.text, 'Open project edited today');
    assert.equal(elements.filter((e) => e.text.includes('Open project')).length, 1, 'its text is not extracted twice');
  });

  it('shows a field placeholder as its words, and an inline label as text in its block', () => {
    assert.equal(byId(elements, '#search')!.text, 'Search photos');
    assert.ok(elements.some((e) => e.kind === 'text' && e.text === 'Search'), text());
  });

  it('sees what is behind a modal (inert) as text, never as a control to operate', () => {
    const behind = elements.find((e) => e.text === 'Behind the dialog');
    assert.ok(behind, text());
    assert.notEqual(behind!.kind, 'control');
  });

  it('marks a solid button as filled, and a plain link as not', () => {
    assert.equal(byId(elements, '#filled')!.filled, true);
    assert.equal(elements.find((e) => e.text === 'Home')!.filled, false);
  });

  it('names regions outermost first, and every selector finds its element again', async () => {
    assert.deepEqual(elements.find((e) => e.text === 'Home')!.landmarks, ['header', 'nav']);
    assert.deepEqual(elements.find((e) => e.text === 'Terms')!.landmarks, ['footer']);
    assert.deepEqual(byId(elements, '#mixed')!.landmarks, ['main']);
    const found = await withPage({ width: 1000, height: 700 }, async (page) => {
      await page.setContent(PROBE);
      return page.evaluate((sels) => sels.map((s) => document.querySelectorAll(s).length), elements.map((e) => e.selector));
    });
    assert.ok(found.every((n) => n === 1), `selectors matching other than once: ${found}`);
  });
});

describe('behind a modal', () => {
  it('a control outside an open modal, under its backdrop, is no control; the dialog and a list it opens are', async () => {
    const elements = await withPage({ width: 1280, height: 800 }, async (page) => {
      await page.setContent(`<!doctype html><title>Modal</title><body style="font:16px Arial;margin:24px">
        <button id="behind">Add effect</button>
        <div style="position:fixed;inset:0;background:rgba(0,0,0,.5)"></div>
        <div role="dialog" aria-modal="true" aria-label="Export" style="position:fixed;left:400px;top:200px;width:300px;padding:20px;background:#fff">
          <button id="inside">Export</button></div>
        <div role="listbox" id="portalled" style="position:fixed;left:400px;top:320px;background:#fff"><div role="option" tabindex="-1">PNG</div></div>
        <button id="offscreen" style="position:absolute;top:2000px">Far down</button></body>`);
      return extractPage(page).then((x) => x.elements);
    });
    const controls = elements.filter((e) => e.kind === 'control').map((e) => e.selector);
    assert.deepEqual(controls.sort(), ['#inside', '#portalled'], controls.join(', '));
    assert.ok(elements.some((e) => e.text === 'Add effect' && e.kind === 'text'), 'still seen, as text');
  });

  it('a full-window overlay is a backdrop: what is under it is no control; a full-window app shell keeps its own', async () => {
    const controls = await withPage({ width: 1280, height: 800 }, async (p) => {
      await p.setContent(`<!doctype html><title>Overlay</title><body style="font:16px Arial;margin:24px">
        <button id="behind">Spacious</button>
        <div style="position:fixed;inset:0;background:rgba(0,0,0,.3)"></div>
        <div style="position:fixed;left:400px;top:200px;padding:20px;background:#fff"><button id="card">Explore on my own</button></div></body>`);
      return extractPage(p).then((x) => x.elements.filter((e) => e.kind === 'control').map((e) => e.selector).sort());
    });
    assert.ok(controls.includes('#card') && !controls.includes('#behind'), controls.join(', '));
    const shell = await withPage({ width: 1280, height: 800 }, async (p) => {
      await p.setContent(`<!doctype html><title>Shell</title><body style="margin:0"><div style="position:fixed;inset:0;background:#fff">
        <button id="a">One</button><button id="b">Two</button></div></body>`);
      return extractPage(p).then((x) => x.elements.filter((e) => e.kind === 'control').map((e) => e.selector).sort());
    });
    assert.deepEqual(shell, ['#a', '#b']);
  });

  it('a background in relative colour syntax is composited, not read as clear', async () => {
    const el = await withPage({ width: 1280, height: 800 }, async (p) => {
      await p.setContent(`<!doctype html><title>Colour</title><body style="font:16px Arial;margin:24px">
        <div style="background:hsl(from #8e3854 h s l)"><p id="t" style="color:oklch(0.98 0 0)">Spacious</p></div></body>`);
      return extractPage(p).then((x) => x.elements.find((e) => e.text === 'Spacious')!);
    });
    assert.equal(el.background, 'rgb(142, 56, 84)');
    assert.match(el.color, /^rgb\(/);
  });

  it('a control in a fixed layer is pinned: on the screen however far the page is scrolled', async () => {
    const pinned = await withPage({ width: 1280, height: 800 }, async (p) => {
      await p.setContent(`<!doctype html><title>Footer</title><body style="font:16px Arial;margin:24px;height:3000px">
        <button id="down" style="margin-top:1600px">Further down</button>
        <div style="position:fixed;bottom:0;left:0;right:0;padding:12px"><button id="begin">Begin</button></div></body>`);
      await p.evaluate(() => window.scrollTo(0, 1200));
      return extractPage(p).then((x) => Object.fromEntries(x.elements.filter((e) => e.kind === 'control').map((e) => [e.selector, !!e.pinned])));
    });
    assert.deepEqual(pinned, { '#down': false, '#begin': true });
  });

  it("Radix's way (no aria-modal, the page's pointer events off) is behind too; a non-modal dialog leaves the page", async () => {
    const page = (modal: boolean) => `<!doctype html><title>Modal</title><body style="font:16px Arial;margin:24px${modal ? ';pointer-events:none' : ''}">
      <button id="behind">Add effect</button>
      <div role="dialog" aria-label="Export" style="position:fixed;left:400px;top:200px;padding:20px;background:#fff;pointer-events:auto">
        <button id="inside">Export</button></div></body>`;
    for (const modal of [true, false]) {
      const controls = await withPage({ width: 1280, height: 800 }, async (p) => {
        await p.setContent(page(modal));
        return extractPage(p).then((x) => x.elements.filter((e) => e.kind === 'control').map((e) => e.selector).sort());
      });
      assert.deepEqual(controls, modal ? ['#inside'] : ['#behind', '#inside'], `modal ${modal}: ${controls}`);
    }
  });
});
