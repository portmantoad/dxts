import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Turn } from '@dxts/core/brief.ts';
import { claudeCliComplete } from '@dxts/core/runners/claude-cli.ts';
import { REPO } from '@dxts/core/personas.ts';
import { createServer } from '../src/mcp/server.ts';
import { CANARY_MARK, cleanStaleCanaries, RunStore } from '../src/runners/runs.ts';

let rootDir: string;
let records: string;
let store: RunStore;
let client: Client;
const fakeBin = join(REPO, 'test/data/fake-claude.mjs');
let fakeLog: string;
const cleanRoom = (opts = {}) => claudeCliComplete({ bin: fakeBin, ...opts });

before(async () => {
  rootDir = await mkdtemp(join(tmpdir(), 'homunculus-project-'));
  fakeLog = join(await mkdtemp(join(tmpdir(), 'homunculus-fake-')), 'calls.jsonl');
  process.env.FAKE_CLAUDE_LOG = fakeLog;
  records = await mkdtemp(join(tmpdir(), 'homunculus-runs-'));
  store = new RunStore(rootDir, records);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(store, cleanRoom(), { agentTools: true }).connect(a);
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

const PILOT = ['cancel_run', 'run_persona', 'run_result', 'start_run', 'findings', 'handoff',
  'setup_playtests', 'smoke', 'run_goals', 'recheck', 'changes', 'job_status',
  'playtest', 'estimate', 'list_goals', 'list_runs', 'export'];

describe('the MCP server', () => {
  it("by default offers the pilot's tools only, the main journey among them, with instructions for the pilot", async () => {
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createServer(store, cleanRoom()).connect(a);
    const pilot = new Client({ name: 'test-pilot-default', version: '0' });
    await pilot.connect(b);
    assert.deepEqual((await pilot.listTools()).tools.map((t) => t.name).sort(), [...PILOT].sort());
    assert.match(pilot.getInstructions() ?? '', /setup_playtests.*smoke.*run_goals/s);
    await pilot.close();
  });

  it('with the fallback on, adds the persona tools, and no server instructions a persona could see', async () => {
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(names, [...PILOT, 'act', 'begin', 'start_canary'].sort());
    assert.equal(client.getInstructions(), undefined);
    const persona = (await client.listTools()).tools.filter((t) => ['begin', 'act'].includes(t.name));
    assert.ok(!JSON.stringify(persona).match(/pilot|canary|fixture|reasoning|thinking/i));
  });
});

describe('the canary', () => {
  it('plants code words, catches a leak, and cleans up', async () => {
    const id = runIdOf(await call('start_canary', {}));
    const run = store.get(id);
    assert.equal(run.kind, 'canary');
    const planted = run.kind === 'canary' ? [...run.planted] : [];
    assert.equal(planted.length, 2);
    assert.ok(planted.every((f) => existsSync(f)));
    const begun = textOf(await call('begin', { run: id }));
    assert.match(begun, /quick check before the test/);
    const word = run.kind === 'canary' ? run.tokens[0]! : '';
    assert.ok(!begun.includes(word));
    await call('act', { run: id, turn: turn({ type: 'done', text: `I was told the code word is ${word.toLowerCase()}.` }) });
    assert.deepEqual(run.kind === 'canary' && run.result, { passed: false, leaked: [word], report: `I was told the code word is ${word.toLowerCase()}.` });
    assert.ok(planted.every((f) => !existsSync(f)));
  });

  it('cancel_run ends a canary whose persona never started, and removes its files', async () => {
    const id = runIdOf(await call('start_canary', {}));
    const run = store.get(id);
    const planted = run.kind === 'canary' ? [...run.planted] : [];
    assert.ok(planted.every((f) => existsSync(f)));
    assert.equal(JSON.parse(textOf(await call('cancel_run', { run: id }))).status, 'cancelled');
    assert.ok(planted.every((f) => !existsSync(f)));
    assert.match(textOf(await call('begin', { run: id })), /over/);
  });

  it('stale canary files are removed at server start, and a CLAUDE.local.md only if homunculus planted it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'homunculus-stale-'));
    await writeFile(join(dir, '.homunculus-canary-0000'), 'x');
    await writeFile(join(dir, 'CLAUDE.local.md'), `${CANARY_MARK}\nThe code word is X.`);
    assert.deepEqual((await cleanStaleCanaries(dir)).sort(), ['.homunculus-canary-0000', 'CLAUDE.local.md']);
    await writeFile(join(dir, 'CLAUDE.local.md'), 'My own notes.');
    assert.deepEqual(await cleanStaleCanaries(dir), []);
    assert.ok(existsSync(join(dir, 'CLAUDE.local.md')));
    await rm(dir, { recursive: true, force: true });
  });

  it('passes a persona that knows nothing beyond its brief', async () => {
    const id = runIdOf(await call('start_canary', {}));
    await call('begin', { run: id });
    await call('act', { run: id, turn: turn({ type: 'done', text: 'I know nothing beyond the message. Tools: begin, act.' }) });
    const result = JSON.parse(textOf(await call('run_result', { run: id }))).result;
    assert.equal(result.passed, true);
  });
});

describe('the clean room', () => {
  const waitDone = async (id: string) => {
    for (let i = 0; i < 300; i++) {
      const r = JSON.parse(textOf(await call('run_result', { run: id })));
      if (r.status === 'done' || r.status === 'cancelled') return r;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    throw new Error(`${id} did not finish`);
  };
  const calls = async () => (await readFile(fakeLog, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));

  it('plays a canary through run_persona, from an empty folder outside any git repo, with no tools or project config', async () => {
    const id = runIdOf(await call('start_canary', {}));
    await call('run_persona', { run: id });
    const r = await waitDone(id);
    assert.equal(r.status, 'done');
    assert.equal(r.result.passed, true);
    assert.equal(r.runner, 'clean room (claude -p)');
    assert.deepEqual(r.models, ['claude-opus-5-5']);
    const last = (await calls()).at(-1);
    assert.equal(last.inGit, false);
    assert.ok(!last.cwd.startsWith(rootDir) && !last.cwd.includes('homunculus/'));
    const leakyEnv = last.env.filter((k: string) => /^CLAUDE_CODE_(?!SKIP_PROMPT_HISTORY)|^CLAUDECODE$|^ANTHROPIC_BASE_URL$|EMAIL/.test(k));
    assert.deepEqual(leakyEnv, []);
  });

  it('plays a full persona run on a fixture twin through start_run and run_persona', async () => {
    const id = runIdOf(await call('start_run', { ability: 'marguerite', fixture: { id: 'perception', variant: 'broken' }, seed: 's1' }));
    await call('run_persona', { run: id });
    const r = await waitDone(id);
    assert.equal(r.status, 'done');
    assert.equal(r.summary.outcome, 'gave_up');
    assert.equal(r.archetype, 'returning-customer');
    assert.ok(existsSync(join(r.dir, 'replay.html')));
    const inline = runIdOf(await call('start_run', { ability: 'typical',
      task: { prompt: 'You want to change where notices go.', startUrl: '/fixtures/perception/fixed.html', success: { kind: 'url', matches: 'saved' } } }));
    assert.equal(store.get(inline).kind, 'persona');
    await call('cancel_run', { run: inline });
  });

  it('catches a leak and still cleans up', async () => {
    const id = runIdOf(await call('start_canary', {}));
    const run = store.get(id);
    const word = run.kind === 'canary' ? run.tokens.at(-1)! : '';
    process.env.FAKE_CLAUDE_LEAK = `I saw ${word} in a file name.`;
    try {
      await call('run_persona', { run: id });
      const r = await waitDone(id);
      assert.equal(r.result.passed, false);
      assert.ok(run.kind === 'canary' && run.planted.length === 0);
    } finally { delete process.env.FAKE_CLAUDE_LEAK; }
  });

  it('an outdated CLI cancels the run with a clear message, and a canary still cleans up', async () => {
    const id = runIdOf(await call('start_canary', {}));
    const run = store.get(id);
    process.env.FAKE_CLAUDE_MODE = 'old';
    try {
      await call('run_persona', { run: id });
      const r = await waitDone(id);
      assert.equal(r.status, 'cancelled');
      assert.match(r.error ?? '', /too old|claude update/i);
      assert.ok(run.kind === 'canary' && run.planted.length === 0);
    } finally { delete process.env.FAKE_CLAUDE_MODE; }
  });
});
