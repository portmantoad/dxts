// LLM judges favour a slot, so each pair runs in both orders and only agreeing verdicts count.
import type { Complete } from '@dxts/core/runners/complete.ts';
import { DIMENSIONS, driveComparison, type Comparison, type ReviewStore } from './store.ts';

export type Pick = 'A' | 'B' | 'same' | 'inconsistent';

export interface PairResult {
  a: string;
  b: string;
  orders: [Comparison, Comparison];  // A first, then B first
  overall: Pick;
  dimensions: Record<(typeof DIMENSIONS)[number], Pick>;
  models: string[];
}

const toLetter = (v: 'first' | 'second' | 'same', aFirst: boolean): 'A' | 'B' | 'same' =>
  v === 'same' ? 'same' : (v === 'first') === aFirst ? 'A' : 'B';

const combine = (x: 'A' | 'B' | 'same', y: 'A' | 'B' | 'same'): Pick => (x === y ? x : 'inconsistent');

export async function comparePair(store: ReviewStore, a: string, b: string, complete: Complete, brief?: string): Promise<PairResult> {
  const r1 = await store.startComparison({ first: a, second: b, ...(brief ? { brief } : {}) });
  const m1 = await driveComparison(store, r1.id, complete);
  const r2 = await store.startComparison({ first: b, second: a, ...(brief ? { brief } : {}) });
  const m2 = await driveComparison(store, r2.id, complete);
  const c1 = (store.getRun(r1.id) as { result: Comparison }).result, c2 = (store.getRun(r2.id) as { result: Comparison }).result;
  const dim = (c: Comparison, d: string) => c.verdicts.find((v) => v.dimension === d)?.better ?? 'same';
  const dimensions = Object.fromEntries(DIMENSIONS.map((d) => [d, combine(toLetter(dim(c1, d), true), toLetter(dim(c2, d), false))])) as PairResult['dimensions'];
  return { a, b, orders: [c1, c2], overall: combine(toLetter(c1.overall, true), toLetter(c2.overall, false)), dimensions, models: [m1, m2] };
}
