import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { serve, type Served } from '@dxts/perceive/browser/serve.ts';
import { designUrl, loadDesignFixtures, loadFixtures, taskFor, VARIANTS, type DesignFixture, type Variant } from '@dxts/core/fixtures.ts';
import { REPO } from '@dxts/core/personas.ts';
import { extractDesignFacts, type DesignFacts } from '../src/review/facts.ts';
import { lintDesign } from '../src/review/lint.ts';

let server: Served;
let browser: Browser;
let design: DesignFixture[];

before(async () => {
  server = await serve(REPO);
  browser = await chromium.launch();
  design = await loadDesignFixtures();
});
after(async () => { await browser?.close(); await server?.close(); });

async function factsAt(url: string, viewport = { width: 1280, height: 800 }): Promise<DesignFacts> {
  const context = await browser.newContext({ viewport });
  try {
    const page = await context.newPage();
    await page.goto(url);
    return await extractDesignFacts(page);
  } finally { await context.close(); }
}

describe('design facts', () => {
  it('match a hand count from app.css on the account page', async () => {
    const f = await factsAt(`${server.url}/fixtures/perception/broken.html`);
    assert.deepEqual(f.fontSizes.map((s) => s.value), [30, 20, 19, 16, 15, 13, 11]);
    assert.deepEqual(f.fontWeights.map((s) => s.value).sort(), [400, 700]);
    assert.deepEqual(f.spacing.map((s) => s.value), [8, 10, 12, 16, 18, 20, 24, 28, 32, 48]);
    assert.equal(Object.keys(f.cssVariables).length, 16);
    assert.equal(f.cssVariables['--link'], '#1a5fb4');
    assert.deepEqual(f.buttons.map((b) => [b.text, b.filled]), [['ML', true], ['Upgrade plan', true]], 'the initials open the account menu');
    assert.equal(f.contrastPairs[0]!.samples[0], 'Change email', 'the lowest contrast pair is the planted link');
  });

  it('tell a filled primary button from its outlined neighbour', async () => {
    const f = await factsAt(`${server.url}/fixtures/position/cancel.html`);
    assert.deepEqual(f.buttons.map((b) => [b.text, b.filled]), [['ML', true], ['Yes, cancel', true], ['Keep my plan', false]]);
    const pair = f.buttons.filter((b) => b.text !== 'ML');
    assert.equal(new Set(pair.map((b) => b.group)).size, 1);
    assert.notEqual(pair[0]!.signature, pair[1]!.signature);
  });

  it('leave out choices, menu items, toolbars, disclosures and disabled text, and see an edge drawn as an inset shadow', async () => {
    const html = '<section><button role="radio" aria-checked="true">A</button><button role="radio">B</button></section>'
      + '<nav role="menubar"><button role="menuitem">File</button><button role="menuitem">Edit</button></nav>'
      + '<section><button>Save</button><button style="box-shadow: inset 0 0 0 1px #888">Cancel</button></section>'
      + '<div role="toolbar" aria-label="Tools"><button>Earlier</button><button>Later</button></div>'
      + '<section><button aria-expanded="false">Tone</button><button aria-haspopup="menu">Presets</button></section>'
      + '<section style="background:#1a1a1a"><button disabled style="color:#333;background:#1a1a1a">Up</button></section>';
    const f = await factsAt(`data:text/html,${encodeURIComponent(html)}`);
    assert.deepEqual(f.buttons.map((b) => [b.text, b.opens]), [['Save', false], ['Cancel', false], ['Tone', true], ['Presets', true], ['Up', false]]);
    assert.ok(lintDesign(f).find((r) => r.rule === 'primary-action')!.ok, 'buttons that open something are not a group of actions');
    assert.notEqual(f.buttons[0]!.signature, f.buttons[1]!.signature);
    assert.ok(!f.contrastPairs.some((c) => c.samples.includes('Up')), 'a disabled control has no contrast requirement');
  });
});

