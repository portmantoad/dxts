import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import { z } from 'zod';
import { ApiMeter, BudgetError, costOf } from '@dxts/core/runners/anthropic.ts';
import { defaultComplete, dxtsVar, envLocal, PROVIDER_PRESETS } from '@dxts/core/runners/choose.ts';
import { codexCleanEnv, codexCliComplete } from '@dxts/core/runners/codex-cli.ts';
import { geminiCleanEnv, geminiCliComplete } from '@dxts/core/runners/gemini-cli.ts';
import { openaiCompatibleComplete } from '@dxts/core/runners/openai.ts';

const Choice = z.object({ pick: z.string(), score: z.number() });

let server: Server;
let base: string;
let requests: { url: string; auth?: string; body: Record<string, unknown> }[] = [];
let mockUsage: Record<string, unknown> = { prompt_tokens: 4000, completion_tokens: 500 };

before(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      requests.push({ url: req.url!, auth: req.headers.authorization, body: JSON.parse(raw) });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        model: JSON.parse(raw).model,
        usage: mockUsage,
        choices: [{ message: { content: '{"pick":"ok","score":1}' }, finish_reason: 'stop' }],
      }));
    });
  });
  await new Promise<void>((ok) => server.listen(0, ok));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
});
after(() => server?.close());

it('envLocal reads DXTS_ and HOMUNCULUS_ keys while ignoring bare provider keys, and DXTS_ wins', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dxts-env-'));
  const file = join(dir, '.env.local');
  writeFileSync(file, [
    'DXTS_RUNNER=openai',
    'HOMUNCULUS_RUNNER=claude',
    'DXTS_OPENAI_API_KEY="sk-dxts"',
    'OPENAI_API_KEY=sk-host-agent-do-not-read',
    'GEMINI_API_KEY=ai-host-agent-do-not-read',
  ].join('\n'));
  const env = envLocal({}, file);
  assert.equal(dxtsVar(env, 'RUNNER'), 'openai');
  assert.equal(dxtsVar(env, 'OPENAI_API_KEY'), 'sk-dxts');
  assert.equal(env.OPENAI_API_KEY, undefined);
  assert.equal(env.GEMINI_API_KEY, undefined);
});

it('prices OpenAI and Gemini models and enforces ApiMeter caps on OpenAI-compatible and OpenRouter calls', async () => {
  assert.ok(costOf('gpt-5', { input_tokens: 1_000_000, output_tokens: 100_000 }) > 2.2);
  assert.ok(costOf('gemini-2.5-pro', { input_tokens: 1_000_000, output_tokens: 100_000 }) > 2.2);

  const ledger = join(mkdtempSync(join(tmpdir(), 'dxts-meter-')), 'ledger.jsonl');
  const meter = new ApiMeter({ runUsd: 0.15, ledger });
  requests = [];
  mockUsage = { prompt_tokens: 20_000, completion_tokens: 5_000, prompt_tokens_details: { cached_tokens: 4_000 } };
  const complete = openaiCompatibleComplete({ baseUrl: base, model: 'gpt-5', apiKey: 'sk-1', effort: 'high', meter });
  const r = await complete({ system: 's', user: 'u', schema: Choice });
  assert.equal(r.value.pick, 'ok');
  assert.equal(requests[0]!.body.reasoning_effort, 'high');
  assert.equal(meter.calls, 1);
  assert.ok(meter.spent > 0.05 && meter.spent < 0.10);
  // Next call would risk exceeding the $0.15 cap (10c floor)
  await assert.rejects(() => complete({ system: 's', user: 'u', schema: Choice }), BudgetError);

  // OpenRouter direct USD cost field
  const orMeter = new ApiMeter({ runUsd: 1, ledger });
  mockUsage = { prompt_tokens: 100, completion_tokens: 50, cost: 0.0425 };
  const orComplete = openaiCompatibleComplete({ baseUrl: base, model: 'meta-llama/llama-4-maverick', apiKey: 'or-1', meter: orMeter });
  await orComplete({ system: 's', user: 'u', schema: Choice });
  assert.equal(Number(orMeter.spent.toFixed(4)), 0.0425);
});

it('validates provider presets for openai, gemini, openrouter, and ollama', async () => {
  const none = join(mkdtempSync(join(tmpdir(), 'dxts-none-')), 'absent');
  assert.equal(Object.keys(PROVIDER_PRESETS).sort().join(','), 'anthropic,gemini,ollama,openai,openrouter');
  assert.throws(() => defaultComplete({ DXTS_RUNNER: 'openai' }, none), /DXTS_OPENAI_API_KEY/);
  assert.throws(() => defaultComplete({ DXTS_RUNNER: 'openai', DXTS_OPENAI_API_KEY: 'sk-1' }, none), /cap in dollars/);
  assert.throws(() => defaultComplete({ DXTS_RUNNER: 'api', DXTS_PROVIDER: 'gemini' }, none), /DXTS_GEMINI_API_KEY/);
  assert.throws(() => defaultComplete({ DXTS_RUNNER: 'openrouter' }, none), /DXTS_OPENROUTER_API_KEY/);
  assert.throws(() => defaultComplete({ DXTS_RUNNER: 'ollama' }, none), /DXTS_MODEL/);

  requests = [];
  mockUsage = { prompt_tokens: 10, completion_tokens: 5 };
  const ollama = defaultComplete({ DXTS_RUNNER: 'ollama', DXTS_OLLAMA_BASE_URL: base, DXTS_MODEL: 'qwen2.5vl:7b', DXTS_EFFORT: 'low' }, none);
  const res = await ollama({ system: 'sys', user: 'hi', schema: Choice });
  assert.equal(res.model, 'qwen2.5vl:7b');
  assert.equal(requests[0]!.body.reasoning_effort, undefined, 'ollama omits reasoning_effort');
});

