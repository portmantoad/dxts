// What a goals batch will cost before it runs.
// A persona action takes about 8.5 s in the clean room and 4.6 s through the API.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BACKSTOP } from '../director/persona-run.ts';
import { listGoals } from './goals-list.ts';

export interface Estimate {
  runs: number;
  calls: { likely: number; high: number; most: number };   // median, 90th percentile, the backstop
  minutes: { likely: number; high: number };
  usd?: { likely: number; high: number };
  basis: string;
}

const quantile = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]!; };

export function pastPace(runs: string): { median: number; p90: number; rows: number } {
  const rows: number[] = [];
  if (existsSync(runs)) for (const f of readdirSync(runs).filter((x) => /^goals-.*\.json$/.test(x))) {
    try { for (const r of (JSON.parse(readFileSync(join(runs, f), 'utf8')).rows ?? []) as { actions?: number; target?: number }[]) if (r.target && r.actions) rows.push(r.actions / r.target); } catch {}
  }
  return rows.length >= 20 ? { median: quantile(rows, 0.5), p90: quantile(rows, 0.9), rows: rows.length } : { median: 1, p90: 1.9, rows: 0 };
}

// USD per call: the ledger's API mean, else Opus 5.5's at low effort
export function pricePerCall(runs: string): number {
  const ledger = join(runs, 'api-ledger.jsonl');
  if (!existsSync(ledger)) return 0.011;
  const usd = readFileSync(ledger, 'utf8').split('\n').filter(Boolean).map((l) => { try { return Number(JSON.parse(l).usd); } catch { return NaN; } }).filter((x) => x > 0);
  return usd.length >= 20 ? usd.reduce((a, b) => a + b, 0) / usd.length : 0.011;
}

export function estimate(o: { targets: number[]; profiles: number; seeds: number; api: boolean; runs: string }): Estimate {
  const pace = pastPace(o.runs), perRun = o.profiles * o.seeds;
  const sum = o.targets.reduce((a, b) => a + b, 0) * perRun;
  const calls = { likely: Math.round(sum * pace.median), high: Math.round(sum * pace.p90), most: sum * BACKSTOP };
  const s = o.api ? 4.6 : 8.5;
  const usd = o.api ? pricePerCall(o.runs) : 0;
  return {
    runs: o.targets.length * perRun, calls,
    minutes: { likely: Math.round((calls.likely * s) / 60), high: Math.round((calls.high * s) / 60) },
    ...(o.api ? { usd: { likely: Number((calls.likely * usd).toFixed(2)), high: Number((calls.high * usd).toFixed(2)) } } : {}),
    basis: `${pace.rows ? `the pace of ${pace.rows} past runs` : "the pace measured on homunculus's own runs"}; ${o.api ? `$${usd.toFixed(4)} and 4.6 s a call through the API` : 'about 8.5 s a call in the clean room, on your Claude plan\'s usage'}`,
  };
}

export function estimateText(e: Estimate): string {
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`;
  return [`${n(e.runs, 'run')}, about ${n(e.calls.likely, 'model call')} (up to ${e.calls.high} if they go slowly; at most ${e.calls.most}, every run's backstop).`,
    `About ${n(Math.max(1, e.minutes.likely), 'minute')}, up to ${Math.max(1, e.minutes.high)}${e.usd ? `; about $${e.usd.likely.toFixed(2)}, up to $${e.usd.high.toFixed(2)}` : ''}.`,
    `From ${e.basis}.`].join('\n');
}

export async function estimateBatch(dir: string, o: { only?: string[]; abilities?: string[]; seeds?: number; runs: string }): Promise<string> {
  const goals = (await listGoals(dir)).goals.filter((g) => g.ready && (!o.only?.length || o.only.includes(g.id)));
  if (!goals.length) return `No goal in ${dir} is ready to run: homunc goals ${dir} --list says why.`;
  return estimateText(estimate({ targets: goals.map((g) => g.maxActions || 10), profiles: (o.abilities ?? ['typical']).length, seeds: o.seeds ?? 2,
    api: ['api', 'anthropic', 'openai', 'gemini', 'openrouter'].includes(process.env.DXTS_RUNNER ?? process.env.HOMUNCULUS_RUNNER ?? ''), runs: o.runs }));
}
