// No server-side fallback: a refusal ends the run (tagged Harness). The meter can't see the account's balance, so also
// set a spend limit on the key's workspace.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { Complete } from './complete.ts';

export const DEFAULT_MODEL = 'claude-opus-5-5';

export class RefusalError extends Error {
  constructor(readonly category: string | null) { super(`the model declined (${category ?? 'no category'})`); }
}
export class BudgetError extends Error {}

// USD per million tokens, from published provider pricing. Anthropic cache writes use the 5-minute rate.
export const PRICES: Record<string, { input: number; output: number; cacheWrite: number; cacheRead: number }> = {
  // Anthropic
  'claude-opus-5-5': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  'claude-opus-4-6': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-sonnet-4-6': { input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.3 },
  'claude-sonnet-4-5': { input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.3 },
  'claude-haiku-4-5': { input: 1, output: 5, cacheWrite: 1.25, cacheRead: 0.1 },
  // OpenAI (cache reads assumed at a tenth of input; Gemini's at a quarter)
  'gpt-6.2-astra': { input: 8, output: 40, cacheWrite: 8, cacheRead: 0.8 },
  'gpt-6.2-sol': { input: 2, output: 10, cacheWrite: 2, cacheRead: 0.2 },
  'gpt-6.1-terra': { input: 1, output: 5, cacheWrite: 1, cacheRead: 0.1 },
  'gpt-6-luna': { input: 0.1, output: 0.5, cacheWrite: 0.1, cacheRead: 0.01 },
  'gpt-5': { input: 1.25, output: 10, cacheWrite: 1.25, cacheRead: 0.125 },
  'gpt-5-mini': { input: 0.25, output: 2, cacheWrite: 0.25, cacheRead: 0.025 },
  'gpt-4.1': { input: 2, output: 8, cacheWrite: 2, cacheRead: 0.5 },
  'gpt-4.1-mini': { input: 0.4, output: 1.6, cacheWrite: 0.4, cacheRead: 0.1 },
  'o4-mini': { input: 1.1, output: 4.4, cacheWrite: 1.1, cacheRead: 0.275 },
  // Google Gemini; 3.6 and 3.8 Flash at the rate from 1 Jan 2027, so a cap errs high
  'gemini-4-carbon': { input: 4, output: 20, cacheWrite: 4, cacheRead: 1 },
  'gemini-4-neon': { input: 3, output: 15, cacheWrite: 3, cacheRead: 0.75 },
  'gemini-4-hydrogen': { input: 1.5, output: 7.5, cacheWrite: 1.5, cacheRead: 0.375 },
  'gemini-3.8-flash': { input: 1.5, output: 7.5, cacheWrite: 1.5, cacheRead: 0.375 },
  'gemini-3.6-flash': { input: 1.5, output: 7.5, cacheWrite: 1.5, cacheRead: 0.375 },
  'gemini-3.1-pro-preview': { input: 2, output: 12, cacheWrite: 2, cacheRead: 0.5 },
  'gemini-2.5-pro': { input: 1.25, output: 10, cacheWrite: 1.25, cacheRead: 0.3125 },
  'gemini-2.5-flash': { input: 0.3, output: 2.5, cacheWrite: 0.3, cacheRead: 0.075 },
  'gemini-3-pro-preview': { input: 2, output: 12, cacheWrite: 2, cacheRead: 0.5 },
  'gemini-3-flash-preview': { input: 0.5, output: 3, cacheWrite: 0.5, cacheRead: 0.125 },
};

export interface Usage { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null }

export function costOf(model: string, u: Usage): number {
  const bare = model.includes('/') ? model.slice(model.indexOf('/') + 1).replace(/\./g, '-') : model;
  const p = PRICES[model] ?? PRICES[bare];
  if (!p) throw new Error(`no price for ${model}: add it to PRICES (or use OpenRouter where responses carry exact USD cost) before spending on it`);
  return (u.input_tokens * p.input + u.output_tokens * p.output + (u.cache_creation_input_tokens ?? 0) * p.cacheWrite + (u.cache_read_input_tokens ?? 0) * p.cacheRead) / 1e6;
}

export class ApiMeter {
  spent = 0;
  calls = 0;
  private largest = 0;
  private readonly before: number;
  constructor(readonly o: { runUsd: number; monthUsd?: number; ledger: string; now?: () => Date }) {
    if (!(o.runUsd > 0)) throw new Error('an API run needs a cap in dollars (DXTS_API_BUDGET_USD / HOMUNCULUS_API_BUDGET_USD)');
    this.before = o.monthUsd === undefined ? 0 : ApiMeter.monthSoFar(o.ledger, (o.now ?? (() => new Date()))());
  }
  static monthSoFar(ledger: string, now: Date): number {
    if (!existsSync(ledger)) return 0;
    const month = now.toISOString().slice(0, 7);
    return readFileSync(ledger, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => String(e.at).startsWith(month)).reduce((s, e) => s + Number(e.usd), 0);
  }
  /** Stop if the next call, at the largest cost so far (at least 10 cents), could pass a cap. */
  check(): void {
    const next = Math.max(this.largest, 0.1);
    if (this.spent + next > this.o.runUsd) throw new BudgetError(`stopped before passing the run's cap: $${this.spent.toFixed(2)} of $${this.o.runUsd} spent in ${this.calls} calls`);
    if (this.o.monthUsd !== undefined && this.before + this.spent + next > this.o.monthUsd) throw new BudgetError(`stopped before passing the month's cap: $${(this.before + this.spent).toFixed(2)} of $${this.o.monthUsd} spent this month`);
  }
  record(model: string, u: Usage): number {
    return this.recordUsd(model, costOf(model, u), u as unknown as Record<string, unknown>);
  }
  recordUsd(model: string, usd: number, extra: Record<string, unknown> = {}): number {
    this.spent += usd; this.calls++; this.largest = Math.max(this.largest, usd);
    mkdirSync(dirname(this.o.ledger), { recursive: true });
    appendFileSync(this.o.ledger, JSON.stringify({ at: (this.o.now ?? (() => new Date()))().toISOString(), model, ...extra, usd: Number(usd.toFixed(6)) }) + '\n');
    return usd;
  }
}

export function anthropicComplete(model = DEFAULT_MODEL, client: Pick<Anthropic, 'messages'> = new Anthropic(), o: { effort?: 'low' | 'medium' | 'high'; meter?: ApiMeter } = {}): Complete {
  return async ({ system, user, images = [], schema }) => {
    o.meter?.check();
    const content: Anthropic.ContentBlockParam[] = [
      ...images.map((data) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png' as const, data } })),
      { type: 'text', text: user },
    ];
    const response = await client.messages.parse({
      model,
      max_tokens: 16000,
      // cached: calls after the first pay a twentieth for the instructions
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content }],
      output_config: { effort: o.effort ?? 'medium', format: zodOutputFormat(schema) },
    });
    if (o.meter && response.usage) o.meter.record(model, response.usage as Usage);
    if (response.stop_reason === 'refusal') throw new RefusalError(response.stop_details?.category ?? null);
    if (response.parsed_output === null || response.parsed_output === undefined) throw new Error(`no parsed output (stop reason ${response.stop_reason})`);
    return { value: response.parsed_output as never, model: response.model };
  };
}
