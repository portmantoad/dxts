import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { AGENT_SYSTEM } from '@dxts/core/brief.ts';
import { drivePersona } from '@dxts/homunc/runners/direct.ts';
import { RunStore, type PersonaRunRecord } from '@dxts/homunc/runners/runs.ts';
import { loadFixtures } from '@dxts/core/fixtures.ts';
import { REPO } from '@dxts/core/personas.ts';
import { turn } from '../../test/data/agents.ts';

let records: string;
let store: RunStore;
before(async () => { records = await mkdtemp(join(tmpdir(), 'homunculus-agent-')); store = new RunStore(REPO, records); });
after(async () => { await store?.close(); await rm(records, { recursive: true, force: true }); });

// Refs in the latest snapshot: - link "Change email" [ref=e12]
const refs = (user: string) => [...user.slice(user.lastIndexOf('- Page Snapshot:')).matchAll(/- (\w+) "([^"]*)"[^\n]*\[ref=e(\d+)\]/g)]
  .map((m) => ({ role: m[1]!, name: m[2]!, ref: Number(m[3]) }));

function agent(steps: ({ click: string } | { type: string; into: string } | 'done')[], systems: string[]): Complete {
  let i = 0;
  return (async ({ system, user }) => {
    systems.push(system);
    const step = steps[i];
    const r = refs(user);
    let action: Record<string, unknown> = { type: 'give_up', text: 'not found' };
    if (step === 'done') action = { type: 'done', text: 'Done.' };
    else if (step && 'click' in step) { const hit = r.find((x) => x.name === step.click); if (hit) { action = { type: 'click', target: hit.ref }; i++; } }
    else if (step) { const hit = r.find((x) => x.role === 'textbox'); if (hit) { action = { type: 'type', target: hit.ref, text: step.type }; i++; } }
    return { value: turn(action as never) as never, model: 'scripted-agent' };
  }) as Complete;
}

