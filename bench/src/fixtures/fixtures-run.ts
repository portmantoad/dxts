// `homunculus fixtures`: every ability profile and the baseline against both twins of every fixture, then fixture
// recall, false-alarm rate and limit bite.
import { join } from 'node:path';
import { FIXTURES_DIR, loadFixtures, loadFixtureSuite, taskFor, VARIANTS, type Variant } from '@dxts/core/fixtures.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import type { PatienceOptions } from '@dxts/core/types.ts';
import { drivePersona } from '@dxts/homunc/runners/direct.ts';
import type { PersonaRunRecord, RunStore } from '@dxts/homunc/runners/runs.ts';

export const PASSED = new Set(['success', 'partial_success']);

export interface FixtureRow {
  fixture: string;
  variant: Variant;
  ability: string;
  seed: number;
  run: string;
  outcome: string;
  actions: number;
  seconds: number;
  patienceLeft: number;
  patienceMax: number;
  looks: number;
  leakingTurns: number;
  models: string[];
  frictionPoints?: number;
  keyRead?: boolean;
  successTurn?: number | null;
  quitPoints?: Record<string, number | null>;
  patience?: PatienceOptions;
  error?: string;
}

export interface FixtureScore {
  fixture: string;
  profiles: { ability: string; brokenFails: number; brokenCostly: number; brokenSeeds: number; fixedFails: number; fixedSeeds: number; caught: boolean; fixedPasses: boolean;
    eligible: boolean; keyRead: { read: number; of: number } }[];
  baseline?: { fails: number; seeds: number; passes: boolean };
  met: boolean;
}

import { keyReadBeforeUse } from '@dxts/homunc/goals-run.ts';
export { keyReadBeforeUse };

export { budgeted } from '@dxts/core/runners/budget.ts';

export async function runFixtures(opts: {
  store: RunStore; complete: Complete; abilities: string[]; seeds: number; firstSeed?: number; patience?: PatienceOptions;
  only?: string; variants?: readonly Variant[]; onRow?: (row: FixtureRow) => void;
  fixtureProfiles?: boolean;
}): Promise<{ rows: FixtureRow[]; stopped?: string }> {
  const suite = await loadFixtureSuite();
  const archetype = join(FIXTURES_DIR, 'archetypes', `${suite.archetypes[0]}.yaml`);
  const fixtures = (await loadFixtures()).filter((f) => !opts.only || opts.only.split(',').includes(f.id));
  const rows: FixtureRow[] = [];
  const extra = opts.fixtureProfiles ? [...new Set(fixtures.flatMap((f) => f.profiles ?? []))].filter((a) => !opts.abilities.includes(a)) : [];
  for (const ability of [...opts.abilities, ...extra]) for (const f of fixtures) for (const variant of opts.variants ?? VARIANTS) {
    if (extra.includes(ability) && !(f.profiles ?? []).includes(ability)) continue;
    for (let s = opts.firstSeed ?? 0; s < (opts.firstSeed ?? 0) + opts.seeds; s++) {
      const run = await opts.store.startPersonaRun({ task: taskFor(f, variant, ''), ability, archetype, jargon: suite.jargon,
        seed: `fixtures/${f.id}/${variant}/${ability}/${s}`, ...((opts.patience ?? suite.patience) ? { patience: opts.patience ?? suite.patience! } : {}) });
      let error: string | undefined, models: string[] = [];
      try { models = await drivePersona(opts.store, run.id, opts.complete); } catch (e) { error = (e as Error).message; await opts.store.cancel(run.id); }
      const r = opts.store.get(run.id) as PersonaRunRecord;
      const sum = r.summary;
      const row: FixtureRow = { fixture: f.id, variant, ability, seed: s, run: run.id, outcome: error ? 'error' : sum?.outcome ?? 'unfinished',
        actions: sum?.actions ?? 0, seconds: sum?.seconds ?? 0, patienceLeft: sum?.patienceLeft ?? 0, patienceMax: sum?.patienceMax ?? 0,
        looks: sum?.looks ?? 0, leakingTurns: sum?.leakingTurns ?? 0, models: [...new Set(models)],
        frictionPoints: sum?.frictionPoints ?? 0, ...(error ? {} : { keyRead: keyReadBeforeUse(r) ?? true }), successTurn: sum?.successTurn ?? null, ...(sum?.quitPoints ? { quitPoints: sum.quitPoints } : {}), ...((opts.patience ?? suite.patience) ? { patience: opts.patience ?? suite.patience! } : {}), ...(error ? { error } : {}) };
      rows.push(row);
      opts.onRow?.(row);
      if (error) return { rows, stopped: error };
    }
  }
  return { rows };
}

// Fails when most valid seeds fail, passes when fewer than half do. Errors and runs voided as Harness don't count as
// seeds.
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2 : NaN; };

export const COST_RATIO = 2;              // a broken twin that costs twice the fixed twin catches the persona

