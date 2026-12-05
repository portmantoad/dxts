// The numbers beside a change, counted from batches' results, with whether the gap is more than chance would make.
// A gap whose chance is 20 % or more is within chance, whichever way it goes.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathIn, type ChangesSpec, type NumberSpec } from './spec.ts';

export interface Row { ability: string; goal: string; outcome: string }
export interface Shown { was: string; now: string; note?: string }

export function resultRows(paths: string[]): Row[] {
  return paths.flatMap((p) => {
    if (!existsSync(p)) throw new Error(`no results at ${p}`);
    const files = statSync(p).isDirectory() ? readdirSync(p).filter((f) => /^goals-.*\.json$/.test(f)).map((f) => join(p, f)) : [p];
    return files.flatMap((f) => (JSON.parse(readFileSync(f, 'utf8')).rows ?? []) as Row[]);
  });
}

function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// Share of 20,000 draws from the pooled rate whose gap is at least the one seen.
export function chanceOfGap(bOk: number, bN: number, aOk: number, aN: number, draws = 20_000): number {
  if (!bN || !aN) return 1;
  const p = (bOk + aOk) / (bN + aN), seen = Math.abs(aOk / aN - bOk / bN) - 1e-9, r = rng(7);
  let n = 0;
  for (let i = 0; i < draws; i++) {
    let b = 0, a = 0;
    for (let j = 0; j < bN; j++) b += r() < p ? 1 : 0;
    for (let j = 0; j < aN; j++) a += r() < p ? 1 : 0;
    if (Math.abs(a / aN - b / bN) >= seen) n++;
  }
  return n / draws;
}

export const WITHIN_CHANCE = 0.2;

export function showNumber(spec: ChangesSpec, n: NumberSpec): Shown {
  if (!n.runs) return { was: n.label ? `${n.label}, ${n.was}` : n.was!, now: n.now! };
  const list = (x: string | string[]) => (Array.isArray(x) ? x : [x]).map((p) => pathIn(spec, p));
  const goal = n.runs.goal ? new RegExp(n.runs.goal) : null;
  const keep = (r: Row) => (!n.runs!.ability || r.ability === n.runs!.ability) && (!goal || goal.test(r.goal));
  const tally = (rs: Row[]) => { const k = rs.filter(keep); return { ok: k.filter((r) => r.outcome === 'success').length, n: k.length }; };
  const b = tally(resultRows(list(n.runs.before))), a = tally(resultRows(list(n.runs.after)));
  if (!b.n || !a.n) throw new Error(`${n.label ?? 'a number'}: no runs match (${b.n} before, ${a.n} after)`);
  const chance = chanceOfGap(b.ok, b.n, a.ok, a.n);
  const note = chance >= WITHIN_CHANCE ? 'within chance' : a.ok / a.n < b.ok / b.n ? 'fewer' : undefined;
  return { was: `${n.label ? `${n.label}, ` : ''}${b.ok}/${b.n}`, now: `${a.ok}/${a.n}`, ...(note ? { note } : {}) };
}
