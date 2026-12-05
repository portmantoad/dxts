// A goal's scent over the labels of the pages a run meets, each scored once against the goal statement.
// Scoring is async (onnxruntime); reading a score is not, so the glance can use it.
import { embedder, cosine, SCENT_MODEL } from './embed.ts';

// Thresholds on all-MiniLM-L6-v2's cosine against a 100 to 200 word goal statement: on the fixtures, the fixed twins'
// key labels score 0.41 to 0.54, other labels at most 0.44.
export const WEAK_SCENT = 0.3;        // below this: unrelated to the goal

export class GoalScent {
  private readonly scores = new Map<string, number>();
  private goalVector?: Float32Array;

  constructor(readonly goal: string, readonly model = SCENT_MODEL) {}

  async prepare(labels: string[]): Promise<void> {
    const e = await embedder(this.model);
    this.goalVector ??= (await e.embed([this.goal]))[0]!;
    const fresh = [...new Set(labels.map((l) => l.trim()))].filter((l) => l && !this.scores.has(l));
    const vs = await e.embed(fresh);
    fresh.forEach((l, i) => this.scores.set(l, Math.round(cosine(this.goalVector!, vs[i]!) * 1000) / 1000));
  }

  // 0 for no words; undefined only for a label never prepared.
  of(label: string): number | undefined {
    const l = label.trim();
    return l ? this.scores.get(l) : 0;
  }
}

export function headingOf<E extends { id: number; kind: string; words: unknown[] }>(elements: E[], el: E): E | undefined {
  for (let i = el.id - 1; i >= 0; i--) if (elements[i]?.kind === 'heading' && elements[i]!.words.length) return elements[i];
  return undefined;
}

export const scentText = (task: { prompt: string; scentGoal?: string }): string => (task.scentGoal ?? task.prompt).trim();
