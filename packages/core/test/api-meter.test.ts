import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { z } from 'zod';
import { anthropicComplete, ApiMeter, BudgetError, costOf } from '@dxts/core/runners/anthropic.ts';
import { defaultComplete, envLocal } from '@dxts/core/runners/choose.ts';

const usage = { input_tokens: 5000, output_tokens: 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 2000 };
const stub = (seen: unknown[] = []) => ({ messages: { parse: async (req: unknown) => { seen.push(req); return { stop_reason: 'end_turn', parsed_output: { a: 1 }, model: 'claude-opus-5-5', usage }; } } }) as never;

it("prices a call by Opus 5.5's rates", () => {
  // 5000 × $4 + 500 × $20 + 2000 × $0.20, per million
  assert.equal(Number(costOf('claude-opus-5-5', usage).toFixed(6)), 0.0304);
  assert.throws(() => costOf('claude-unknown', usage), /no price/);
});

it('logs every call to the ledger and stops before a call could pass the run cap', async () => {
  const ledger = join(mkdtempSync(join(tmpdir(), 'meter-')), 'ledger.jsonl');
  const meter = new ApiMeter({ runUsd: 0.25, ledger });
  const seen: any[] = [];
  const complete = anthropicComplete('claude-opus-5-5', stub(seen), { effort: 'low', meter });
  let calls = 0;
  await assert.rejects(async () => { for (;;) { await complete({ system: 'rules', user: 'go', schema: z.object({ a: z.number() }) }); calls++; } }, BudgetError);
  assert.ok(meter.spent <= 0.25, String(meter.spent));
  assert.equal(readFileSync(ledger, 'utf8').trim().split('\n').length, calls);
  assert.equal(seen[0].system[0].cache_control.type, 'ephemeral');
  assert.equal(seen[0].output_config.effort, 'low');
});

it("counts the month's spending from the ledger", () => {
  const ledger = join(mkdtempSync(join(tmpdir(), 'meter-')), 'ledger.jsonl');
  writeFileSync(ledger, [{ at: '2026-10-02T10:00:00Z', usd: 4 }, { at: '2026-09-30T10:00:00Z', usd: 50 }].map((e) => JSON.stringify(e)).join('\n') + '\n');
  const meter = new ApiMeter({ runUsd: 10, monthUsd: 4.05, ledger, now: () => new Date('2026-10-18T12:00:00Z') });
  assert.throws(() => meter.check(), /month's cap/);
});

it('refuses an API run without a key or a cap, and reads only HOMUNCULUS_ keys from .env.local', () => {
  // not the repo's own .env.local, which may hold a real key
  const none = join(mkdtempSync(join(tmpdir(), 'env-')), 'absent');
  assert.throws(() => defaultComplete({ HOMUNCULUS_RUNNER: 'api', ANTHROPIC_API_KEY: 'sk-not-this-one' }, none), /HOMUNCULUS_ANTHROPIC_API_KEY/);
  assert.throws(() => defaultComplete({ HOMUNCULUS_RUNNER: 'api', HOMUNCULUS_ANTHROPIC_API_KEY: 'sk-test' }, none), /cap in dollars/);
  const file = join(mkdtempSync(join(tmpdir(), 'env-')), '.env.local');
  writeFileSync(file, 'HOMUNCULUS_API_BUDGET_USD=5\nANTHROPIC_API_KEY=sk-ignored\nHOMUNCULUS_ANTHROPIC_API_KEY="sk-test"\n');
  const env = envLocal({ HOMUNCULUS_API_BUDGET_USD: '2' }, file);
  assert.equal(env.HOMUNCULUS_API_BUDGET_USD, '2');
  assert.equal(env.HOMUNCULUS_ANTHROPIC_API_KEY, 'sk-test');
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
});