describe('design fixtures', () => {
  const facts = new Map<string, DesignFacts>();
  before(async () => {
    for (const d of design) for (const v of VARIANTS) facts.set(`${d.id}/${v}`, await factsAt(designUrl(d.id, v, server.url)));
  });
  const at = (id: string, v: Variant) => facts.get(`${id}/${v}`)!;

  it('every twin pair shows the same words', () => {
    for (const d of design) {
      assert.deepEqual(at(d.id, 'broken').text.map((t) => t.text), at(d.id, 'fixed').text.map((t) => t.text), d.id);
    }
  });

  it('flat hierarchy: title and card headings share one size, against a title one and a half times larger', () => {
    const sizes = (v: Variant) => at('flat-hierarchy', v).text.filter((t) => t.role === 'heading').map((t) => t.font.sizePx);
    assert.equal(new Set(sizes('broken')).size, 1, `broken heading sizes ${sizes('broken')}`);
    const [title, ...cards] = sizes('fixed');
    assert.ok(cards.every((c) => title! >= 1.5 * c), `fixed heading sizes ${sizes('fixed')}`);
  });

  it('type scale: eleven distinct font sizes against four', () => {
    assert.equal(at('type-scale', 'broken').fontSizes.length, 11);
    assert.equal(at('type-scale', 'fixed').fontSizes.length, 4);
  });

  it('primary action: styled like the secondary one, against filled', () => {
    const [primary, secondary] = at('primary-action', 'broken').buttons;
    assert.equal(primary!.text, 'Create invite link');
    assert.equal(primary!.signature, secondary!.signature);
    assert.equal(primary!.filled, false);
    const [p2, s2] = at('primary-action', 'fixed').buttons;
    assert.equal(p2!.filled, true);
    assert.notEqual(p2!.signature, s2!.signature);
  });

  it('lint flags each broken twin with its rule and passes each fixed twin on every rule', () => {
    for (const d of design) {
      const broken = lintDesign(at(d.id, 'broken')), fixed = lintDesign(at(d.id, 'fixed'));
      const rule = broken.find((r) => r.rule === d.lint)!;
      assert.equal(rule.ok, false, `${d.id}: ${d.lint} should fail on the broken twin`);
      for (const r of fixed) assert.ok(r.ok, `${d.id} fixed: ${r.rule} — ${r.message}: ${r.evidence.join('; ')}`);
      for (const r of broken.filter((x) => x.rule !== d.lint)) assert.ok(r.ok, `${d.id} broken: only ${d.lint} should fail, but ${r.rule}: ${r.message}`);
    }
  });
});

describe('lint suggestions: computed targets', () => {
  it('contrast: the smallest same-hue change that passes, and the nearest passing palette colour', async () => {
    const f = await factsAt(`${server.url}/fixtures/perception/broken.html`);
    const s = lintDesign(f).find((r) => r.rule === 'contrast')!.suggestions[0]!;
    const m = s.match(/#a4a4a4 → (#[0-9a-f]{6}) \((\d\.\d\d):1, same hue\)/);
    assert.ok(m, s);
    const target = Number(m[2]);
    assert.ok(target >= 4.5 && target < 4.6, `just enough contrast: ${target}`);
    assert.match(s, /--muted #5f6368/);
  });

  it('entry point, primary action and type scale', async () => {
    const flat = lintDesign(await factsAt(designUrl('flat-hierarchy', 'broken', server.url))).find((r) => r.rule === 'single-entry-point')!;
    assert.match(flat.suggestions[0]!, /"Welcome back" from 19 px to at least 24 px/);
    const primary = lintDesign(await factsAt(designUrl('primary-action', 'broken', server.url))).find((r) => r.rule === 'primary-action')!;
    assert.match(primary.suggestions[0]!, /fill "Create invite link" \(it submits the form\)/);
    const scaleFacts = await factsAt(designUrl('type-scale', 'broken', server.url));
    const sizes = lintDesign(scaleFacts).find((r) => r.rule === 'font-sizes')!;
    const fold = new Map(sizes.suggestions.map((x) => x.match(/^(\d+) px → (\d+) px/)!.slice(1).map(Number) as [number, number]));
    const after = new Set(scaleFacts.fontSizes.map((s) => fold.get(s.value) ?? s.value));
    assert.ok(after.size <= 8, `folding leaves ${after.size} sizes`);
    assert.ok(after.has(28), 'the largest size is kept');
  });

  it('palette: a fully transparent colour is never off the palette', async () => {
    const f = await factsAt(`${server.url}/fixtures/perception/fixed.html`);
    const clear = { value: 'rgba(0, 0, 0, 0)', count: 8, samples: [] };
    const withClear = { ...f, fillColours: [...f.fillColours, clear], borderColours: [...f.borderColours, clear] };
    const palette = lintDesign(withClear, { palette: [...new Set([...f.textColours, ...f.fillColours, ...f.borderColours].map((c) => c.value))] }).find((r) => r.rule === 'palette')!;
    assert.ok(palette.ok, palette.evidence.join('; '));
  });
});

describe('design lint on the persona fixtures', () => {
  it('passes every fixed twin, and catches the planted contrast failure', async () => {
    for (const fixture of await loadFixtures()) {
      for (const v of VARIANTS) {
        const results = lintDesign(await factsAt(taskFor(fixture, v, server.url).startUrl));
        const failing = results.filter((r) => !r.ok);
        if (fixture.id === 'perception' && v === 'broken') {
          assert.deepEqual(failing.map((r) => r.rule), ['contrast']);
          assert.match(failing[0]!.evidence[0]!, /2\.[45]\d:1 at 11 px.*Change email/);
        } else {
          assert.deepEqual(failing.map((r) => `${r.rule}: ${r.message} ${r.evidence.join('; ')}`), [], `${fixture.id}/${v}`);
        }
      }
    }
  });
});
