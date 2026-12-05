// Past the budget, every call fails and the run stops.
import type { Complete } from './complete.ts';

export function budgeted(complete: Complete, maxCalls: number): Complete & { used: () => number } {
  let used = 0;
  const f = (async (req) => {
    if (used >= maxCalls) throw new Error(`call budget of ${maxCalls} reached`);
    used++;
    return complete(req);
  }) as Complete & { used: () => number };
  f.used = () => used;
  return f;
}
