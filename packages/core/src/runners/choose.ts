// Which model plays:
// - Clean-room CLIs (`claude`, `codex`, `gemini`) on the user's existing login;
// - First-class API presets (`anthropic`, `openai`, `gemini`, `openrouter`, `ollama`) behind one ApiMeter budget ledger;
// - Custom OpenAI-compatible endpoints (`DXTS_OPENAI_BASE_URL` / `HOMUNCULUS_OPENAI_BASE_URL`);
// - Experimental decision/hybrid runners (`decision`, `hybrid`).
// API keys use DXTS_* (or HOMUNCULUS_*), never bare ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY, which host
// coding agents would pick up and bill.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { REPO, RUNS } from '../personas.ts';
import { anthropicComplete, ApiMeter, DEFAULT_MODEL } from './anthropic.ts';
import { CLAUDE_BIN, claudeCliComplete } from './claude-cli.ts';
import { CODEX_BIN, codexCliComplete } from './codex-cli.ts';
import type { Complete } from './complete.ts';
import { DECISION_MODEL } from './decision-api.ts';
import { decisionPersona, openRouterAsk } from './decision-persona.ts';
import { GEMINI_BIN, geminiCliComplete } from './gemini-cli.ts';
import { openaiCompatibleComplete } from './openai.ts';

export const THINK_MODEL = 'claude-sonnet-5-5';

export type ApiProvider = 'anthropic' | 'openai' | 'gemini' | 'openrouter' | 'ollama';
export type CliRunner = 'claude' | 'codex' | 'gemini';

export interface ProviderPreset {
  provider: ApiProvider;
  baseUrl?: string;
  defaultModel?: string;
  keySuffix?: string;
  metered: boolean;
}

