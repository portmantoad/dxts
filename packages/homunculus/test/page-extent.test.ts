// A sighted person sees that a page goes on past the window (a card cut off at the bottom edge, a scrollbar); a look
// can't show what is below it. In one batch personas scrolled in 13 of 187 runs, looking at "the
// bottom" for a button three screens down, because nothing they were shown said the page went on.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { extractPage } from '@dxts/perceive/perceive/extract.ts';
import { extentLine } from '@dxts/perceive/perceive/observe.ts';
import { personaBrief } from '@dxts/core/brief.ts';
import { drivePersona } from '../src/runners/direct.ts';
import { RunStore } from '../src/runners/runs.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { loadFixtureArchetypes } from '@dxts/core/fixtures.ts';
import { loadAbility, REPO } from '@dxts/core/personas.ts';
import { turn } from '../../../test/data/agents.ts';

const STYLE = '<style>body{margin:0;font:18px Arial}</style>';
const LONG = `<!doctype html><title>Job</title>${STYLE}<h1>Valley Community Center</h1><div style="height:2600px"></div><button>Confirm schedule</button>`;
const SHORT = `<!doctype html><title>Job</title>${STYLE}<h1>Valley Community Center</h1><button>Confirm schedule</button>`;
const LOCKED = `<!doctype html><title>Job</title><style>html,body{margin:0;overflow:hidden;height:100%}</style><h1>Locked</h1><div style="height:2600px"></div>`;
const PANEL = `<!doctype html><title>Song</title><style>html,body{margin:0;height:100%;overflow:hidden;font:18px Arial}
  main{height:100%;overflow-y:auto}</style><main><h1>Night to Night</h1><div style="height:1600px"></div><p>Days are fading</p></main>`;

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function extentOf(html: string, scroll?: (w: Window) => void) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    if (scroll) { await page.evaluate(scroll as never); await page.waitForTimeout(50); }
    return (await extractPage(page)).scrolls;
  } finally { await context.close(); }
}

it('the extract says how far the page goes on above and below the window, or nothing when it fits', async () => {
  const top = await extentOf(LONG);
  assert.equal(top?.above, 0);
  assert.ok(top!.below > 1800, JSON.stringify(top));
  const bottom = await extentOf(LONG, () => window.scrollTo(0, 99999));
  assert.ok(bottom!.above > 1800 && bottom!.below <= 1, JSON.stringify(bottom));
  assert.equal(await extentOf(SHORT), undefined);
  assert.equal(await extentOf(LOCKED), undefined, 'a page locked from scrolling, with no panel, goes on nowhere a scroll can reach');
});

it('a page that scrolls a panel, not itself, reports the panel under the middle of the window', async () => {
  const panel = await extentOf(PANEL);
  assert.equal(panel?.above, 0);
  assert.ok(panel!.below > 800, JSON.stringify(panel));
  const moved = await extentOf(PANEL, () => document.querySelector('main')!.scrollTo(0, 400));
  assert.equal(moved?.above, 400);
});

it('the line says the page goes on, roughly how far when a scrollbar shows it, and when the end is reached', () => {
  assert.equal(extentLine(undefined, 800), undefined);
  assert.equal(extentLine({ above: 0, below: 10, sized: true }, 800), undefined, 'a bottom margin is not more page');
  assert.equal(extentLine({ above: 0, below: 2400, sized: true }, 800), 'The page goes on below what you can see (about 3 more screens).');
  assert.equal(extentLine({ above: 0, below: 300, sized: true }, 800), 'The page goes on below what you can see (less than a screen more).');
  assert.equal(extentLine({ above: 900, below: 800, sized: true }, 800), 'The page goes on below what you can see (about 1 more screen), and above it.');
  assert.equal(extentLine({ above: 0, below: 2400, sized: false }, 800), 'The page goes on below what you can see.', 'no scrollbar on a phone until it moves');
  assert.equal(extentLine({ above: 2400, below: 0, sized: true }, 800), 'You are at the bottom of the page; it goes on above what you can see.');
});

it('the run brief says a look stays on the screen and scrolling shows the rest; not for first click or a screen reader', async () => {
  const [archetype] = await loadFixtureArchetypes();
  const SAYS = /A look only shows more of what is already on the screen\. To see the rest of a long page, scroll/;
  assert.match(personaBrief(await loadAbility('typical'), archetype!, 'Confirm.', 'run'), SAYS);
  assert.match(personaBrief(await loadAbility('typical-phone'), archetype!, 'Confirm.', 'run'), SAYS);
  assert.doesNotMatch(personaBrief(await loadAbility('typical'), archetype!, 'Confirm.', 'first_click'), SAYS, 'first click can\'t scroll');
  assert.doesNotMatch(personaBrief(await loadAbility('ren'), archetype!, 'Confirm.', 'run'), SAYS);
});

it('a persona on a long page is told it goes on, and told when a scroll has reached the bottom', async () => {
  const records = await mkdtemp(join(tmpdir(), 'homunculus-extent-'));
  const store = new RunStore(REPO, records);
  try {
    const r0 = await store.startPersonaRun({ task: { id: 'confirm', prompt: 'Confirm the date.', startUrl: `data:text/html,${encodeURIComponent(LONG)}`,
      success: { kind: 'state', expression: 'false' }, maxActions: 6 }, ability: 'typical', seed: 'extent' });
    const plan = [{ type: 'scroll', text: 'down' }, { type: 'scroll', text: 'down' }, { type: 'scroll', text: 'down' }, { type: 'scroll', text: 'down' }, { type: 'give_up', text: 'x' }];
    const shown: string[] = [];
    let n = 0;
    await drivePersona(store, r0.id, (async ({ user }: { user: string }) => { shown.push(user); return { value: turn(plan[n++] as never) as never, model: 'x' }; }) as Complete);
    assert.match(shown[0]!, /The page goes on below what you can see \(about \d+ more screens\)\./);
    assert.match(shown.at(-1)!, /You are at the bottom of the page; it goes on above what you can see\./);
  } finally { await store.close(); await rm(records, { recursive: true, force: true }); }
});
