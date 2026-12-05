// Hit points. Time drains one point per secondsPerPatience (divided by the archetype's timePressure), and friction
// deals damage on top. Error and wait damage are multiplied by the profile's temperament, rounded up. Zero ends the run
// as abandoned.

export type DamageEvent = 'input_lost' | 'dead_end' | 'error' | 'focus_lost' | 'dead_click' | 'silent_action'
  | 'expectation_unmet' | 'backtrack' | 'interruption' | 'fruitless_look' | 'comprehension_failed' | 'wait' | 'time' | 'recovery';

export const DAMAGE: Record<Exclude<DamageEvent, 'wait' | 'time' | 'recovery'>, number> = {
  input_lost: 4, dead_end: 3, error: 2, focus_lost: 2, dead_click: 1, silent_action: 1, expectation_unmet: 1,
  backtrack: 1, interruption: 1, fruitless_look: 1, comprehension_failed: 1,
};

export interface DamageEntry { event: DamageEvent; points: number; detail: string; at: number; left: number }

export type Band = 'fine' | 'annoyed' | 'frustrated' | 'about to give up' | 'gave up';

export interface PatienceConfig {
  max: number;
  secondsPerPatience: number;      // 0: no time drain
  timePressure?: number;           // 2 drains twice as fast
  errorMultiplier?: number;
  waitMultiplier?: number;
  persist?: boolean;               // persistence mode: the meter goes below zero; the persona never runs out
}

export class Patience {
  current: number;
  readonly log: DamageEntry[] = [];
  private drained = 0;             // simulated seconds already turned into time damage

  constructor(readonly config: PatienceConfig) { this.current = config.max; }

  private hit(event: DamageEvent, points: number, detail: string, at: number): number {
    if (points <= 0 || (this.current <= 0 && !this.config.persist)) return 0;
    const p = this.config.persist ? points : Math.min(points, this.current);
    this.current -= p;
    this.log.push({ event, points: p, detail, at: Number(at.toFixed(3)), left: this.current });
    return p;
  }

  damage(event: Exclude<DamageEvent, 'wait' | 'time' | 'recovery'>, detail: string, at: number): number {
    const base = DAMAGE[event];
    const points = event === 'error' || event === 'input_lost' ? Math.ceil(base * (this.config.errorMultiplier ?? 1)) : base;
    return this.hit(event, points, detail, at);
  }

  // Off unless a suite turns it on. Never above the maximum, never once the persona has quit. Logged as a negative
  // entry.
  recover(detail: string, at: number): number {
    if (this.current <= 0 || this.current >= this.config.max) return 0;
    this.current += 1;
    this.log.push({ event: 'recovery', points: -1, detail, at: Number(at.toFixed(3)), left: this.current });
    return 1;
  }

  waitDamage(points: number, detail: string, at: number): number {
    return this.hit('wait', Math.ceil(points * (this.config.waitMultiplier ?? 1)), detail, at);
  }

  // 1 point per full 2 s beyond the first 2 s of a response.
  wait(seconds: number, at: number): number {
    if (seconds <= 2) return 0;
    const base = Math.floor((seconds - 2) / 2);
    return this.hit('wait', base === 0 ? 0 : Math.ceil(base * (this.config.waitMultiplier ?? 1)), `waited ${seconds.toFixed(1)} s`, at);
  }

  tick(clockSeconds: number): number {
    const per = this.config.secondsPerPatience / (this.config.timePressure ?? 1);
    if (per <= 0) return 0;
    let dealt = 0;
    while (clockSeconds - this.drained >= per && (this.current > 0 || this.config.persist)) {
      this.drained += per;
      dealt += this.hit('time', 1, `${per.toFixed(1)} s of time`, this.drained);
    }
    return dealt;
  }

  get fraction(): number { return this.current / this.config.max; }

  get band(): Band {
    const f = this.fraction;
    if (this.current <= 0) return this.config.persist ? 'about to give up' : 'gave up';
    return f > 0.75 ? 'fine' : f > 0.5 ? 'annoyed' : f > 0.25 ? 'frustrated' : 'about to give up';
  }

  get flustered(): boolean { return this.band === 'frustrated' || this.band === 'about to give up'; }
  get exhausted(): boolean { return !this.config.persist && this.current <= 0; }

  // "fine (Patience 10/10)"
  feeling(): string {
    const words: Record<Band, string> = { fine: 'fine', annoyed: "you're getting annoyed", frustrated: "you're frustrated",
      'about to give up': "you're about to give up", 'gave up': "you've had enough" };
    return `${words[this.band]} (Patience ${Math.max(0, this.current)}/${this.config.max})`;
  }
}

// Flustered: one fewer fixation per glance, and reading drops one level.
export function flusteredAttention(fixations: number, mode: 'skim' | 'normal' | 'thorough') {
  return { fixations: Math.max(1, fixations - 1), mode: mode === 'thorough' ? 'normal' as const : 'skim' as const };
}
