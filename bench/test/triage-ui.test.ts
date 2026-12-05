import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { serveTriage } from '../src/triage/triage-ui.ts';

it('lists flagged runs and findings, saves a verdict, and serves only files under runs/', async () => {
  const repo = await mkdtemp(join(tmpdir(), 'homunculus-triage-ui-'));
  const runs = join(repo, 'runs');
  await mkdir(join(runs, 'persona-a'), { recursive: true });
  await writeFile(join(runs, 'persona-a', 'replay.html'), '<p>replay</p>');
  const turn = (n: number, page: string, type: string, remark: string, target?: number) => ({ n, url: `http://127.0.0.1:1/fixtures/perception/${page}.html`, shown: `Page: "${page} – Larkspur"\nYou can read:\n  [4] link "Change email" (blue, bottom right)`,
    turn: { remark, action: { type, ...(target ? { target } : {}) } }, resolved: type, damage: [], clockAtEnd: n * 5 });
  await writeFile(join(runs, 'persona-a.json'), JSON.stringify({ id: 'persona-a', created: '2026-10-14T00:00:00Z', ability: 'marguerite',
    task: { id: 'fixture-perception-fixed', prompt: 'Change your email.', success: { kind: 'url', matches: '/fixtures/perception/email-saved\\.html$' } },
    personaTurns: [turn(1, 'Your account', 'click', 'There it is.', 4), turn(2, 'Email updated', 'done', 'Done, I think.')],
    summary: { outcome: 'false_success', patienceLeft: 8, patienceMax: 15 } }));
  await writeFile(join(runs, 'success-flags.json'), JSON.stringify([{ run: 'persona-a', kind: 'false_success', archetype: 'x', ability: 'marguerite', goal: 'g', why: 'said done on turn 3; the check never passed', replay: `${runs}/persona-a/replay.html#turn-3`, at: '' }]));
  await writeFile(join(runs, 'findings.json'), JSON.stringify([
    { id: 'f-1', tag: 'Comprehension', severity: 'critical', frequency: { affected: 2, of: 3 }, ability: 'typical', selector: '#invite', goal: { id: 'fixture-perception-fixed', prompt: 'Share.' }, evidence: [{ run: 'persona-a', turn: 1, why: 'read "Orbit"', replay: `${runs}/persona-a/replay.html#turn-1` }] },
    { id: 'f-planted', tag: 'Perception: missed', severity: 'critical', frequency: { affected: 3, of: 3 }, ability: 'marguerite', selector: '#change-email', goal: { id: 'fixture-perception-broken', prompt: 'x' }, evidence: [{ run: 'persona-a', turn: 1, why: 'x', replay: `${runs}/persona-a/replay.html#turn-1` }] },
  ]));
  const t = await serveTriage(repo, 0);
  try {
    const items = await (await fetch(`${t.url}/items.json`)).json() as { id: string; title: string; story: string[]; question: string; options: { label: string }[]; replay: string }[];
    assert.deepEqual(items.map((x) => x.id), ['persona-a', 'f-1'], 'the planted finding on the broken twin is not asked about');
    assert.equal(items[0]!.title, 'Marguerite said the job was done, but the check says it wasn\'t');
    assert.equal(items[0]!.story[0], 'Marguerite wanted to: Change your email.');
    assert.equal(items[0]!.story[1], 'Turn 1, on “Your account”: clicked “Change email”. “There it is.”');
    assert.match(items[0]!.story.at(-1)!, /^End: said done, but the goal was never reached after 2 turns, with 8 of 15 Patience left\.$/);
    assert.match(items[0]!.question, /stopped on “Email updated”.*wanted a page address containing \/fixtures\/perception\/email-saved\.html\. Was it reasonable/);
    assert.deepEqual(items[0]!.options.map((o) => o.label), ['Real: the page misled', 'Noise: careless persona', 'Noise: the check is wrong']);
    assert.equal(items[0]!.replay, '/runs/persona-a/replay.html#turn-3');
    assert.match(items[1]!.title, /^On the fixed page, Typical vision still struggled: read it and didn't understand it$/);
    assert.match(await (await fetch(`${t.url}/runs/persona-a/replay.html`)).text(), /replay/);
    assert.equal((await fetch(`${t.url}/runs/..%2F..%2Fetc%2Fpasswd`)).status, 404);
    const saved = await fetch(`${t.url}/verdict`, { method: 'POST', body: JSON.stringify({ id: 'f-1', kind: 'finding', verdict: 'real', note: 'yes' }) });
    assert.deepEqual(await saved.json(), { real: 1, reviewed: 1 });
    assert.equal((await fetch(`${t.url}/verdict`, { method: 'POST', body: JSON.stringify({ id: 'f-1', kind: 'finding', verdict: 'maybe' }) })).status, 400);
    assert.match(await readFile(join(runs, 'triage.jsonl'), 'utf8'), /"id":"f-1","kind":"finding","verdict":"real","note":"yes"/);
  } finally { await t.close(); await rm(repo, { recursive: true, force: true }); }
});
