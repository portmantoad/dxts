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

// A page whose actions go through the browser's own dialogs, behind "Are you sure?".
const PAGE = `<!doctype html><title>Drafts</title><style>body{font:18px Arial;margin:40px} button{font:18px Arial;margin:8px}</style>
  <h1>Your draft</h1>
  <button id="del" type="button" onclick="if (confirm('Delete this draft? This can\\'t be undone.')) document.getElementById('status').textContent = 'Draft deleted'">Delete draft</button>
  <button id="note" type="button" onclick="alert('Saved to your outbox.'); document.getElementById('status').textContent = 'Sent'">Send draft</button>
  <button id="ren" type="button" onclick="const n = prompt('New name for the draft', 'Untitled'); if (n !== null) document.getElementById('status').textContent = 'Renamed to ' + n">Rename draft</button>
  <p id="status">Draft open</p>`;

type Marks = ReturnType<typeof marksIn>;
const find = (m: Marks, re: RegExp) => m.find((x) => re.test(x.label))?.mark;

async function play(ability: string, success: object, actions: ((m: Marks) => object)[]): Promise<PersonaRunRecord> {
  const records = await mkdtemp(join(tmpdir(), 'homunculus-native-'));
  const store = new RunStore(REPO, records);
  try {
    const r0 = await store.startPersonaRun({ task: { id: 'drafts', prompt: 'Get rid of the draft.', startUrl: `data:text/html,${encodeURIComponent(PAGE)}`,
      success, maxActions: 8 } as never, ability, seed: 'drafts' });
    let n = 0;
    await drivePersona(store, r0.id, (async ({ user }) => {
      const next = actions[n++];
      return { value: turn((next ? next(marksIn(user)) : { type: 'give_up', text: 'x' }) as never) as never, model: 'x' };
    }) as Complete);
    return store.get(r0.id) as PersonaRunRecord;
  } finally { await store.close(); await rm(records, { recursive: true, force: true }); }
}

const deleted = { kind: 'dom', selector: '#status', text: 'Draft deleted' };

it('a confirm() is drawn in the page, and OK lets the action go ahead', async () => {
  const run = await play('typical', deleted, [
    () => ({ type: 'look', text: 'top left' }),
    (m) => ({ type: 'click', target: find(m, /Delete draft/) }),
    (m) => ({ type: 'click', target: find(m, /^OK$/) }),
    () => ({ type: 'done', text: 'deleted' }),
  ]);
  const t = run.personaTurns!;
  assert.match(t[1]!.reply, /A dialog opens/, 'the dialog is what the persona sees after the click');
  assert.match(t[1]!.reply, /button "OK" \(filled blue, dialog/);
  assert.match(t[2]!.resolved, /the browser dialog closes and the page goes ahead/);
  assert.equal(run.summary!.outcome, 'success');
  const d = (run.summary as { nativeDialogs?: { kind: string; answered?: string; replayed?: boolean }[] }).nativeDialogs!;
  assert.deepEqual(d.map((x) => [x.kind, x.answered, x.replayed]), [['confirm', 'ok', true]]);
});

it('Cancel on a confirm() leaves the page as it was', async () => {
  const run = await play('typical', deleted, [
    () => ({ type: 'look', text: 'top left' }),
    (m) => ({ type: 'click', target: find(m, /Delete draft/) }),
    () => ({ type: 'look', text: 'top' }),
    (m) => ({ type: 'click', target: find(m, /^Cancel$/) }),
    () => ({ type: 'done', text: 'kept' }),
  ]);
  assert.notEqual(run.summary!.outcome, 'success');
  assert.doesNotMatch(run.personaTurns![3]!.reply, /button "OK"/, 'the dialog is gone');
  const d = (run.summary as { nativeDialogs?: { answered?: string; replayed?: boolean }[] }).nativeDialogs!;
  assert.deepEqual(d.map((x) => [x.answered, x.replayed ?? false]), [['cancel', false]]);
});

it('an alert() is shown with OK only, and the page is not run twice', async () => {
  const run = await play('typical', { kind: 'dom', selector: '#status', text: 'Sent' }, [
    () => ({ type: 'look', text: 'top left' }),
    (m) => ({ type: 'click', target: find(m, /Send draft/) }),
    (m) => { assert.equal(find(m, /^Cancel$/), undefined, 'an alert has no Cancel'); return { type: 'click', target: find(m, /^OK$/) }; },
    () => ({ type: 'done', text: 'sent' }),
  ]);
  assert.equal(run.summary!.outcome, 'success');
  const d = (run.summary as { nativeDialogs?: { kind: string; message: string; replayed?: boolean }[] }).nativeDialogs!;
  assert.deepEqual(d.map((x) => [x.kind, x.message, x.replayed ?? false]), [['alert', 'Saved to your outbox.', false]]);
});

it('a prompt() takes what is typed into it', async () => {
  const run = await play('typical', { kind: 'dom', selector: '#status', text: 'Renamed to Quote for Jane' }, [
    () => ({ type: 'look', text: 'top left' }),
    (m) => ({ type: 'click', target: find(m, /Rename draft/) }),
    () => ({ type: 'look', text: 'top' }),
    (m) => ({ type: 'type', target: m.find((x) => /field|text/.test(x.kind))?.mark, text: 'Quote for Jane' }),
    (m) => ({ type: 'click', target: find(m, /^OK$/) }),
    () => ({ type: 'done', text: 'renamed' }),
  ]);
  assert.equal(run.summary!.outcome, 'success', run.personaTurns!.map((t) => `${t.resolved}\n${t.reply.slice(0, 600)}`).join('\n---\n'));
});

it('by keyboard: Enter opens the dialog, and Enter on its focused OK answers it', async () => {
  const run = await play('teo', deleted, [
    () => ({ type: 'look', text: 'top left' }),
    (m) => ({ type: 'focus', target: find(m, /Delete draft/) }),
    () => ({ type: 'press', text: 'Enter' }),
    () => ({ type: 'press', text: 'Enter' }),
    () => ({ type: 'done', text: 'deleted' }),
  ]);
  assert.equal(run.summary!.outcome, 'success', run.personaTurns!.map((t) => `${t.resolved}\n${t.reply.slice(0, 300)}`).join('\n---\n'));
});
