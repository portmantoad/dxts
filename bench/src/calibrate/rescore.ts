// Re-scores persistence runs under other Patience constants, at no cost in calls. Choices are taken as fixed: exact up
// to the quit point, approximate after it (a budgeted persona would turn flustered sooner). Damage before the first
// turn is left out.
import { DAMAGE, type DamageEvent } from '@dxts/core/patience.ts';
import { NECESSITY, type Necessity } from '@dxts/core/types.ts';
import type { PersonaRunRecord } from '@dxts/homunc/runners/runs.ts';

export interface Constants {
  damage: Record<keyof typeof DAMAGE, number>;
  secondsPerPatience: number;
  necessity: Record<Necessity, number>;
}

export interface Profile { patience: number; secondsPerPatience: number; errorMultiplier: number; timePressure: number }

export function defaults(p: Profile): Constants {
  return { damage: { ...DAMAGE }, secondsPerPatience: p.secondsPerPatience, necessity: { ...NECESSITY } };
}

export function spentByTurn(run: PersonaRunRecord, c: Constants, p: Profile): Map<number, number> {
  const out = new Map<number, number>();
  let friction = 0;
  for (const t of run.personaTurns ?? []) {
    for (const d of t.damage ?? []) {
      const e = d.event as DamageEvent;
      if (e === 'time') continue;
      if (e === 'wait' || e === 'recovery') { friction += d.points; continue; }
      const base = c.damage[e as keyof typeof DAMAGE];
      friction += e === 'error' || e === 'input_lost' ? Math.ceil(base * p.errorMultiplier) : base;
    }
    const time = Math.floor((t.clockAtEnd * p.timePressure) / c.secondsPerPatience);
    out.set(t.n, friction + time);
  }
  return out;
}

export function quitPoints(run: PersonaRunRecord, c: Constants, p: Profile): Record<Necessity, number | null> {
  const spent = [...spentByTurn(run, c, p).entries()];
  const out = {} as Record<Necessity, number | null>;
  for (const need of Object.keys(NECESSITY) as Necessity[]) {
    const budget = Math.round(p.patience * c.necessity[need]);
    out[need] = spent.find(([, s]) => s >= budget)?.[0] ?? null;
  }
  return out;
}

export function finishes(run: PersonaRunRecord, c: Constants, p: Profile): boolean {
  const success = run.summary?.successTurn ?? null;
  if (success === null) return false;
  const quit = quitPoints(run, c, p)[run.task.necessity ?? 'want'];
  return quit === null || quit > success;
}

// The broken twin is caught when it fails in most seeds, or reaches the goal at twice the fixed twin's median time or
// Patience spent.
export interface GateRow { fixture: string; broken: { finished: number; of: number; costly: number }; fixed: { finished: number; of: number }; caught: boolean; fixedPasses: boolean }

export const COST_RATIO = 2;

export function gate(runs: PersonaRunRecord[], c: Constants, p: Profile): GateRow[] {
  const twin = (r: PersonaRunRecord) => /^fixture-(.+)-(broken|fixed)$/.exec(r.task.id);
  const median = (xs: number[]) => { const v = [...xs].sort((a, b) => a - b); return v.length ? (v[(v.length - 1) >> 1]! + v[v.length >> 1]!) / 2 : NaN; };
  const cost = (r: PersonaRunRecord) => {
    const n = r.summary!.successTurn!, t = (r.personaTurns ?? []).find((x) => x.n === n);
    return { seconds: t?.clockAtEnd ?? NaN, spent: Math.max(1, spentByTurn(r, c, p).get(n) ?? 0) };
  };
  const rows: GateRow[] = [];
  for (const fixture of [...new Set(runs.map((r) => twin(r)?.[1]).filter((x): x is string => !!x))]) {
    const of = (v: string) => runs.filter((r) => { const m = twin(r); return m?.[1] === fixture && m[2] === v; });
    const broken = of('broken'), fixed = of('fixed');
    const fixedDone = fixed.filter((r) => finishes(r, c, p));
    const base = { seconds: median(fixedDone.map((r) => cost(r).seconds)), spent: median(fixedDone.map((r) => cost(r).spent)) };
    const brokenDone = broken.filter((r) => finishes(r, c, p));
    const costly = brokenDone.filter((r) => { const x = cost(r); return x.seconds >= COST_RATIO * base.seconds || x.spent >= COST_RATIO * base.spent; }).length;
    const caughtSeeds = broken.length - brokenDone.length + costly;
    rows.push({ fixture, broken: { finished: brokenDone.length, of: broken.length, costly }, fixed: { finished: fixedDone.length, of: fixed.length },
      caught: caughtSeeds * 2 > broken.length, fixedPasses: fixedDone.length * 2 > fixed.length });
  }
  return rows;
}

export function variations(p: Profile): [string, Constants][] {
  const d = defaults(p);
  const out: [string, Constants][] = [['default', d]];
  for (const [e, values] of [['input_lost', [3, 5]], ['dead_end', [2, 4]], ['error', [1, 3]], ['expectation_unmet', [0, 2]],
    ['fruitless_look', [0, 2]], ['backtrack', [0, 2]], ['dead_click', [0, 2]]] as [keyof typeof DAMAGE, number[]][]) {
    for (const v of values) out.push([`${e} ${DAMAGE[e]} → ${v}`, { ...d, damage: { ...d.damage, [e]: v } }]);
  }
  for (const s of [p.secondsPerPatience / 2, p.secondsPerPatience * 2]) out.push([`a point per ${p.secondsPerPatience} s → ${s} s`, { ...d, secondsPerPatience: s }]);
  for (const [need, values] of [['must', [1.25, 2]], ['want', [0.75, 1.25]]] as [Necessity, number[]][]) {
    for (const v of values) out.push([`${need} ×${NECESSITY[need]} → ×${v}`, { ...d, necessity: { ...d.necessity, [need]: v } }]);
  }
  return out;
}
