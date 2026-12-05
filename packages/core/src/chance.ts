// Seeded chances.
// Every uncertain outcome is a plain probability, built from effects in percentage points and logged with them.

// mulberry32: floats in [0, 1).
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedFrom(...parts: (string | number)[]): number {
  let h = 0x811c9dc5;                                          // FNV-1a
  for (const ch of parts.join('␟')) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// At most 95 %, so one check in twenty can fail however good the odds.
export const MAX_POINTS = 95;
// 5 points per stat step.
export const POINTS_PER_STAT = 5;

export type Tries = 'one' | 'second chance' | 'both needed';

export interface Effect { name: string; points: number }      // + raises the chance, − lowers it

export interface Check {
  check: string;
  subject: string;
  tries: Tries;
  points: number;                   // whole percentage points, 0 to 95
  effects: Effect[];
  draws: number[];                  // 0 to 99: a try succeeds at 100 − points or above
  success: boolean;
}

export const pointsOf = (effects: Effect[]) => Math.max(0, Math.min(MAX_POINTS, Math.round(effects.reduce((s, e) => s + e.points, 0))));

// 0 to 1, without drawing.
export function chanceOf(effects: Effect[], tries: Tries = 'one'): number {
  const p = pointsOf(effects) / 100;
  return tries === 'second chance' ? 1 - (1 - p) ** 2 : tries === 'both needed' ? p * p : p;
}

export class Chances {
  readonly log: Check[] = [];
  private readonly random: () => number;

  constructor(seed: number) {
    this.random = mulberry32(seed);
  }

  draw(): number {
    return Math.floor(this.random() * 100);
  }

  // Drawn once and kept for the whole run.
  readonly understood = new Map<string, Check>();

  check({ check, subject, effects, tries = 'one' }: { check: string; subject: string; effects: Effect[]; tries?: Tries }): Check {
    const points = pointsOf(effects);
    const draws = tries === 'one' ? [this.draw()] : [this.draw(), this.draw()];
    const ok = (d: number) => d >= 100 - points;
    const success = tries === 'second chance' ? draws.some(ok) : tries === 'both needed' ? draws.every(ok) : ok(draws[0]!);
    const c: Check = { check, subject, tries, points, effects, draws, success };
    this.log.push(c);
    return c;
  }
}

export function describe(c: Pick<Check, 'points' | 'effects' | 'tries'>): string {
  const parts = c.effects.map((e, i) => (i === 0 ? `${e.points} ${e.name}` : `${e.points >= 0 ? '+' : '−'}${Math.abs(e.points)} ${e.name}`));
  return `a ${c.points} % chance${c.tries === 'one' ? '' : `, ${c.tries}`}: ${parts.join(', ')}`;
}

export const UNDERSTAND = { unfamiliar: 30, jargon: 45, icon: 40 } as const;
