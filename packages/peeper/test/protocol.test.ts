import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { anthropicComplete, RefusalError } from '@dxts/core/runners/anthropic.ts';
import type { Turn } from '@dxts/core/brief.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { claudeCliComplete } from '@dxts/core/runners/claude-cli.ts';
import { REPO } from '@dxts/core/personas.ts';
import { driveFirstClick, type FirstClickRun } from '@dxts/perceive/first-click.ts';
import { createNitpickerServer } from '../src/mcp.ts';
import { ReviewStore, type ReviewRun } from '../src/review/store.ts';
import { comparePair } from '../src/review/pairwise.ts';

let rootDir: string;
let records: string;
let store: ReviewStore;
let client: Client;
const fakeBin = join(REPO, 'test/data/fake-claude.mjs');
let fakeLog: string;
const cleanRoom = (opts = {}) => claudeCliComplete({ bin: fakeBin, ...opts });

before(async () => {
  rootDir = await mkdtemp(join(tmpdir(), 'peeper-project-'));
  fakeLog = join(await mkdtemp(join(tmpdir(), 'peeper-fake-')), 'calls.jsonl');
  process.env.FAKE_CLAUDE_LOG = fakeLog;
  records = await mkdtemp(join(tmpdir(), 'peeper-runs-'));
  store = new ReviewStore(rootDir, records);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createNitpickerServer(store, cleanRoom(), { agentTools: true }).connect(a);
  client = new Client({ name: 'test-pilot', version: '0' });
  await client.connect(b);
});
after(async () => { await client?.close(); await store?.close(); await rm(rootDir, { recursive: true, force: true }); await rm(records, { recursive: true, force: true }); });

type Content = { type: string; text?: string; data?: string; mimeType?: string };
async function call(name: string, args: Record<string, unknown>): Promise<Content[]> {
  const r = await client.callTool({ name, arguments: args });
  assert.ok(!r.isError, `${name} failed: ${JSON.stringify(r.content)}`);
  return r.content as Content[];
}
const textOf = (c: Content[]) => c.filter((x) => x.type === 'text').map((x) => x.text).join('\n');
const runIdOf = (c: Content[]) => textOf(c).match(/Run ID: (\S+)/)![1]!;
const turn = (action: Turn['action'], extra: Partial<Turn> = {}): Turn => ({
  reaction: '', expectationMet: 'n/a', remark: 'I look for my details.', action,
  expectation: 'A page to change my address.', expectSee: ['address'], confidence: 0.6, ...extra,
});

describe('first click', () => {
  let runId: string;
  before(async () => {
    runId = runIdOf(await call('start_first_click', { seed: 'p2',
      url: '/fixtures/perception/fixed.html', ability: 'marguerite-v1',
      goal: 'Notices from this shop still go to an old address you stopped checking. You want them sent to your new address.',
      keySelectors: ['#change-email'],
    }));
  });

  it('begin gives the rules, the brief and a sheet observation, and nothing from the report fields', async () => {
    const shown = textOf(await call('begin', { run: runId }));
    assert.match(shown, /Speak in first person/);
    assert.match(shown, /About you: Careful and thorough/);
    assert.match(shown, /What you want: Notices from this shop/);
    assert.match(shown, /first-click test/);
    assert.match(shown, /^Page: "Your account – Larkspur"/m);
    assert.match(shown, /You can read:\n {2}\[1\]/);
    for (const hidden of ['Marguerite, 71', 'macular', 'retired', 'assumption', '#change-email', 'fixtures', 'broken', 'fixed']) {
      assert.ok(!shown.includes(hidden), `brief or observation leaks "${hidden}"`);
    }
  });

  it('act on the mark of the key element records a key click and ends the run', async () => {
    const run = store.get(runId) as FirstClickRun;
    const [mark] = Object.entries(run.marks).find(([, m]) => m.selector === '#change-email') ?? [];
    assert.ok(mark, `Change email is not among the marks: ${run.observation}`);
    const reply = textOf(await call('act', { run: runId, turn: turn({ type: 'click', target: Number(mark) }) }));
    assert.match(reply, /recorded/);
    assert.deepEqual(run.result, { outcome: 'clicked', mark: Number(mark), selector: '#change-email', text: 'Change email', key: true, control: true });
    assert.match(textOf(await call('act', { run: runId, turn: turn({ type: 'click', target: 1 }) })), /over/);
    assert.ok((await readdir(records)).includes(`${runId}.json`), 'the run record is written');
  });

  it('a click on a mark that was never shown is a dead click', async () => {
    const id = runIdOf(await call('start_first_click', { seed: 'p2', url: '/fixtures/perception/broken.html', ability: 'marguerite', goal: 'You want your notices to go to your new address.' }));
    await call('begin', { run: id });
    const reply = textOf(await call('act', { run: id, turn: turn({ type: 'click', target: 999 }) }));
    assert.match(reply, /no mark \[999\]/);
    assert.equal((store.get(id) as FirstClickRun).result!.outcome, 'dead_click');
  });

  it('refuses a persona that fails the identity lint', async () => {
    await assert.rejects(store.startFirstClick({ url: '/fixtures/perception/fixed.html', ability: 'marguerite', goal: 'x',
      archetype: join(REPO, 'test/data/identity-archetype.yaml') }), /identity lint/);
  });
});

