// window.scrollBy moves nothing in a scrolling panel, so a persona's scroll must move what scrolls under the middle of
// the view.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { RunStore, type PersonaRunRecord } from '../src/runners/runs.ts';
import { drivePersona } from '../src/runners/direct.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { REPO } from '@dxts/core/personas.ts';
import { turn } from '../../../test/data/agents.ts';

const PANEL = `<!doctype html><title>Song</title><style>html,body{margin:0;height:100%;overflow:hidden;font:18px Arial}
  aside{position:fixed;left:0;top:0;width:200px;height:100%;background:#eee} main{margin-left:200px;height:100%;overflow-y:auto}</style>
  <aside><a href="#">Home</a></aside><main id="main"><h1>Night to Night</h1><div style="height:1600px"></div><p id="lyrics">Days are fading</p></main>`;
const PAGE = `<!doctype html><title>Song</title><style>body{margin:0;font:18px Arial}</style><h1>Night to Night</h1><div style="height:1600px"></div><p>Days are fading</p>`;

async function scrolled(page: string, check: string): Promise<PersonaRunRecord> {
  const records = await mkdtemp(join(tmpdir(), 'homunculus-panel-'));
  const store = new RunStore(REPO, records);
  try {
    const r0 = await store.startPersonaRun({ task: { id: 'lyrics', prompt: 'Read the lyrics.', startUrl: `data:text/html,${encodeURIComponent(page)}`,
      success: { kind: 'state', expression: check }, maxActions: 4 }, ability: 'typical', seed: 'panel' });
    const plan = [{ type: 'scroll', text: 'down' }, { type: 'done', text: 'found them' }];
    let n = 0;
    await drivePersona(store, r0.id, (async () => ({ value: turn((plan[n++] ?? { type: 'give_up', text: 'x' }) as never) as never, model: 'x' })) as Complete);
    return store.get(r0.id) as PersonaRunRecord;
  } finally { await store.close(); await rm(records, { recursive: true, force: true }); }
}

it('scrolling moves the panel that scrolls when the page itself does not', async () => {
  const run = await scrolled(PANEL, "document.getElementById('main').scrollTop > 300");
  assert.equal(run.summary!.outcome, 'success');
});

it('a page that scrolls itself still scrolls the page', async () => {
  const run = await scrolled(PAGE, 'scrollY > 300');
  assert.equal(run.summary!.outcome, 'success');
});
