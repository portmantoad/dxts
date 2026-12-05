// Viewports: 1280 × 800 at 100 %, the same at 200 % zoom (640 × 400 CSS px), and a 390 × 844 phone.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { checkSuccess } from '@dxts/homunc/director/success.ts';
import { sharedContentWords } from '@dxts/core/text-lint.ts';
import { fixtureIds, loadFixtures, loadFixtureSuite, taskFor, VARIANTS, type Fixture, type KeyProps,
  type Variant } from '@dxts/core/fixtures.ts';
import { contrastRatio, parseColor } from '@dxts/core/contrast.ts';
import { scentScores } from '@dxts/perceive/scent/embed.ts';
import { serve, type Served } from '@dxts/perceive/browser/serve.ts';
import { REPO } from '@dxts/core/personas.ts';

const VIEWPORTS = [
  { name: '1280×800 at 100%', width: 1280, height: 800, deviceScaleFactor: 1 },
  { name: '1280×800 at 200%', width: 640, height: 400, deviceScaleFactor: 2 },
  { name: '390×844 phone', width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
];

interface Measured {
  label: string;
  fontSizePx: number;
  color: string;
  background: string;
  landmark: string;
  top: number;
  rest: string;
  otherHrefs: string[];
  href: string;
}

async function measure(page: Page, selector: string, competitor?: string): Promise<Measured> {
  return page.evaluate(([sel, comp]) => {
    const el = document.querySelector<HTMLAnchorElement>(sel);
    if (!el) throw new Error(`no ${sel}`);
    const style = getComputedStyle(el);
    let bg = 'rgba(0, 0, 0, 0)';
    for (let n: Element | null = el; n; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor;
      if (!/rgba\(.*,\s*0\)$/.test(c)) { bg = c; break; }
    }
    const clone = document.body.cloneNode(true) as HTMLElement;
    clone.querySelector(sel)?.remove();
    if (comp) clone.querySelector(comp)?.remove();
    const links = [...clone.querySelectorAll('a')].map((a) => `${a.textContent?.trim()} -> ${a.getAttribute('href')}`);
    return {
      label: el.innerText.trim(),
      fontSizePx: parseFloat(style.fontSize),
      color: style.color,
      background: bg === 'rgba(0, 0, 0, 0)' ? 'rgb(255, 255, 255)' : bg,
      landmark: el.closest('header, main, footer')?.tagName.toLowerCase() ?? 'none',
      top: el.getBoundingClientRect().top + window.scrollY,
      rest: (clone.textContent ?? '').replace(/\s+/g, ' ').trim() + '\n' + links.join('\n'),
      otherHrefs: [...document.querySelectorAll('a')].filter((a) => a !== el).map((a) => a.href),
      href: el.href,
    };
  }, [selector, competitor ?? ''] as const);
}

// Reloads the page afterwards.
async function clearsOnError(page: Page, fixture: Fixture): Promise<boolean> {
  for (const step of fixture.solution) {
    if ('select' in step) await page.selectOption(step.select, step.value);
    else if ('fill' in step) await page.fill(step.fill, step.fill === '#postcode' ? 'ab12cd' : step.value);
  }
  await page.click(fixture.task.keyElements![0]!);
  assert.ok(await page.isVisible('[role=alert]'), 'the rejected postcode shows a message');
  assert.ok(page.url().includes(fixture.id), 'the page stays put');
  const lost = (await page.inputValue('#photo')) === '' && (await page.inputValue('#address')) === '';
  await page.reload();
  return lost;
}

async function focusVisible(page: Page, key: string): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    if (await page.locator(key).evaluate((e) => e === document.activeElement)) break;
  }
  const visible = await page.locator(key).evaluate((e) => { const s = getComputedStyle(e); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0; });
  await page.reload();
  return visible;
}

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

after(async () => {
  await browser?.close();
  await server?.close();
});

