import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { drivePersona } from '../src/runners/direct.ts';
import { RunStore, type PersonaRunRecord } from '../src/runners/runs.ts';
import { REPO } from '@dxts/core/personas.ts';
import { buildFindings } from '../src/report/findings.ts';
import { marksIn, turn } from '../../../test/data/agents.ts';

let records: string, store: RunStore;
before(async () => { records = await mkdtemp(join(tmpdir(), 'homunculus-longop-')); store = new RunStore(REPO, records); });
after(async () => { await store?.close(); await rm(records, { recursive: true, force: true }); });

async function render(feedback: 'spinner' | 'progress', expectedWaitSec?: number): Promise<PersonaRunRecord> {
  const r0 = await store.startPersonaRun({ task: { id: `render-${feedback}`, prompt: 'Give the photo a warm film look.', startUrl: `/test/data/pages/render.html?feedback=${feedback}&ms=14000&preview=800`,
    success: { kind: 'url', matches: 'never' }, keyElements: ['#apply'], maxActions: 5, ...(expectedWaitSec ? { expectedWaitSec } : {}) }, ability: 'typical', seed: 's1' });
  let n = 0;
  await drivePersona(store, r0.id, (async ({ user }) => {
    const step = n++;
    const apply = marksIn(user).find((m) => /Apply/.test(m.label));
    const action = step === 0 && apply ? { type: 'click', target: apply.mark } : step === 1 ? { type: 'wait' } : { type: 'give_up', text: 'x' };
    return { value: turn(action as never) as never, model: 'x' };
  }) as Complete);
  return store.get(r0.id) as PersonaRunRecord;
}

it('a render still going at 10 s is shown as it is, waited out in real time, and timed twice', async () => {
  const r = await render('progress');
  const [click, wait] = r.personaTurns!;
  assert.match(click!.reply, /The page is still working: a progress bar is at \d+ %\./, click!.reply);
  assert.match(wait!.resolved, /^wait: It finishes after about 1[4-7] s\./, wait!.resolved);
  const op = wait!.longOp!;
  assert.equal(op.startedTurn, 1);
  assert.ok(op.firstResponseSec !== null && op.firstResponseSec < 2, `first response ${op.firstResponseSec}`);
  assert.ok(op.settledSec! >= 14 && op.settledSec! < 18, `settled ${op.settledSec}`);
  assert.ok(op.feedback.includes('progress'));
  assert.ok(wait!.clockAtEnd - click!.clockAtEnd >= 3, 'the clock carries the rest of the render');
  const f = buildFindings([r]).find((x) => x.tag === 'Long wait')!;
  assert.ok(f, JSON.stringify(buildFindings([r]).map((x) => x.tag)));
  assert.match(f.evidence[0]!.why, /first visible response 0\.\d s, finished at 1\d(\.\d)? s; shown: progress/);
  assert.doesNotMatch(f.direction, /show progress/, 'it already shows progress');
});

it('a spinner costs more frustration than a progress bar for the same wait; an expected wait costs none', async () => {
  const spin = await render('spinner'), prog = await render('progress'), expected = await render('spinner', 30);
  const dmg = (r: PersonaRunRecord) => r.personaTurns!.flatMap((t) => t.damage).filter((d) => d.event === 'wait').reduce((n, d) => n + d.points, 0);
  assert.ok(dmg(spin) > dmg(prog), `spinner ${dmg(spin)}, progress ${dmg(prog)}`);
  assert.equal(dmg(expected), 0);
  assert.match(buildFindings([spin]).find((x) => x.tag === 'Long wait')!.direction, /show progress with a percentage/);
});

it('a confirmation that mentions a "working day" is not read as a spinner', async () => {
  const r0 = await store.startPersonaRun({ task: { id: 'idle-status', prompt: 'Send the designer a message.', startUrl: '/test/data/pages/idle-status.html',
    success: { kind: 'url', matches: 'never' }, keyElements: ['#send'], maxActions: 3 }, ability: 'typical', seed: 's1' });
  let n = 0;
  await drivePersona(store, r0.id, (async ({ user }) => {
    const send = marksIn(user).find((m) => /Send/.test(m.label));
    const action = n++ === 0 && send ? { type: 'click', target: send.mark } : { type: 'give_up', text: 'x' };
    return { value: turn(action as never) as never, model: 'x' };
  }) as Complete);
  const r = store.get(r0.id) as PersonaRunRecord;
  const click = r.personaTurns![0]!;
  assert.match(click.resolved, /^click/, click.resolved);
  assert.doesNotMatch(click.reply, /still working|spinner/, click.reply);
  assert.equal(r.personaTurns!.flatMap((t) => t.damage).filter((d) => d.event === 'wait').length, 0);
});
