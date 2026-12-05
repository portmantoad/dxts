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

const PAGE = `<!doctype html><title>Covered</title><style>body{font:18px Arial;margin:40px}
  #panel{position:absolute;left:30px;top:30px;width:300px;height:120px;background:#eee}</style>
  <button id="full" type="button">Full quality</button><div id="panel"><span class="ink">Crimson swatch</span></div>`;

it('a click on a covered control names what covers it', async () => {
  const records = await mkdtemp(join(tmpdir(), 'homunculus-covered-'));
  const store = new RunStore(REPO, records);
  try {
    const r0 = await store.startPersonaRun({ task: { id: 'covered', prompt: 'See it at full quality.', startUrl: `data:text/html,${encodeURIComponent(PAGE)}`,
      success: { kind: 'url', matches: 'never' }, maxActions: 3 }, ability: 'typical', seed: 'covered' });
    let n = 0;
    await drivePersona(store, r0.id, (async ({ user }) => {
      const step = n++, full = marksIn(user).find((m) => /Full/.test(m.label));
      const action = step === 0 ? { type: 'look', text: 'top left' } : step === 1 && full ? { type: 'click', target: full.mark } : { type: 'give_up', text: 'x' };
      return { value: turn(action as never) as never, model: 'x' };
    }) as Complete);
    const r = store.get(r0.id) as PersonaRunRecord;
    const click = r.personaTurns!.find((t) => /click/.test(t.resolved))!;
    assert.match(click.resolved, /covered by (div#panel|span\.ink|div) ?.*"Crimson swatch", so the click went to that/, click.resolved);
  } finally { await store.close(); await rm(records, { recursive: true, force: true }); }
});