it('every fixture folder is a goal of the fixtures archetype, and every goal loads', async () => {
  assert.deepEqual(await fixtureIds(), fixtures.map((f) => f.id).sort());
});

for (const viewport of VIEWPORTS) {
  describe(`fixtures at ${viewport.name}`, () => {
    for (const id of ['perception', 'position', 'comprehension', 'input-lost', 'unnamed-icon', 'tab-order', 'focus-style', 'competing-link', 'weak-scent', 'competing-heading']) {
      it(`${id}: planted property present, twins otherwise identical, success reachable`, async () => {
        const fixture = fixtures.find((f) => f.id === id)!;
        const key = fixture.task.keyElements![0]!;
        const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: viewport.deviceScaleFactor,
          ...('isMobile' in viewport ? { isMobile: true, hasTouch: true } : {}) });
        try {
          const measured = {} as Record<Variant, Measured>;
          for (const variant of VARIANTS) {
            const page = await context.newPage();
            const failed: string[] = [];
            page.on('response', (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });
            const task = taskFor(fixture, variant, server.url);
            await page.goto(task.startUrl);
            assert.deepEqual(failed, [], `${variant}: failed requests`);
            const m = await measure(page, key, fixture.competitor);
            measured[variant] = m;
            const comp = fixture.competitor ? await page.locator(fixture.competitor).evaluate((e) => ({ label: (e as HTMLElement).innerText.trim(), top: e.getBoundingClientRect().top + window.scrollY })) : undefined;
            const [keyScent, compScent] = await scentScores(fixture.task.scentGoal ?? fixture.task.prompt, [m.label, comp?.label ?? '']);

            const props: Required<Omit<KeyProps, 'contrastAtLeast'>> = {
              clearsOnError: 'clearsOnError' in fixture.planted[variant] ? await clearsOnError(page, fixture) : false,
              accessibleName: await page.locator(key).evaluate((e) => e.getAttribute('aria-label') ?? (e.textContent ?? '').trim()),
              inTabOrder: await page.locator(key).evaluate((e) => (e as HTMLElement).tabIndex >= 0),
              focusVisible: 'focusVisible' in fixture.planted[variant] ? await focusVisible(page, key) : false,
              label: m.label,
              fontSizePx: m.fontSizePx,
              color: m.color,
              contrast: contrastRatio(parseColor(m.color).rgb, parseColor(m.background).rgb),
              landmark: m.landmark,
              belowFold: m.top >= viewport.height,
              suiteJargon: jargon.includes(m.label),
              scent: keyScent!,
              scentAtLeast: keyScent!, scentBelow: keyScent!,
              competitor: comp?.label ?? '',
              competitorScentAtLeast: compScent!, competitorScentBelow: compScent!,
            };
            if (comp) assert.ok(comp.top < m.top, `${variant}: the competitor sits above the key`);
            const want = fixture.planted[variant];
            for (const [k, v] of Object.entries(want) as [keyof KeyProps, unknown][]) {
              if (k === 'contrast') assert.ok(Math.abs(props.contrast - (v as number)) < 0.1,
                `${variant}: contrast ${props.contrast.toFixed(2)}, want ${v}`);
              else if (k === 'contrastAtLeast') assert.ok(props.contrast >= (v as number),
                `${variant}: contrast ${props.contrast.toFixed(2)}, want at least ${v}`);
              else if (k.endsWith('AtLeast')) assert.ok((props[k] as number) >= (v as number), `${variant}: ${k} ${props[k]}, want at least ${v}`);
              else if (k.endsWith('Below')) assert.ok((props[k] as number) < (v as number), `${variant}: ${k} ${props[k]}, want below ${v}`);
              else assert.equal(props[k], v, `${variant}: ${k}`);
            }
            (measured[variant] as Measured & { props?: typeof props }).props = props;

            // The prompt tests discovery, not reading: no content word shared with the key label.
            assert.deepEqual(sharedContentWords(fixture.task.prompt, m.label), [], `${variant}: prompt shares words with "${m.label}"`);

            assert.ok(!m.otherHrefs.includes(m.href), `${variant}: another link also goes to ${m.href}`);

            assert.equal(await checkSuccess(page, task.success!), false, `${variant}: success before acting`);
            for (const step of fixture.solution) {
              if ('fill' in step) await page.fill(step.fill, step.value);
              else if ('select' in step) await page.selectOption(step.select, step.value);
              else { await page.click(step.click); await page.waitForLoadState('load'); }
            }
            await page.waitForLoadState('load');
            assert.equal(await checkSuccess(page, task.success!), true, `${variant}: success after the solution (at ${page.url()})`);
            await page.close();
          }

          assert.equal(measured.broken.rest, measured.fixed.rest, 'twins differ outside the key element');
          type WithProps = Measured & { props: Record<string, unknown> };
          for (const k of fixture.planted.same) {
            const b = (measured.broken as WithProps).props[k];
            const f = (measured.fixed as WithProps).props[k];
            if (k === 'contrast') assert.ok(Math.abs((b as number) - (f as number)) < 0.01, `contrast differs: ${b} vs ${f}`);
            else assert.deepEqual(b, f, `${k} should be the same in both twins`);
          }
        } finally {
          await context.close();
        }
      });
    }
  });
}

