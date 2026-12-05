import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { checkFocus } from '../src/focus.ts';

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

it('finds the Tab stop that shows no focus, and only that one', async () => {
  const p = await browser.newPage();
  await p.setContent(`<style>
    button { font: 16px Arial; } .bare:focus { outline: none; } .shadow:focus { outline: none; } .shadow:focus-visible { box-shadow: 0 0 0 2px red; }
    .inner:focus { outline: none; } .inner:focus-visible i { outline: 2px solid red; }
  </style><button>Default ring</button><button class="bare">No ring</button><button class="shadow">Shadow ring</button><button class="inner"><i>Inner</i> ring</button><a href="#x">A link</a>`);
  const r = await checkFocus(p);
  assert.equal(r.stops.length, 5, JSON.stringify(r.stops));
  assert.deepEqual(r.missing.map((m) => m.label), ['No ring']);
  await p.close();
});
