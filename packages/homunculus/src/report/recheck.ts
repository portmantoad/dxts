// Reruns one finding's archetype, profile and goal after a fix, on the original seeds plus three new ones, and reports
// it as gone, reduced, unclear or still there.
import type { Complete } from '@dxts/core/runners/complete.ts';
import { drivePersona } from '../runners/direct.ts';
import type { PersonaRunRecord, RunStore } from '../runners/runs.ts';
import { runFindings, type Finding } from './findings.ts';

export const NEW_SEEDS = 3;

export type Verdict = 'gone' | 'reduced' | 'unclear' | 'still there';

export interface RecheckResult {
  finding: string;
  verdict: Verdict;
  before: { affected: number; of: number };
  after: { affected: number; of: number };
  line: string;                    // "3 of 3 → 0 of 6"
  runs: { run: string; seed: string; outcome: string; affected: boolean; tags: string[] }[];
  audit?: { noticedFirstGlance: number; readWithin3s: number; draws: number; found: boolean };
}

// Gone: no run shows it. Reduced: at most half the earlier rate, over at least six runs. Still there: at least three
// quarters of the earlier rate. Between is unclear: 2 of 3 → 1 of 3 is not a fix.
export function verdict(before: { affected: number; of: number }, after: { affected: number; of: number }): Verdict {
  const was = before.of ? before.affected / before.of : 0, now = after.of ? after.affected / after.of : 0;
  if (after.of && after.affected === 0) return 'gone';
  if (now >= was * 0.75) return 'still there';
  if (now <= was / 2 && after.of >= 6) return 'reduced';
  return 'unclear';
}

export async function recheck(opts: { finding: Finding; store: RunStore; complete: Complete; startUrl?: string; newSeeds?: number; stamp?: string }): Promise<RecheckResult> {
  const f = opts.finding;
  const stamp = opts.stamp ?? new Date().toISOString();
  const seeds = [...f.rerun.seeds, ...Array.from({ length: opts.newSeeds ?? NEW_SEEDS }, (_, i) => `recheck/${f.id}/${stamp}/${i}`)];
  const task = { ...f.rerun.task, ...(opts.startUrl ? { startUrl: opts.startUrl } : {}) };
  const runs: RecheckResult['runs'] = [];
  for (const seed of seeds) {
    const run = await opts.store.startPersonaRun({ task, ability: f.rerun.ability, archetype: f.rerun.archetype, jargon: f.rerun.jargon, seed, tag: `recheck ${f.id}` });
    try { await drivePersona(opts.store, run.id, opts.complete); } catch (e) { await opts.store.cancel(run.id); throw e; }
    const r = opts.store.get(run.id) as PersonaRunRecord;
    if (r.summary?.outcome === 'invalid') { runs.push({ run: r.id, seed, outcome: 'invalid', affected: false, tags: [] }); continue; }
    // Any tag on the same element counts: a missed link turned misunderstood is not fixed. A blocking finding is gone
    // once the element no longer blocks.
    const hits = runFindings(r).filter((x) => x.selector === f.selector && (x.tag === 'Damage spike') === (f.tag === 'Damage spike') && (!f.blocked || x.blocking));
    runs.push({ run: r.id, seed, outcome: r.summary?.outcome ?? 'unfinished', affected: hits.length > 0, tags: hits.map((x) => x.tag) });
  }
  const valid = runs.filter((r) => r.outcome !== 'invalid');
  const after = { affected: valid.filter((r) => r.affected).length, of: valid.length };
  let audit: RecheckResult['audit'];
  const onStart = (() => { try { return new URL(f.url).pathname === new URL(f.rerun.task.startUrl, 'http://x').pathname; } catch { return false; } })();
  if (onStart) {
    const a = await opts.store.auditUrl(task.startUrl, f.rerun.ability, [f.selector], f.rerun.archetype.endsWith('.yaml') ? f.rerun.archetype : undefined);
    const k = a.keys[0];
    if (k) audit = { noticedFirstGlance: k.noticedFirstGlance, readWithin3s: k.readWithin3s, draws: k.draws, found: k.found };
  }
  const before = f.blocked ? { affected: f.blocked, of: f.frequency.of } : f.frequency;
  const v = verdict(before, after);
  return { finding: f.id, verdict: v, before, after, line: `${before.affected} of ${before.of} → ${after.affected} of ${after.of}`,
    runs, ...(audit ? { audit } : {}) };
}
