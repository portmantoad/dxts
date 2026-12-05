// The design loop: a design agent calls loop_round on each version; each round runs lint, the Audit and a clean-room
// review, and returns design properties only, never chances or persona prompts.
// A held-out ability profile is audited every round, but the agent hears only pass or regressed, once, on the version
// finish_loop picks.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { driveReview, type ReviewRun, type ReviewStore } from './review/store.ts';
import { comparePair } from './review/pairwise.ts';
import { MAJOR_NOTICED } from '@dxts/perceive/audit/audit.ts';

export const MAX_ROUNDS = 3;
export { MAJOR_NOTICED };

export interface LoopSpec {
  brief?: string;
  abilities: string[];
  keySelectors: string[];
  heldOut: { ability: string; keySelectors?: string[] };
}

export interface RoundFindings {
  round: number;
  url: string;
  lint: { rule: string; message: string; suggestions: string[] }[];
  audit: { ability: string; selector: string; text: string; found: boolean; noticedFirstGlance: number; readWithin3s: number;
    readRadiusPx: number; contrast: number }[];
  notes: { mark: number; dimension: string; severity: string; observation: string; suggestion: string }[];
  keep: string[];
  majorFindings: number;
  majorNotes: number;
  minorNotes: number;
  decision: { stop: boolean; reason: string };
}

interface Loop {
  id: string;
  spec: LoopSpec;
  rounds: RoundFindings[];
  heldOut: { round: number; noticed: number[] }[];   // never shown to the agent
  running?: Promise<void>;
  error?: string;
  finished?: { best: number; heldOut: 'pass' | 'regressed'; detail: string };
}

// Minor notes are left out: a reviewer's count of them varies by one or two between runs.
const score = (r: RoundFindings) => [r.majorFindings, r.majorNotes] as const;
const better = (a: RoundFindings, b: RoundFindings) => {
  const [x, y] = [score(a), score(b)];
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! < y[i]!;
  return false;
};

export class DesignLoops {
  private readonly loops = new Map<string, Loop>();
  constructor(private readonly store: ReviewStore, private readonly complete: Complete, private readonly recordDir: string) {}