it('the header\'s Albums link leads back to the comprehension twin the visitor came from', async () => {
  for (const variant of VARIANTS) {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(`${server.url}/fixtures/comprehension/${variant}.html`);
      await page.click('nav[aria-label="Main"] >> text=Help');
      await page.waitForLoadState('load');
      await page.click('a.nav-albums');
      await page.waitForLoadState('load');
      assert.match(page.url(), new RegExp(`/fixtures/comprehension/${variant}\\.html$`));
    } finally { await context.close(); }
  }
});

it('Larkspur holds together for a session: an account menu, a contact page, and orders that appear on Orders', async () => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(`${server.url}/fixtures/perception/broken.html`);
    await page.click('nav[aria-label="Main"] >> text=Help');
    await page.waitForLoadState('load');
    assert.equal(await page.isVisible('.account-menu'), false);
    await page.click('button.avatar');
    assert.equal(await page.getAttribute('button.avatar', 'aria-expanded'), 'true');
    await page.click('.account-menu >> text=Your account');
    await page.waitForLoadState('load');
    assert.match(page.url(), /\/fixtures\/perception\/broken\.html$/);
    await page.click('footer >> text=Contact');
    await page.waitForLoadState('load');
    assert.match(page.url(), /\/shared\/contact\.html$/);
    await page.goto(`${server.url}/fixtures/input-lost/fixed.html`);
    await page.selectOption('#photo', 'garden'); await page.selectOption('#size', 'large'); await page.selectOption('#paper', 'matte');
    await page.fill('#address', '4 Mill Lane, Hollins'); await page.fill('#postcode', 'AB1 2CD');
    await page.click('#place-order'); await page.waitForLoadState('load');
    await page.goto(`${server.url}/fixtures/shared/orders.html`);
    assert.match(await page.innerText('#session-orders'), /large matte print of garden\tToday\tBeing printed/);
    for (const v of ['broken', 'fixed']) {
      await page.goto(`${server.url}/fixtures/input-lost/${v}.html`);
      await page.selectOption('#photo', 'garden'); await page.fill('#postcode', 'AB1 2CD');
      await page.click('#place-order');
      assert.match(page.url(), new RegExp(`/input-lost/${v}\\.html$`), `${v}: the empty order stays on the form`);
      assert.equal(await page.innerText('#missing-error'), 'Still needed: a size, a paper and the address.');
      assert.equal(await page.inputValue('#photo'), 'garden', `${v}: nothing cleared`);
    }
  } finally { await context.close(); }
});
