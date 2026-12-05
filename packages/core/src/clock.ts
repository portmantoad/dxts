// Published human performance values, fixed rather than tuned. Every entry is logged with what it was for.

export const KLM = {
  decide: 1.35,                    // mental operator, once per turn (Card, Moran and Newell)
  fixation: 0.33,                  // saccade included: UEyes web pages, 8.88 fixations in 3 s
  keystroke: 0.28,                 // average typist
  homing: 0.4,                     // hand between mouse and keyboard
} as const;

export const READING_WPM = { skim: 450, normal: 240, thorough: 180 } as const;   // Brysbaert (2019) for normal
export const SPEECH_WPM = { default: 300, expert: 450 } as const;
export const RESPONSE_CAP_SEC = 10;
export const DOUBLE_CLICK_SEC = 0.2;      // the second press and release of a double-click (KLM's B, twice)
export const TOOLTIP_DELAY_SEC = 1;       // a browser's native tooltip appears after about a second of hovering
// A character on a phone's on-screen keyboard: 36.2 wpm at 5 characters a word (Palin et al. 2019).
export const PHONE_KEYSTROKE = 60 / (36.2 * 5);

export interface Box { x: number; y: number; width: number; height: number }

// Fitts' law, MacKenzie's formulation. W is the target's extent along the line of movement.
export function pointingSec(from: { x: number; y: number }, box: Box, input: 'mouse' | 'keyboard' | 'touch'): number {
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const d = Math.hypot(cx - from.x, cy - from.y);
  const cos = d === 0 ? 1 : Math.abs(cx - from.x) / d, sin = d === 0 ? 0 : Math.abs(cy - from.y) / d;
  const w = Math.min(cos > 1e-9 ? box.width / cos : Infinity, sin > 1e-9 ? box.height / sin : Infinity);
  const id = Math.log2(d / Math.max(w, 1) + 1);
  // Mouse: 0.2 + 0.18 × ID, about 4.4 bit/s at ID 4, inside the ISO 9241-9 mouse range of 3.7 to 4.9 bit/s (Soukoreff
  // and MacKenzie 2004). Touch is unchecked.
  return input === 'touch' ? 0.2 + 0.1 * id : 0.2 + 0.18 * id;
}

// Hick–Hyman law.
export const choiceSec = (n: number) => 0.2 * Math.log2(Math.max(1, n) + 1);
export const typingSec = (chars: number, perChar: number = KLM.keystroke) => chars * perChar;
// A profile with its own reading speed reads each mode at the same ratio to its normal speed.
export const readingSec = (words: number, mode: keyof typeof READING_WPM, normalWpm?: number) =>
  (words / (normalWpm ? normalWpm * READING_WPM[mode] / READING_WPM.normal : READING_WPM[mode])) * 60;
export const speechSec = (words: number, wpm: number = SPEECH_WPM.default) => (words / wpm) * 60;

export interface ClockEntry { at: number; seconds: number; what: string }

export class Clock {
  seconds = 0;
  readonly log: ClockEntry[] = [];

  add(seconds: number, what: string): number {
    const s = Math.max(0, seconds);
    this.log.push({ at: Number(this.seconds.toFixed(3)), seconds: Number(s.toFixed(3)), what });
    this.seconds += s;
    return s;
  }

  totals(): Record<string, number> {
    const t: Record<string, number> = {};
    for (const e of this.log) { const k = e.what.split(':')[0]!; t[k] = Number(((t[k] ?? 0) + e.seconds).toFixed(3)); }
    return t;
  }
}

export const BACKSTOP = 4;
export const SCROLL_SEC = 0.3;