export const PROVIDER_PRESETS: Record<ApiProvider, ProviderPreset> = {
  anthropic: { provider: 'anthropic', defaultModel: DEFAULT_MODEL, keySuffix: 'ANTHROPIC_API_KEY', metered: true },
  openai: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-6.2-sol', keySuffix: 'OPENAI_API_KEY', metered: true },
  gemini: { provider: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', defaultModel: 'gemini-4-neon', keySuffix: 'GEMINI_API_KEY', metered: true },
  openrouter: { provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', defaultModel: 'anthropic/claude-sonnet-5.5', keySuffix: 'OPENROUTER_API_KEY', metered: true },
  ollama: { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', metered: false },
};

/** Reads DXTS_<suffix> with fallback to HOMUNCULUS_<suffix>. */
export function dxtsVar(env: NodeJS.ProcessEnv, suffix: string): string | undefined {
  return env[`DXTS_${suffix}`] || env[`HOMUNCULUS_${suffix}`] || undefined;
}

/** Only DXTS_ and HOMUNCULUS_ keys from .env.local; values already in the environment win. */
export function envLocal(env: NodeJS.ProcessEnv = process.env, file?: string): NodeJS.ProcessEnv {
  file ??= [join(process.cwd(), '.env.local'), join(REPO, '.env.local')].find((f) => existsSync(f));
  if (!file || !existsSync(file)) return env;
  const local: Record<string, string> = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*((?:DXTS|HOMUNCULUS)_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) local[m[1]!] = m[2]!.replace(/^(['"])(.*)\1$/, '$2');
  }
  return { ...local, ...env };
}

export function openaiKey(env: NodeJS.ProcessEnv): string | undefined {
  const direct = dxtsVar(env, 'OPENAI_API_KEY');
  if (direct) return direct;
  let host = '';
  try { host = new URL(dxtsVar(env, 'OPENAI_BASE_URL') ?? '').hostname; } catch {}
  return host === 'openrouter.ai' ? dxtsVar(env, 'OPENROUTER_API_KEY') : undefined;
}

function hasCli(bin: string): boolean {
  try { execFileSync('/bin/sh', ['-c', `command -v "${bin}"`], { stdio: 'pipe' }); return true; } catch { return false; }
}

function makeMeter(env: NodeJS.ProcessEnv): ApiMeter {
  const meter = new ApiMeter({
    runUsd: Number(dxtsVar(env, 'API_BUDGET_USD')),
    ...(dxtsVar(env, 'API_MONTHLY_USD') ? { monthUsd: Number(dxtsVar(env, 'API_MONTHLY_USD')) } : {}),
    ledger: join(RUNS, 'api-ledger.jsonl'),
  });
  process.once('exit', () => {
    if (meter.calls > 0) console.error(`API: ${meter.calls} calls, $${meter.spent.toFixed(2)} (ledger: runs/api-ledger.jsonl)`);
  });
  return meter;
}

function resolveApiProvider(runner: string | undefined, providerEnv: string | undefined): ApiProvider | undefined {
  if (runner === 'anthropic' || runner === 'openai' || runner === 'openrouter' || runner === 'ollama') return runner;
  if (runner === 'gemini-api') return 'gemini';
  if (runner === 'api') {
    const p = (providerEnv ?? 'anthropic') as ApiProvider;
    if (!(p in PROVIDER_PRESETS)) throw new Error(`DXTS_PROVIDER must be anthropic, openai, gemini, openrouter or ollama, not "${p}"`);
    return p;
  }
  return undefined;
}

export function defaultComplete(given: NodeJS.ProcessEnv = process.env, localFile?: string): Complete {
  const env = envLocal(given, localFile);
  const effort = dxtsVar(env, 'EFFORT');
  if (effort !== undefined && !['low', 'medium', 'high'].includes(effort)) {
    throw new Error(`DXTS_EFFORT / HOMUNCULUS_EFFORT must be low, medium or high, not "${effort}"`);
  }
  const typedEffort = effort as 'low' | 'medium' | 'high' | undefined;
  const model = dxtsVar(env, 'MODEL');
  const baseUrl = dxtsVar(env, 'OPENAI_BASE_URL');

  if (baseUrl) {
    if (!model) {
      const which = env.DXTS_OPENAI_BASE_URL ? 'DXTS_OPENAI_BASE_URL needs DXTS_MODEL' : 'HOMUNCULUS_OPENAI_BASE_URL needs HOMUNCULUS_MODEL';
      throw new Error(`${which}: the exact model id to record`);
    }
    const apiKey = openaiKey(env);
    const meter = dxtsVar(env, 'API_BUDGET_USD') ? makeMeter(env) : undefined;
    return openaiCompatibleComplete({ baseUrl, model, ...(apiKey ? { apiKey } : {}), ...(typedEffort ? { effort: typedEffort } : {}), ...(meter ? { meter } : {}) });
  }

  const runner = dxtsVar(env, 'RUNNER');

  if (runner === 'decision' || runner === 'hybrid') {
    const orKey = dxtsVar(env, 'OPENROUTER_API_KEY');
    if (!orKey) throw new Error(`RUNNER=${runner} needs DXTS_OPENROUTER_API_KEY / HOMUNCULUS_OPENROUTER_API_KEY (in .env.local)`);
    const thinkModel = dxtsVar(env, 'THINK_MODEL') ?? THINK_MODEL;
    const writer = defaultComplete({ ...given, DXTS_RUNNER: '', HOMUNCULUS_RUNNER: '', DXTS_MODEL: thinkModel, HOMUNCULUS_MODEL: thinkModel }, localFile);
    const write = async (situation: string, field: string) => (await writer({
      system: 'You play one person using a website. Write only the text they type into the field named, as they would type it: no quotes, no explanation.',
      user: `${situation}\n\nThey are about to type into ${field}. What do they type?`, schema: z.object({ text: z.string() }) })).value.text;
    const decModel = dxtsVar(env, 'DECISION_MODEL') ?? DECISION_MODEL;
    const persona = decisionPersona({ ask: openRouterAsk({ apiKey: orKey, model: decModel }), write,
      ...(runner === 'hybrid' ? { think: writer } : {}) });
    process.once('exit', () => {
      const s = (persona as unknown as { spent: () => { cost: number; turns: number; written: number; thought: number; why: Record<string, number> } }).spent();
      if (!s.turns) return;
      const why = Object.entries(s.why).map(([k, n]) => `${n} ${k}`).join(', ');
      console.error(`Decision model: ${s.turns - s.thought} turns, $${s.cost.toFixed(4)}; ${s.thought ? `${s.thought} of ${s.turns} turns thought through by the language model (${why}); ` : ''}${s.written} entries written by the language model`);
    });
    return persona;
  }

  const apiProvider = resolveApiProvider(runner, dxtsVar(env, 'PROVIDER'));
  if (apiProvider) {
    const preset = PROVIDER_PRESETS[apiProvider];
    const apiKey = preset.keySuffix ? dxtsVar(env, preset.keySuffix) : undefined;
    if (preset.keySuffix && !apiKey) {
      throw new Error(`API provider "${apiProvider}" needs DXTS_${preset.keySuffix} / HOMUNCULUS_${preset.keySuffix} (in .env.local)`);
    }
    const meter = preset.metered ? makeMeter(env) : (dxtsVar(env, 'API_BUDGET_USD') ? makeMeter(env) : undefined);
    const chosenModel = model ?? preset.defaultModel;
    if (!chosenModel) throw new Error(`API provider "${apiProvider}" needs DXTS_MODEL (for example qwen2.5vl:7b)`);
    if (apiProvider === 'anthropic') {
      return anthropicComplete(chosenModel, new Anthropic({ apiKey }), { ...(typedEffort ? { effort: typedEffort } : {}), ...(meter ? { meter } : {}) });
    }
    const endpoint = apiProvider === 'ollama' ? (dxtsVar(env, 'OLLAMA_BASE_URL') ?? preset.baseUrl!) : preset.baseUrl!;
    return openaiCompatibleComplete({
      baseUrl: endpoint,
      model: chosenModel,
      ...(apiKey ? { apiKey } : {}),
      ...(typedEffort && apiProvider !== 'ollama' ? { effort: typedEffort } : {}),
      ...(meter ? { meter } : {}),
    });
  }

  if (runner === 'codex') {
    return codexCliComplete({ ...(model ? { model } : {}), ...(typedEffort ? { effort: typedEffort } : {}) });
  }
  if (runner === 'gemini') {
    return geminiCliComplete({ ...(model ? { model } : {}), ...(typedEffort ? { effort: typedEffort } : {}) });
  }
  if (runner && runner !== 'claude' && runner !== 'cleanroom') {
    throw new Error(`unknown runner "${runner}": choose claude, codex, gemini, api, anthropic, openai, gemini-api, openrouter, ollama, decision or hybrid`);
  }

  // When no runner is explicitly requested, prefer claude if installed, else auto-detect codex or gemini CLI.
  if (!runner && !hasCli(CLAUDE_BIN)) {
    if (hasCli(CODEX_BIN)) return codexCliComplete({ ...(model ? { model } : {}), ...(typedEffort ? { effort: typedEffort } : {}) });
    if (hasCli(GEMINI_BIN)) return geminiCliComplete({ ...(model ? { model } : {}), ...(typedEffort ? { effort: typedEffort } : {}) });
  }

  return claudeCliComplete({ ...(model ? { model } : {}), ...(typedEffort ? { effort: typedEffort } : {}) });
}