describe('looking before the first click', () => {
  it('looking left on the albums page brings the side menu into view, and the run records it', async () => {
    const id = runIdOf(await call('start_first_click', { seed: 'p2', url: '/fixtures/comprehension/fixed.html', ability: 'marguerite',
      goal: 'Your sister wants to see the photos you have put on here. Set it up so she can look at them.', keySelectors: ['#invite'] }));
    const begun = textOf(await call('begin', { run: id }));
    assert.match(begun, /look action/);
    assert.match(begun, /About 10 seconds to choose/);
    assert.ok(!/Invite people/.test(begun), 'the side menu is not read in the opening glance');
    const after = textOf(await call('act', { run: id, turn: turn({ type: 'look', text: 'the left side' }) }));
    assert.match(after, /You look at the left/);
    assert.match(after, /"Uploads"|"Trash"|"Invite people"|"Invite …"|"… people"/, 'the side menu becomes readable');
    const run = store.get(id) as FirstClickRun;
    assert.equal(run.looks.length, 1);
    assert.equal(run.looks[0]!.fruitless, false);
    const [mark] = Object.entries(run.marks).find(([, m]) => m.selector === '#invite')!;
    await call('act', { run: id, turn: turn({ type: 'click', target: Number(mark) }) });
    assert.equal(run.result!.key, true);
    assert.ok(run.secondsToChoice! > 2 && run.secondsToChoice! < 10, `time to choice ${run.secondsToChoice}`);
  });

  it('a look at a partly read mark lands on its unread word', async () => {
    const id = runIdOf(await call('start_first_click', { seed: 'p2', url: '/fixtures/comprehension/fixed.html', ability: 'marguerite', goal: 'You want your sister to see your photos.' }));
    await call('begin', { run: id });
    await call('act', { run: id, turn: turn({ type: 'look', text: 'left' }) });
    const run = store.get(id) as FirstClickRun;
    const [mark] = Object.entries(run.marks).find(([, m]) => m.selector === '#invite') ?? [];
    assert.ok(mark, 'the menu item is known after looking left');
    const reply = textOf(await call('act', { run: id, turn: turn({ type: 'look', target: Number(mark) }) }));
    assert.match(reply, new RegExp(`\\[${mark}\\] link "Invite people"`), 'both words read after looking at the item');
  });

  it('treats read as look, and answers other actions without ending the run', async () => {
    const id = runIdOf(await call('start_first_click', { seed: 'p2', url: '/fixtures/comprehension/fixed.html', ability: 'marguerite', goal: 'You want your sister to see your photos.' }));
    await call('begin', { run: id });
    assert.match(textOf(await call('act', { run: id, turn: turn({ type: 'read', text: 'left' }) })), /You look at the left/);
    assert.match(textOf(await call('act', { run: id, turn: turn({ type: 'scroll', text: 'down' }) })), /can only look/);
    const run = store.get(id) as FirstClickRun;
    assert.equal(run.status, 'begun', 'still running');
    assert.equal(run.looks.length, 1);
  });

  it('refuses a look at nothing, and stops looking once the time is up', async () => {
    const id = runIdOf(await call('start_first_click', { seed: 'p2', url: '/fixtures/perception/fixed.html', ability: 'marguerite', goal: 'You want your notices to go to your new address.' }));
    await call('begin', { run: id });
    assert.match(textOf(await call('act', { run: id, turn: turn({ type: 'look', text: 'somewhere nice' }) })), /can't look at that/);
    let reply = '';
    for (let i = 0; i < 8 && !/spent your time/.test(reply); i++) reply = textOf(await call('act', { run: id, turn: turn({ type: 'look', text: ['right', 'bottom', 'top', 'middle'][i % 4]! }) }));
    assert.match(reply, /spent your time looking/);
    const run = store.get(id) as FirstClickRun;
    assert.ok(run.looks.length >= 2 && run.looks.length <= 4, `${run.looks.length} looks fit in 10 s`);
    await call('act', { run: id, turn: turn({ type: 'give_up', text: 'Nothing fits.' }) });
    assert.equal(run.result!.outcome, 'gave_up');
  });
});

describe('the design review', () => {
  let runId: string;
  before(async () => {
    runId = runIdOf(await call('start_review', { url: '/fixtures/design/flat-hierarchy/broken.html' }));
  });

  it('review_inputs returns the facts, lint, what reads first, and a marked PNG screenshot', async () => {
    const content = await call('review_inputs', { run: runId });
    const t = textOf(content);
    assert.match(t, /font sizes: 20 px ×1, 19 px ×4/);
    assert.match(t, /FAILS single-entry-point/);
    assert.match(t, /What reads first/);
    const image = content.find((c) => c.type === 'image')!;
    assert.equal(image.mimeType, 'image/png');
    assert.deepEqual([...Buffer.from(image.data!, 'base64').subarray(1, 4)].map((b) => String.fromCharCode(b)).join(''), 'PNG');
  });

  it('submit_review keeps grounded notes and drops invented numbers and missing marks', async () => {
    const run = store.getRun(runId) as ReviewRun;
    const titleMark = Number(Object.entries(run.marks).find(([, m]) => m.text === 'Welcome back')![0]);
    const note = (mark: number, evidence: string[]) => ({ mark, dimension: 'hierarchy' as const, severity: 'major' as const,
      observation: 'The title and the card headings look the same, so nothing reads first.', evidence,
      suggestion: 'Make the title clearly larger than the card headings.', principle: 'One clear entry point per screen' });
    const result = JSON.parse(textOf(await call('submit_review', { run: runId, review: {
      notes: [note(titleMark, ['font-size 19 px ×4']), note(titleMark, ['font-size 17 px']), note(999, ['19 px']),
        note(titleMark, ['the title is only 1 px larger than the card headings: 20 px against 19 px'])],
      keep: ['Consistent 24 px card padding'], summary: 'Tidy but flat.' } })));
    assert.equal(result.accepted.length, 2, 'a difference of two measured sizes is not an invented number');
    assert.deepEqual(result.dropped.map((d: { reason: string }) => d.reason), ['cites numbers not in the facts: 17px', 'no mark [999]']);
  });
});

describe('the direct runner and the Anthropic adapter', () => {
  it('drives a first-click run with any complete() adapter', async () => {
    const run = await store.startFirstClick({ url: '/fixtures/position/fixed.html', ability: 'typical', goal: 'You want to stop paying every month.' });
    const seen: string[] = [];
    const fake: Complete = async ({ user }) => { seen.push(user); return { value: turn({ type: 'give_up', text: 'Nothing looks right.' }) as never, model: 'fake-model' }; };
    const models = await driveFirstClick(store, run.id, fake);
    assert.deepEqual(models, ['fake-model']);
    assert.equal(store.get(run.id).status, 'done');
    assert.match(seen[0]!, /You can read:/);
  });

  it('a patch rearranges the page before the glance: an arrangement tried without building it', async () => {
    const patch = "document.querySelector('main').prepend(Object.assign(document.createElement('button'), { textContent: 'Pause my plan instead', id: 'pause' }))";
    let seenPatched = 0, seenPlain = 0;
    for (let s = 0; s < 6; s++) {
      const spec = { url: '/fixtures/position/fixed.html', ability: 'typical', goal: 'You want to stop paying every month.', seed: `patch-${s}` };
      if (/Pause/.test((await store.startFirstClick(spec)).observation)) seenPlain++;
      if (/button "Pause[^"]*instead"/.test((await store.startFirstClick({ ...spec, patch })).observation)) seenPatched++;
    }
    assert.equal(seenPlain, 0);
    assert.ok(seenPatched >= 1);
  });

  it('every call after the first carries the brief and the recent turns', async () => {
    const run = await store.startFirstClick({ url: '/fixtures/comprehension/fixed.html', ability: 'marguerite', goal: 'Your sister wants to see your photos.' });
    const seen: string[] = [];
    let n = 0;
    const fake: Complete = async ({ user }) => {
      seen.push(user);
      n++;
      return { value: (n === 1 ? turn({ type: 'look', text: 'left' }, { remark: 'The menu might have it.' }) : turn({ type: 'give_up', text: 'No.' })) as never, model: 'fake' };
    };
    await driveFirstClick(store, run.id, fake);
    assert.equal(seen.length, 2);
    assert.match(seen[1]!, /What you want: Your sister wants to see your photos\./);
    assert.match(seen[1]!, /You looked at left\. You said: "The menu might have it\."/);
    assert.match(seen[1]!, /You look at the left/);
  });

  it('the Anthropic adapter sends the image and schema, returns the parsed value and model, and stops on refusal', async () => {
    const calls: unknown[] = [];
    const stub = (response: object) => ({ messages: { parse: async (params: unknown) => { calls.push(params); return response; } } }) as never;
    const ok = anthropicComplete('claude-opus-5-5', stub({ stop_reason: 'end_turn', parsed_output: { a: 1 }, model: 'claude-opus-5-5' }));
    const { z } = await import('zod');
    const r = await ok({ system: 's', user: 'u', images: ['AAAA'], schema: z.object({ a: z.number() }) });
    assert.deepEqual(r, { value: { a: 1 }, model: 'claude-opus-5-5' });
    const refused = anthropicComplete('claude-opus-5-5', stub({ stop_reason: 'refusal', stop_details: { category: 'cyber' }, parsed_output: null, model: 'x' }));
    await assert.rejects(refused({ system: 's', user: 'u', schema: z.object({}) }), RefusalError);
  });
});

describe('clean-room review, pairwise, and design loop', () => {
  const waitDone = async (id: string) => {
    for (let i = 0; i < 300; i++) {
      const r = JSON.parse(textOf(await call('run_result', { run: id })));
      if (r.status === 'done' || r.status === 'cancelled') return r;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    throw new Error(`${id} did not finish`);
  };
  const calls = async () => (await readFile(fakeLog, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));

  it('sends a review screenshot as a stream-json image', async () => {
    const id = runIdOf(await call('start_review', { url: '/fixtures/design/primary-action/broken.html' }));
    await call('run_review', { run: id });
    const r = await waitDone(id);
    assert.equal(r.status, 'done');
    const last = (await calls()).at(-1);
    assert.ok(last.args.includes('--input-format') && last.args[last.args.indexOf('--input-format') + 1] === 'stream-json');
    assert.equal(last.args[last.args.indexOf('--output-format') + 1], 'stream-json');
    const message = JSON.parse(last.stdin.trim());
    assert.deepEqual(message.message.content.map((c: { type: string }) => c.type), ['image', 'text']);
  });

  it('pairwise: a slot-biased judge comes out inconsistent; a judge that follows the design comes out for it', async () => {
    const fixed = '/fixtures/design/primary-action/fixed.html', broken = '/fixtures/design/primary-action/broken.html';
    process.env.FAKE_CLAUDE_JUDGE = 'slot';
    try {
      const biased = await comparePair(store, fixed, broken, cleanRoom());
      assert.equal(biased.overall, 'inconsistent');
      assert.ok(Object.values(biased.dimensions).every((v) => v === 'inconsistent'));
    } finally { delete process.env.FAKE_CLAUDE_JUDGE; }
    const fair = await comparePair(store, fixed, broken, cleanRoom());
    assert.equal(fair.overall, 'A');
    assert.equal(fair.dimensions.affordance, 'A');
    const shown = (await calls()).at(-1);
    const images = JSON.parse(shown.stdin.trim()).message.content.filter((c: { type: string }) => c.type === 'image');
    assert.equal(images.length, 2);
  });

  it('the design loop: rounds, stop rules, and a held-out check the agent hears only as pass or regressed', async () => {
    const id = textOf(await call('start_loop', { abilities: ['typical'], keySelectors: ['h1'], heldOut: { ability: 'marguerite' } })).match(/Loop ID: (\S+)/)![1]!;
    const poll = async () => {
      for (let i = 0; i < 300; i++) {
        const s = JSON.parse(textOf(await call('loop_status', { loop: id })));
        if (!s.running) return s;
        await new Promise((ok) => setTimeout(ok, 100));
      }
      throw new Error('round did not finish');
    };
    await call('loop_round', { loop: id, url: '/fixtures/design/flat-hierarchy/broken.html' });
    let s = await poll();
    assert.equal(s.error, undefined, s.error);
    const r1 = s.rounds[0];
    assert.deepEqual(r1.lint.map((l: { rule: string }) => l.rule), ['single-entry-point']);
    assert.ok(r1.lint[0].suggestions[0].includes('24 px'));
    assert.equal(r1.audit[0].text, 'Welcome back');
    assert.equal(r1.decision.stop, false);
    assert.ok(!JSON.stringify(s).includes('marguerite'));
    await call('loop_round', { loop: id, url: '/fixtures/design/flat-hierarchy/fixed.html' });
    s = await poll();
    const r2 = s.rounds[1];
    assert.equal(r2.lint.length, 0);
    assert.equal(r2.decision.stop, true, JSON.stringify(r2.decision));
    const done = JSON.parse(textOf(await call('finish_loop', { loop: id })));
    assert.equal(done.best, 2);
    assert.match(done.bestUrl, /fixed\.html$/);
    assert.ok(['pass', 'regressed'].includes(done.heldOut));
    assert.ok(existsSync(done.before) && existsSync(done.after));
  });
});