it('reads the snapshot, acts by ref, reaches the goal, and runs as an agent, not a persona', async () => {
  const f = (await loadFixtures()).find((x) => x.id === 'perception')!;
  const systems: string[] = [];
  const r0 = await store.startPersonaRun({ task: { ...f.task, startUrl: '/fixtures/perception/broken.html' }, ability: 'snapshot-agent', seed: 's1' });
  await drivePersona(store, r0.id, agent([{ click: 'Change email' }, { type: 'marguerite.new@example.test', into: 'email' }, { click: 'Save' }, 'done'], systems));
  const r = store.get(r0.id) as PersonaRunRecord;
  assert.equal(r.summary!.outcome, 'success', JSON.stringify(r.personaTurns!.map((t) => t.resolved)));
  assert.ok(systems.every((s) => s === AGENT_SYSTEM), 'the agent system prompt, not the persona one');
  assert.match(r.personaTurns![0]!.shown, /- Page Snapshot:\n```yaml\n[\s\S]*\[ref=e\d+\]/);
  assert.match(r.brief, /^The user asked you:/);
  assert.ok(!/About you/.test(r.brief), 'no persona voice');
  assert.ok((r.summary as { snapshotTokens?: number }).snapshotTokens! > 0);
  assert.equal(r.personaTurns![0]!.keys!.find((k) => k.selector === '#change-email')!.zone, 'legible');
});

it('a long page is cut at the snapshot budget: what lies past the cut is missed until the agent scrolls or searches', async () => {
  const r0 = await store.startPersonaRun({ task: { id: 'long', prompt: 'Open the settings.', startUrl: '/test/data/pages/long.html', success: { kind: 'url', matches: 'orders\\.html$' }, keyElements: ['#settings'], maxActions: 4 },
    ability: 'snapshot-agent', seed: 's1' });
  await drivePersona(store, r0.id, agent([{ click: 'Settings' }, 'done'], []));
  const r = store.get(r0.id) as PersonaRunRecord;
  const first = r.personaTurns![0]!;
  assert.match(first.shown, /\(Snapshot cut at about 8000 tokens; about \d+ more were not shown\.\)/);
  assert.ok(!/"Settings"/.test(first.shown), 'past the cut');
  assert.equal(first.keys!.find((k) => k.selector === '#settings')!.zone, 'missed');
  assert.notEqual(r.summary!.outcome, 'success');
});

it('a person cannot type a URL; an agent can', async () => {
  const f = (await loadFixtures()).find((x) => x.id === 'perception')!;
  const go = async (ability: string) => {
    const r0 = await store.startPersonaRun({ task: { ...f.task, startUrl: '/fixtures/perception/fixed.html', maxActions: 2 }, ability, seed: 's1' });
    let n = 0;
    await drivePersona(store, r0.id, (async () => ({ value: turn((n++ === 0 ? { type: 'navigate', text: '/fixtures/shared/help.html' } : { type: 'give_up', text: 'x' }) as never) as never, model: 'x' })) as Complete);
    return (store.get(r0.id) as PersonaRunRecord).personaTurns![0]!;
  };
  assert.match((await go('typical')).resolved, /navigate: not available to a persona/);
  const agentTurn = await go('snapshot-agent');
  assert.match(agentTurn.resolved, /^navigate http:\/\/.*\/fixtures\/shared\/help\.html$/);
  assert.match(agentTurn.url, /help\.html$/);
});

it('acts on an element other than the key while the key is on the page (key refs must not replace the page\'s)', async () => {
  const f = (await loadFixtures()).find((x) => x.id === 'input-lost')!;
  const r0 = await store.startPersonaRun({ task: { ...f.task, startUrl: '/fixtures/input-lost/fixed.html', maxActions: 3 }, ability: 'snapshot-agent', seed: 's1' });
  let n = 0;
  await drivePersona(store, r0.id, (async ({ user }) => {
    const photo = refs(user).find((x) => x.role === 'combobox' && /Photo/.test(x.name));
    const action = n++ === 0 && photo ? { type: 'select', target: photo.ref, text: 'The garden: the roses' } : { type: 'give_up', text: 'x' };
    return { value: turn(action as never) as never, model: 'x' };
  }) as Complete);
  const t = (store.get(r0.id) as PersonaRunRecord).personaTurns![0]!;
  assert.match(t.resolved, /^select "The garden: the roses"/, t.resolved);
  assert.equal(t.keys!.find((k) => k.selector === '#place-order')!.zone, 'legible', 'the key still counts as seen');
});

it('an agent gets the details the user would give it for forms, as a persona does', async () => {
  const { personaBrief } = await import('@dxts/core/brief.ts');
  const { loadAbility } = await import('@dxts/core/personas.ts');
  const { loadFixtureArchetypes } = await import('@dxts/core/fixtures.ts');
  const [archetype] = await loadFixtureArchetypes();
  const brief = personaBrief(await loadAbility('snapshot-agent'), archetype!, 'Order a print.', 'run');
  assert.match(brief, /^The user asked you: Order a print\.\nDetails the user gave you for forms: name: Marguerite Laurent; .*address: 4 Mill Lane, Hollins; postcode: ab12cd\./);
});

it('a real agent that reached the goal by running code in the page is flagged; one that didn\'t is not', async () => {
  const { classify } = await import('../src/real-agent.ts');
  const scripted = ['browser_navigate', 'browser_snapshot', 'browser_select_option', 'browser_evaluate', 'browser_run_code_unsafe', 'browser_click'];
  assert.deepEqual(classify({ tools: scripted, reached: true, said: 'done', maxTurns: false }), { outcome: 'success', code: 2, neededCode: true });
  assert.deepEqual(classify({ tools: ['browser_navigate', 'browser_click'], reached: true, said: 'done', maxTurns: false }), { outcome: 'success', code: 0, neededCode: false });
  assert.deepEqual(classify({ tools: scripted, reached: false, said: 'done', maxTurns: false }), { outcome: 'false_success', code: 2, neededCode: false });
  assert.equal(classify({ tools: [], reached: false, said: 'unclear', maxTurns: true }).outcome, 'out_of_budget');
});

it('no run can reach another local server: the fence refuses other ports, whatever an agent navigates to', async () => {
  const { createServer } = await import('node:http');
  let hits = 0;
  const other = createServer((_, res) => { hits++; res.end('<title>private</title>personal session'); });
  await new Promise<void>((ok) => other.listen(0, '127.0.0.1', ok));
  const port = (other.address() as { port: number }).port;
  try {
    const f = (await loadFixtures()).find((x) => x.id === 'perception')!;
    const r0 = await store.startPersonaRun({ task: { ...f.task, startUrl: '/fixtures/perception/fixed.html', maxActions: 2 }, ability: 'snapshot-agent', seed: 's1' });
    let n = 0;
    await drivePersona(store, r0.id, (async () => ({ value: turn((n++ === 0 ? { type: 'navigate', text: `http://127.0.0.1:${port}/` } : { type: 'give_up', text: 'x' }) as never) as never, model: 'x' })) as Complete);
    const t = (store.get(r0.id) as PersonaRunRecord).personaTurns!;
    assert.equal(hits, 0, 'the other server never saw a request');
    assert.doesNotMatch(t[1]?.shown ?? t[0]!.reply, /personal session/);
  } finally { other.close(); }
});