  start(spec: LoopSpec): string {
    const id = `loop-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
    this.loops.set(id, { id, spec, rounds: [], heldOut: [] });
    return id;
  }

  private get(id: string): Loop {
    const loop = this.loops.get(id);
    if (!loop) throw new Error(`no loop ${id}`);
    return loop;
  }

  round(id: string, url: string): string {
    const loop = this.get(id);
    if (loop.running) return 'A round is still running: poll loop_status.';
    if (loop.finished) return 'This loop is finished.';
    const last = loop.rounds.at(-1);
    if (last?.decision.stop) return `The loop has stopped (${last.decision.reason}). Call finish_loop.`;
    loop.error = undefined;
    loop.running = this.runRound(loop, url).catch((e: Error) => { loop.error = e.message; }).finally(() => { loop.running = undefined; });
    return `Round ${loop.rounds.length + 1} started on ${url}. Poll loop_status.`;
  }

  private async runRound(loop: Loop, url: string): Promise<void> {
    const n = loop.rounds.length + 1;
    const lint = (await this.store.lint(url)).filter((r) => !r.ok);
    const audit: RoundFindings['audit'] = [];
    for (const ability of loop.spec.abilities) {
      const a = await this.store.auditUrl(url, ability, loop.spec.keySelectors);
      for (const k of a.keys) audit.push({ ability, selector: k.selector, text: k.text, found: k.found, noticedFirstGlance: k.noticedFirstGlance,
        readWithin3s: k.readWithin3s, readRadiusPx: Math.round(k.readRadiusPx), contrast: Number(k.contrast.toFixed(2)) });
    }
    const held = await this.store.auditUrl(url, loop.spec.heldOut.ability, loop.spec.heldOut.keySelectors ?? loop.spec.keySelectors);
    loop.heldOut.push({ round: n, noticed: held.keys.map((k) => k.noticedFirstGlance) });

    const review = await this.store.startReview({ url, ...(loop.spec.brief ? { brief: loop.spec.brief } : {}) });
    await driveReview(this.store, review.id, this.complete);
    const r = (this.store.getRun(review.id) as ReviewRun).result!;
    const notes = r.accepted.map((x) => ({ mark: x.mark, dimension: x.dimension, severity: x.severity, observation: x.observation, suggestion: x.suggestion }));

    const majorFindings = lint.length + audit.filter((a) => !a.found || a.noticedFirstGlance < MAJOR_NOTICED).length;
    const findings: RoundFindings = {
      round: n, url, lint: lint.map((l) => ({ rule: l.rule, message: l.message, suggestions: l.suggestions })), audit, notes, keep: r.keep,
      majorFindings, majorNotes: notes.filter((x) => x.severity === 'major').length, minorNotes: notes.filter((x) => x.severity === 'minor').length,
      decision: { stop: false, reason: '' },
    };
    const best = loop.rounds.reduce<RoundFindings | undefined>((b, x) => (!b || better(x, b) ? x : b), undefined);
    findings.decision = findings.majorFindings === 0 && findings.majorNotes === 0 ? { stop: true, reason: 'no major findings and no major notes' }
      : n >= MAX_ROUNDS ? { stop: true, reason: `${MAX_ROUNDS} rounds` }
      : best && !better(findings, best) ? { stop: true, reason: 'no gain on the best round so far' }
      : { stop: false, reason: 'major findings or major notes remain' };
    loop.rounds.push(findings);

    await mkdir(join(this.recordDir, loop.id), { recursive: true });
    await writeFile(join(this.recordDir, loop.id, `round-${n}.png`), await this.store.screenshot(url));
    await this.record(loop);
  }

  status(id: string): { running: boolean; error?: string; rounds: RoundFindings[]; finished?: { best: number; bestUrl: string; heldOut: string } } {
    const loop = this.get(id);
    return {
      running: !!loop.running, ...(loop.error ? { error: loop.error } : {}), rounds: loop.rounds,
      ...(loop.finished ? { finished: { best: loop.finished.best, bestUrl: loop.rounds[loop.finished.best - 1]!.url, heldOut: loop.finished.heldOut } } : {}),
    };
  }

  async finish(id: string): Promise<{ best: number; bestUrl: string; heldOut: 'pass' | 'regressed'; tieBreaks: string[]; before: string; after: string }> {
    const loop = this.get(id);
    if (loop.running) await loop.running;
    if (!loop.rounds.length) throw new Error('no rounds yet');
    let bestRound = loop.rounds.reduce((b, x) => (better(x, b) ? x : b));
    const tied = loop.rounds.filter((r) => r !== bestRound && !better(r, bestRound) && !better(bestRound, r));
    const tieBreaks: string[] = [];
    for (const r of tied) {
      const verdict = await comparePair(this.store, bestRound.url, r.url, this.complete, loop.spec.brief);
      tieBreaks.push(`round ${bestRound.round} against round ${r.round}: ${verdict.overall === 'A' ? `round ${bestRound.round}` : verdict.overall === 'B' ? `round ${r.round}` : verdict.overall}`);
      if (verdict.overall === 'B') bestRound = r;
    }
    const first = loop.heldOut[0]!.noticed, best = loop.heldOut.find((h) => h.round === bestRound.round)!.noticed;
    const chosen = bestRound;
    const regressed = best.some((v, i) => v < first[i]! - 100);
    loop.finished = { best: bestRound.round, heldOut: regressed ? 'regressed' : 'pass',
      detail: `held-out ${loop.spec.heldOut.ability}, noticed in the first glance: round 1 ${first.join(', ')}; round ${bestRound.round} ${best.join(', ')}${tieBreaks.length ? `; tie-breaks: ${tieBreaks.join('; ')}` : ''}` };
    await this.record(loop);
    return { best: chosen.round, bestUrl: chosen.url, heldOut: loop.finished.heldOut, tieBreaks,
      before: join(this.recordDir, loop.id, 'round-1.png'), after: join(this.recordDir, loop.id, `round-${chosen.round}.png`) };
  }

  private async record(loop: Loop): Promise<void> {
    const { running: _r, ...copy } = loop;
    await writeFile(join(this.recordDir, `${loop.id}.json`), JSON.stringify(copy, null, 2));
  }
}