// A fixed twin that cost no Patience counts as 1 point, so a single point lost isn't "twice" nothing.
export function scoreFixtures(rows: FixtureRow[]): { fixtures: FixtureScore[]; recall: Record<string, number>; falseAlarmRate: number; limitBite: Record<string, { actions: number; seconds: number } | null> } {
  const valid = rows.filter((r) => r.outcome !== 'error' && r.outcome !== 'invalid' && r.outcome !== 'unfinished');
  const tally = (fixture: string, variant: Variant, ability: string) => {
    const of = valid.filter((r) => r.fixture === fixture && r.variant === variant && r.ability === ability);
    return { fails: of.filter((r) => !PASSED.has(r.outcome)).length, seeds: of.length };
  };
  const fixtures = [...new Set(rows.map((r) => r.fixture))];
  const profiles = [...new Set(rows.map((r) => r.ability))].filter((a) => a !== 'baseline');
  const scores: FixtureScore[] = fixtures.map((fixture) => {
    const ps = profiles.flatMap((ability) => {
      const b = tally(fixture, 'broken', ability), x = tally(fixture, 'fixed', ability);
      if (!b.seeds && !x.seeds) return [];
      const fixedRuns = valid.filter((r) => r.fixture === fixture && r.variant === 'fixed' && r.ability === ability && PASSED.has(r.outcome));
      const lost = (r: FixtureRow) => r.patienceMax - r.patienceLeft;
      const fixedSec = median(fixedRuns.map((r) => r.seconds)), fixedLost = Math.max(1, median(fixedRuns.map(lost)));
      const costly = valid.filter((r) => r.fixture === fixture && r.variant === 'broken' && r.ability === ability && PASSED.has(r.outcome)
        && fixedRuns.length > 0 && (r.seconds >= COST_RATIO * fixedSec || lost(r) >= COST_RATIO * fixedLost)).length;
      // Rows without keyRead count as read.
      const fixedRows = valid.filter((r) => r.fixture === fixture && r.variant === 'fixed' && r.ability === ability);
      const keyRead = { read: fixedRows.filter((r) => r.keyRead !== false).length, of: fixedRows.length };
      return [{ ability, brokenFails: b.fails, brokenCostly: costly, brokenSeeds: b.seeds, fixedFails: x.fails, fixedSeeds: x.seeds,
        caught: b.seeds > 0 && (b.fails + costly) * 2 > b.seeds, fixedPasses: x.seeds > 0 && x.fails * 2 < x.seeds,
        eligible: keyRead.of === 0 || keyRead.read * 2 > keyRead.of, keyRead }];
    });
    const bb = tally(fixture, 'broken', 'baseline'), bx = tally(fixture, 'fixed', 'baseline');
    const baseline = bb.seeds || bx.seeds ? { fails: bb.fails + bx.fails, seeds: bb.seeds + bx.seeds, passes: bb.seeds > 0 && bx.seeds > 0 && (bb.fails + bx.fails) * 2 < bb.seeds + bx.seeds } : undefined;
    const counted = ps.filter((p) => p.eligible);
    return { fixture, profiles: ps, ...(baseline ? { baseline } : {}), met: counted.length > 0 && counted.every((p) => p.caught && p.fixedPasses) && !!baseline?.passes };
  });
  const recall: Record<string, number> = {};
  for (const ability of profiles) {
    const judged = scores.flatMap((s) => s.profiles.filter((p) => p.ability === ability && p.brokenSeeds > 0 && p.eligible));
    recall[ability] = judged.length ? judged.filter((p) => p.caught).length / judged.length : NaN;
  }
  const twins: boolean[] = [];
  for (const s of scores) for (const p of s.profiles) if (p.fixedSeeds && p.eligible) twins.push(!p.fixedPasses);
  for (const fixture of fixtures) for (const v of VARIANTS) { const t = tally(fixture, v, 'baseline'); if (t.seeds) twins.push(t.fails * 2 >= t.seeds); }
  const falseAlarmRate = twins.length ? twins.filter(Boolean).length / twins.length : NaN;
  // Medians on successful runs, profile ÷ baseline.
  const ok = (a: string) => valid.filter((r) => r.ability === a && PASSED.has(r.outcome));
  const base = ok('baseline');
  const limitBite: Record<string, { actions: number; seconds: number } | null> = {};
  for (const a of profiles) {
    const mine = ok(a);
    limitBite[a] = mine.length && base.length ? { actions: median(mine.map((r) => r.actions)) / median(base.map((r) => r.actions)),
      seconds: median(mine.map((r) => r.seconds)) / median(base.map((r) => r.seconds)) } : null;
  }
  return { fixtures: scores, recall, falseAlarmRate, limitBite };
}

// Pairs each broken run with the fixed run of the same seed. Cost is simulated time to success, or to the cap; friction
// points break ties. PAIRED_MARGIN is uncalibrated.
export const PAIRED_MARGIN = 1.25;

export interface PairedScore {
  fixture: string; ability: string;
  pairs: { seed: number; broken: { seconds: number; points: number; done: boolean }; fixed: { seconds: number; points: number; done: boolean }; ratio: number }[];
  caught: boolean;
}

export function pairedFriction(rows: FixtureRow[]): PairedScore[] {
  const valid = rows.filter((r) => r.outcome !== 'error' && r.outcome !== 'invalid' && r.outcome !== 'unfinished');
  const out: PairedScore[] = [];
  for (const fixture of new Set(valid.map((r) => r.fixture))) for (const ability of new Set(valid.map((r) => r.ability))) {
    const pairs: PairedScore['pairs'] = [];
    for (const b of valid.filter((r) => r.fixture === fixture && r.ability === ability && r.variant === 'broken')) {
      const f = valid.find((r) => r.fixture === fixture && r.ability === ability && r.variant === 'fixed' && r.seed === b.seed);
      if (!f) continue;
      const cost = (r: FixtureRow) => ({ seconds: r.seconds, points: r.frictionPoints ?? 0, done: PASSED.has(r.outcome) });
      pairs.push({ seed: b.seed, broken: cost(b), fixed: cost(f), ratio: Number((b.seconds / Math.max(1, f.seconds)).toFixed(2)) });
    }
    if (!pairs.length) continue;
    const costlier = pairs.filter((p) => (!p.broken.done && p.fixed.done) || p.ratio >= PAIRED_MARGIN).length;
    out.push({ fixture, ability, pairs, caught: costlier * 2 > pairs.length });
  }
  return out;
}