it('runs codexCliComplete in an isolated temp room with schema, image file, stripped identity, and cleanup', async () => {
  const env = codexCleanEnv({ PATH: '/bin', OPENAI_API_KEY: 'sk-oai', CODEX_USER_EMAIL: 'me@secret.example', CLAUDE_CODE_USER_EMAIL: 'me@secret.example' });
  assert.equal(env.OPENAI_API_KEY, 'sk-oai');
  assert.equal(env.CODEX_USER_EMAIL, undefined);
  assert.equal(env.CLAUDE_CODE_USER_EMAIL, undefined);

  const tmp = mkdtempSync(join(tmpdir(), 'fake-codex-'));
  const logFile = join(tmp, 'codex-call.json');
  const fakeCodex = join(tmp, 'codex');
  writeFileSync(fakeCodex, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const outIdx = args.indexOf('-o');
const schemaIdx = args.indexOf('--output-schema');
const imgIdx = args.indexOf('-i');
let stdin = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (stdin += c));
process.stdin.on('end', () => {
  fs.writeFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({
    cwd: process.cwd(),
    args,
    hasSchema: fs.existsSync(args[schemaIdx + 1]),
    hasImage: imgIdx >= 0 ? fs.existsSync(args[imgIdx + 1]) : false,
    filesInRoom: fs.readdirSync(process.cwd()).sort(),
    stdin,
  }));
  fs.writeFileSync(args[outIdx + 1], JSON.stringify({ pick: 'codex-picked', score: 0.9 }));
});
`, { mode: 0o755 });

  process.env.FAKE_CODEX_LOG = logFile;
  try {
    const complete = codexCliComplete({ bin: fakeCodex, model: 'gpt-5', effort: 'low' });
    const out = await complete({ system: 'Play typical.', user: 'Click Sign up', images: ['iVBORw0KGgo='], schema: Choice });
    assert.deepEqual(out, { value: { pick: 'codex-picked', score: 0.9 }, model: 'gpt-5' });
    const recorded = JSON.parse(readFileSync(logFile, 'utf8'));
    assert.ok(recorded.args.includes('--ephemeral') && recorded.args.includes('--skip-git-repo-check'));
    assert.ok(recorded.hasSchema && recorded.hasImage);
    assert.ok(!existsSync(recorded.cwd), 'roomDir is deleted after turn');
  } finally {
    delete process.env.FAKE_CODEX_LOG;
  }
});

it('runs geminiCliComplete in an isolated temp room with JSON envelope parsing, image attachment, and cleanup', async () => {
  const env = geminiCleanEnv({ PATH: '/bin', GEMINI_API_KEY: 'gm-1', GEMINI_USER_EMAIL: 'me@secret.example' });
  assert.equal(env.GEMINI_API_KEY, 'gm-1');
  assert.equal(env.GEMINI_USER_EMAIL, undefined);

  const tmp = mkdtempSync(join(tmpdir(), 'fake-gemini-'));
  const logFile = join(tmp, 'gemini-call.json');
  const fakeGemini = join(tmp, 'gemini');
  writeFileSync(fakeGemini, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
let stdin = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (stdin += c));
process.stdin.on('end', () => {
  fs.writeFileSync(process.env.FAKE_GEMINI_LOG, JSON.stringify({
    cwd: process.cwd(),
    args,
    filesInRoom: fs.readdirSync(process.cwd()).sort(),
    stdin,
  }));
  process.stdout.write(JSON.stringify({ response: '~~~json\\n{"pick":"gemini-picked","score":0.8}\\n~~~'.replace(/~~~/g, '\`\`\`'), error: null }));
});
`, { mode: 0o755 });

  process.env.FAKE_GEMINI_LOG = logFile;
  try {
    const complete = geminiCliComplete({ bin: fakeGemini, model: 'gemini-2.5-pro' });
    const out = await complete({ system: 'Play typical.', user: 'Find pricing', images: ['iVBORw0KGgo='], schema: Choice });
    assert.deepEqual(out, { value: { pick: 'gemini-picked', score: 0.8 }, model: 'gemini-2.5-pro' });
    const recorded = JSON.parse(readFileSync(logFile, 'utf8'));
    assert.deepEqual(recorded.filesInRoom, ['img-0.png']);
    assert.match(recorded.args[recorded.args.indexOf('-p') + 1], /@img-0\.png/);
    assert.ok(!existsSync(recorded.cwd), 'roomDir is deleted after turn');
  } finally {
    delete process.env.FAKE_GEMINI_LOG;
  }
});
