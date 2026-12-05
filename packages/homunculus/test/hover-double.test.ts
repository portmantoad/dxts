import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { RunStore, type PersonaRunRecord } from '../src/runners/runs.ts';
import { drivePersona } from '../src/runners/direct.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { REPO } from '@dxts/core/personas.ts';
import { marksIn, turn } from '../../../test/data/agents.ts';

const PAGE = `<!doctype html><title>Files</title><style>body{font:18px Arial;margin:40px} button{font:18px Arial;margin:8px}</style>
  <h1>Open a file</h1><button id="folder" type="button" ondblclick="document.getElementById('in').innerHTML='<p id=inside>kodim23.png</p>'">kodak folder</button>
  <div id="in"></div>
  <button id="b" type="button" title="Bypass this step: keep it, but don't apply it (B)">◐</button>`;

async function play(actions: (marks: { mark: number; label: string }[]) => object[]): Promise<PersonaRunRecord> {
  const records = await mkdtemp(join(tmpdir(), 'homunculus-hover-'));
  const store = new RunStore(REPO, records);
  try {
    const r0 = await store.startPersonaRun({ task: { id: 'files', prompt: 'Open the parrot photo.', startUrl: `data:text/html,${encodeURIComponent(PAGE)}`,
      success: { kind: 'dom', selector: '#inside' }, maxActions: 4 }, ability: 'typical', seed: 'files' });
    let n = 0;
    await drivePersona(store, r0.id, (async ({ user }) => {
      const list = actions(marksIn(user));
      return { value: turn((list[n++] ?? { type: 'give_up', text: 'x' }) as never) as never, model: 'x' };
    }) as Complete);
    return store.get(r0.id) as PersonaRunRecord;
  } finally { await store.close(); await rm(records, { recursive: true, force: true }); }
}

it('a double-click opens what a click only selects', async () => {
  const folder = (m: { mark: number; label: string }[]) => m.find((x) => /kodak/.test(x.label))?.mark;
  const single = await play((m) => [{ type: 'look', text: 'top left' }, { type: 'click', target: folder(m) }]);
  assert.equal(single.summary!.succeededWithoutNoticing || single.summary!.outcome === 'success', false, 'a click alone does nothing');
  const double = await play((m) => [{ type: 'look', text: 'top left' }, { type: 'click', target: folder(m), text: 'double' }, { type: 'done', text: 'opened' }]);
  assert.match(double.personaTurns!.map((t) => t.resolved).join('\n'), /double-click \[\d+\]/);
  assert.equal(double.summary!.outcome, 'success');
});

it('hovering over a control with a native tooltip shows the tooltip after the browser\'s delay', async () => {
  const run = await play((m) => [{ type: 'look', text: 'left' }, { type: 'hover', target: m.find((x) => /◐|icon/.test(x.label))?.mark ?? m.at(-1)!.mark }]);
  const hover = run.personaTurns!.find((t) => /^hover/.test(t.resolved))!;
  assert.match(hover.resolved, /a tooltip/);
  assert.match(hover.reply, /A tooltip appears: "Bypass this step/);
  assert.ok(hover.clock.some((c) => /tooltip/.test(c.what)), 'the delay is on the clock');
});
