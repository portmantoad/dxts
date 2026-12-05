// A full persona run: observe, glance, perceive, think (the runner's turn), resolve, score. The run owns a live browser
// page.
// Every check that decides an outcome runs here: the perceived-set rule, the chances, the clock, Patience, the success
// and side-effect checks.
import type { BrowserContext, Page, Request } from 'playwright';
import { NECESSITY, type AbilityProfile, type Archetype, type Necessity, type PatienceOptions, type Task } from '@dxts/core/types.ts';

export const PERSIST_CAP = 30;
import { BACKSTOP, SCROLL_SEC } from '@dxts/core/clock.ts';
export { BACKSTOP, SCROLL_SEC };
import type { Fixation, Point } from '@dxts/perceive/attention/glance.ts';
import { Chances, mulberry32, POINTS_PER_STAT, seedFrom, type Check, type Effect } from '@dxts/core/chance.ts';
import { extractPage, type PageExtract, type PerceivedElement } from '@dxts/perceive/perceive/extract.ts';
import { extractMotion } from '@dxts/perceive/perceive/motion.ts';
import type { Turn } from '@dxts/core/brief.ts';
import { logRequests, requestsOf, whyNot } from './requests.ts';
import { checkSuccess } from './success.ts';
import { choiceSec, Clock, DOUBLE_CLICK_SEC, KLM, PHONE_KEYSTROKE, pointingSec, readingSec, speechSec, typingSec, RESPONSE_CAP_SEC, SPEECH_WPM, TOOLTIP_DELAY_SEC, type ClockEntry } from '@dxts/core/clock.ts';
import { flusteredAttention, Patience, type DamageEntry } from '@dxts/core/patience.ts';
import { stem } from '@dxts/core/text-lint.ts';
import { PageView, regionsFrom, regionsPhrase, USEFUL_FIELD_DEG } from '@dxts/perceive/view.ts';
import { cropView, emulateVision, lookClip, personaView, type ViewElement } from '@dxts/perceive/eyes.ts';
import { radiusPx, viewingOf } from '@dxts/perceive/attention/visual-field.ts';
import { writeFile } from 'node:fs/promises';
import { LeakCheck, LEAKING_TURNS_TO_VOID, type Leak } from '@dxts/core/leak.ts';
import { KEYBOARD_ID, KEYBOARD_SHARE, syncKeyboardInPage } from './phone-keyboard.ts';
import { commandFrom, observationText, SAY_ALL_SEC, ScreenReader, type Heard } from './screen-reader.ts';
import { resolveSelectors } from '@dxts/perceive/audit/resolve.ts';
import { eccentricityDeg } from '@dxts/perceive/attention/visual-field.ts';
import { contrastRatio, parseColor } from '@dxts/core/contrast.ts';
import { region9 } from '@dxts/perceive/perceive/observe.ts';
import { EXPECT_MATCH, EXPECT_MATCH_AT, type Zone } from '@dxts/perceive/perceive/perceive.ts';
import type { Region as Region9, SuccessCheck } from '@dxts/core/types.ts';
import { GoalScent, headingOf, scentText } from '@dxts/perceive/scent/scent.ts';
import { dropAnswersInPage, NATIVE_DIALOG_ID, NATIVE_DIALOG_INIT, showNativeDialogInPage, takeReplayInPage, type NativeRequest, type NativeTrigger } from './native-dialogs.ts';

export type Outcome = 'success' | 'partial_success' | 'false_success' | 'gave_up' | 'abandoned' | 'would_contact_support' | 'out_of_budget' | 'invalid';

export interface PersonaRunSpec {
  task: Task;
  ability: AbilityProfile;
  archetype: Archetype;
  jargon: string[];
  seed: string;
  brief?: string;                  // its words never count as leaks
  redacted?: string[];
  screenshotsDir?: string;
  patience?: PatienceOptions;
  pageClock?: boolean;             // off for an agent user, whose thinking is real time
}

// What the persona knew of a key element when it chose this turn's action.
export interface KeyState {
  selector: string;
  element: string;
  zone: Zone;
  legible: number;                 // words read so far on this page
  words: number;
  mark?: number;
  misunderstood: string[];
  nearestFixationDeg: number;
  fontPx: number;
  contrast: number;
  region: Region9;
  inFirstViewport: boolean;
  scent?: number;
  label?: string;
  heading?: { label: string; scent: number };
}

export interface TurnScent {
  target?: { label: string; scent: number; heading?: { label: string; scent: number } };
  satisficed?: { element: string; label: string; scent: number };
}

export interface TurnRecord {
  n: number;
  url: string;
  shown: string;
  turn: Turn;
  resolved: string;
  reply: string;
  clockAtEnd: number;
  clock: ClockEntry[];
  damage: DamageEntry[];
  checks: Check[];
  fixations: Fixation[];           // in page coordinates
  viewportY: number;
  patience: number;
  screenshot?: string;
  expectationMet?: boolean;
  expectOnPage?: string[];         // stemmed; those on the page at all, read or not
  leaks?: Leak[];
  keys?: KeyState[];
  target?: string;
  longOp?: LongOp;
  scent?: TurnScent;
}

export interface LongOp {
  startedTurn: number;
  trigger?: string;
  firstResponseSec: number | null;
  settledSec: number | null;       // null if the persona moved on, or the cap was reached
  feedback: ('none' | 'spinner' | 'progress')[];
  damage: number;
}

export const LONG_OP_CAP_SEC = 300;
export const LONG_OP_CHECK_SEC = 60;
// Boxes are in page coordinates, so a fixed footer seen from a scrolled look would otherwise be below the first screen.
const onFirstScreen = (el: PerceivedElement, x: PageExtract): boolean => !!el.pinned || el.box.y < x.viewport.height;

// Per 2 s of waiting beyond the first 2 s.
const WAIT_RATE = { none: 1, spinner: 0.5, progress: 0.25 } as const;

export const OUTCOME_TEXT: Record<Outcome, string> = {
  success: 'You finished.', partial_success: 'You finished.', false_success: 'You stopped here.', gave_up: 'You gave up.',
  abandoned: "You've had enough.", would_contact_support: "You've had enough. You'd contact the company to get it done.",
  out_of_budget: 'You ran out of time for this.', invalid: 'The test ended.',
};

// Measures what takes a tap, whatever draws it (its label, a pseudo-element ring); the control is the nearest element
// that acts. Runs in the page; self-contained. Null when the centre isn't the control's.
export function hitAreaInPage(tapped: Element): { width: number; height: number } | null {
  const el = tapped.closest('a[href], button, label, summary, input, select, textarea, [onclick], [role=button], [role=link], [role=tab], '
    + '[role=checkbox], [role=radio], [role=switch], [role=menuitem], [role=option], [role=slider]') ?? tapped;
  const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const control = (n: Element | null) => (n instanceof HTMLLabelElement ? n.control : n?.closest('label')?.control) ?? null;
  const takes = (x: number, y: number) => { const n = document.elementFromPoint(x, y); return !!n && (n === el || el.contains(n) || control(n) === el); };
  if (!takes(cx, cy)) return null;
  // whole px out, then quarters: the edge to a quarter px each side
  const reach = (dx: number, dy: number) => {
    let d = 0;
    while (d < 60 && takes(cx + dx * (d + 1), cy + dy * (d + 1))) d++;
    while (d < 60 && takes(cx + dx * (d + 0.25), cy + dy * (d + 0.25))) d += 0.25;
    return d;
  };
  return { width: reach(-1, 0) + reach(1, 0), height: reach(0, -1) + reach(0, 1) };
}

export class PersonaRun {
  readonly clock = new Clock();
  readonly patience: Patience;
  readonly chances: Chances;
  private readonly random: () => number;
  private readonly tabRandom: () => number;
  private tabbedOnPage = false;
  private backDepth = 0;
  private pending = new Set<Request>();          // not counting streams (event streams, sockets)
  private markedAt = 0;                          // wall clock
  private op?: LongOp & { startedAt: number; charged: number; weighted: number; lastAt: number; lastKind: keyof typeof WAIT_RATE; settledWall?: number };
  private underDialog?: PageExtract;
  private nativeTrigger?: NativeTrigger;           // the action that opened the browser's dialog now shown (native-dialogs.ts)
  readonly nativeDialogs: (NativeRequest & { turn: number; answered?: 'ok' | 'cancel'; replayed?: boolean })[] = [];
  readonly viewing;
  page!: Page;
  view!: PageView;
  readonly turns: TurnRecord[] = [];
  readonly pages: { url: string; title: string }[] = [];
  outcome?: Outcome;
  succeededSilently?: number;      // the action after which the success check first passed
  successTurn?: number;
  actionsUsed = 0;
  private pointer: Point = { x: 0, y: 0 };
  private hand: 'mouse' | 'keyboard' = 'mouse';
  shown = '';
  private lastStatus = 200;
  private deadEndPages = new Set<string>();
  readonly leak: LeakCheck;
  private entered = new Map<string, string>();       // field → what the persona typed or chose there, on this page
  private expectationCharged = new Set<string>();
  private comprehensionCharged = new Set<string>();   // page path | term
  private recoveredOn = new Set<string>();
  private keyElements = new Map<string, string>();   // task selector → extracted element, on this page
  private sr?: ScreenReader;
  private pendingHeard: Heard[] = [];
  private lastHeard: Heard[] = [];
  leakingTurns = 0;
  readonly scent?: GoalScent;
  readonly sideEffects: { check: number; afterAction: number }[] = [];

  constructor(readonly spec: PersonaRunSpec, private readonly context: BrowserContext) {
    const { ability, archetype } = spec;
    if (spec.task.necessity !== undefined && !(spec.task.necessity in NECESSITY))
      throw new Error(`goal ${spec.task.id}: necessity "${spec.task.necessity}" is not one of ${Object.keys(NECESSITY).join(', ')}`);
    // The profile's Patience times the goal's necessity.
    this.patience = new Patience({ max: Math.round(ability.stats.patience * NECESSITY[spec.task.necessity ?? 'want']), secondsPerPatience: ability.attention.secondsPerPatience,
      timePressure: archetype.timePressure, errorMultiplier: ability.temperament.errorMultiplier, waitMultiplier: ability.temperament.waitMultiplier,
      ...(spec.patience?.persist ? { persist: true } : {}) });
    this.chances = new Chances(seedFrom(spec.seed, 'dice'));   // renaming the stream would change every seed's draws
    this.random = mulberry32(seedFrom(spec.seed, 'scanpath'));
    this.tabRandom = mulberry32(seedFrom(spec.seed, 'tab'));
    this.viewing = viewingOf(ability);
    if (!this.srMode && !this.agentMode) this.scent = new GoalScent(scentText(spec.task));
    this.leak = new LeakCheck({ jargon: spec.jargon, ...(spec.redacted ? { redacted: spec.redacted } : {}),
      told: spec.brief ?? `${spec.task.prompt}\n${JSON.stringify(archetype.profile ?? {})}` });
  }

  private async noteKeyElements(): Promise<void> {
    const sels = this.spec.task.keyElements ?? [];
    this.keyElements = new Map();
    const resolved = await resolveSelectors(this.page, this.view.extract, sels).catch(() => sels);
    for (let i = 0; i < sels.length; i++) {
      const label = await this.page.locator(sels[i]!).first().innerText({ timeout: 500 }).catch(() => '');
      if (label) this.leak.keyLabel(label);
      if (this.view.bySelector(resolved[i]!)) this.keyElements.set(sels[i]!, resolved[i]!);
    }
  }

  private keyStates(): KeyState[] {
    const out: KeyState[] = [];
    const v = this.view;
    for (const [selector, element] of this.keyElements) {
      const el = v.bySelector(element);
      const p = el && v.last.perceived[el.id];
      if (!el || !p) continue;
      const mem = v.memory.get(element);
      const b = el.box;
      const near = Math.min(Infinity, ...v.fixations.map((f) => eccentricityDeg(Math.max(b.x - f.x, 0, f.x - b.x - b.width),
        Math.max(b.y - f.y, 0, f.y - b.y - b.height), this.viewing)));
      const centre = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      out.push({ selector, element, zone: p.zone, legible: mem?.legibleWords.size ?? 0, words: el.words.length,
        ...(v.marks.has(element) ? { mark: v.marks.get(element)! } : {}),
        misunderstood: [...(mem?.comprehension ?? [])].filter(([, r]) => !r.success).map(([t]) => t),
        nearestFixationDeg: Number(near.toFixed(2)), fontPx: el.font.sizePx,
        contrast: Number(contrastRatio(parseColor(el.color).rgb, parseColor(el.background).rgb).toFixed(2)),
        region: region9(centre, v.viewport), inFirstViewport: onFirstScreen(el, v.extract),
        ...(this.scent ? { scent: this.scent.of(el.text) ?? 0, label: el.text, ...this.headingScent(v.extract, el) } : {}) });
    }
    return out;
  }

  private turnScent(el: PerceivedElement | undefined, fixations: Fixation[], extract: PageExtract): TurnScent | undefined {
    if (!this.scent) return undefined;
    const id = fixations.find((f) => f.satisficed !== undefined)?.satisficed;
    const stop = id === undefined ? undefined : extract.elements[id];
    const out: TurnScent = {
      ...(el ? { target: { label: el.text, scent: this.scent.of(el.text) ?? 0, ...this.headingScent(extract, el) } } : {}),
      ...(stop ? { satisficed: { element: stop.selector, label: stop.text, scent: this.scent.of(stop.text) ?? 0 } } : {}),
    };
    return Object.keys(out).length ? out : undefined;
  }

  private readonly phrases = new Map<string, GoalScent>();
  private async meantLabels(seeking: string[]): Promise<Set<number> | undefined> {
    if (EXPECT_MATCH !== 'embedding' || !this.scent) return undefined;
    const els = this.view.extract.elements.filter((e) => e.words.length);
    const out = new Set<number>();
    for (const p of seeking.map((s) => s.trim()).filter(Boolean)) {
      let s = this.phrases.get(p);
      if (!s) { s = new GoalScent(p); this.phrases.set(p, s); }
      await s.prepare(els.map((e) => e.text));
      for (const e of els) if ((s.of(e.text) ?? 0) >= EXPECT_MATCH_AT) out.add(e.id);
    }
    return out;
  }

  private headingScent(extract: PageExtract, el: PerceivedElement): { heading?: { label: string; scent: number } } {
    const h = headingOf(extract.elements, el);
    return h ? { heading: { label: h.text, scent: this.scent?.of(h.text) ?? 0 } } : {};
  }

  private async checkSideEffects(): Promise<void> {
    const checks = this.spec.task.sideEffects ?? [];
    for (let i = 0; i < checks.length; i++) {
      if (this.sideEffects.some((f) => f.check === i)) continue;
      if (await checkSuccess(this.page, checks[i]!)) this.sideEffects.push({ check: i, afterAction: this.actionsUsed });
    }
  }

  get srMode(): boolean { return this.spec.ability.senses.vision === 'screenReader'; }
  // An agent user reads accessibility snapshots and acts by ref, as Playwright MCP shows a page.
  get agentMode(): boolean { return this.spec.ability.senses.vision === 'snapshot'; }
  private snapshotText = '';
  private refs = new Map<number, string>();       // e12 as shown → Playwright's ref, which may carry a frame prefix (f1e17)
  private keyRefs = new Map<string, { ref: string; named: boolean }>();
  tokensSeen = 0;                                 // about 4 characters each
  private get keyboard(): boolean { return this.srMode || this.spec.ability.senses.input === 'keyboard'; }
  // A sighted keyboard persona sees where focus is only when the focus style shows.
  private get phone(): boolean { return this.spec.ability.senses.device?.kind === 'phone' && !this.srMode && !this.agentMode; }
  private keyboardChange: 'shown' | 'hidden' | undefined;
  private keyboardUp = false;
  private get touch(): boolean { return !this.keyboard && this.spec.ability.senses.input === 'touch'; }
  private get sightedKeyboard(): boolean { return !this.srMode && this.spec.ability.senses.input === 'keyboard'; }

  // Compared against an unfocused copy beside it, removed at once. Null when focus is on the page.
  private async focusState(): Promise<{ selector: string | null; visible: boolean } | null> {
    const selectors = this.view.extract.elements.filter((e) => e.kind === 'control').map((e) => e.selector);
    return this.page.evaluate((sels) => {
      const e = document.activeElement as HTMLElement | null;
      if (!e || e === document.body || e === document.documentElement) return null;
      const pick = (s: CSSStyleDeclaration) => [s.outlineStyle === 'none' || parseFloat(s.outlineWidth) === 0 ? 'no outline' : `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`,
        s.boxShadow, s.borderColor, s.backgroundColor, s.color, s.textDecorationLine].join('|');
      const on = pick(getComputedStyle(e));
      const copy = e.cloneNode(true) as HTMLElement;
      copy.removeAttribute('id'); copy.setAttribute('aria-hidden', 'true'); copy.tabIndex = -1;
      copy.style.position = 'absolute'; copy.style.visibility = 'hidden'; copy.style.pointerEvents = 'none';
      e.after(copy);
      const off = pick(getComputedStyle(copy));
      copy.remove();
      const selector = sels.find((sel) => { try { return document.querySelector(sel) === e; } catch { return false; } }) ?? null;
      return { selector, visible: on !== off };
    }, selectors).catch(() => null);
  }

  private async focusLine(): Promise<string> {
    if (!this.sightedKeyboard || !this.tabbedOnPage) return '';
    const f = await this.focusState();
    if (!f) return '\nFocus: none of the controls shows it.';
    if (!f.visible) return '\nFocus: you can\'t see which control has it; nothing on the page is outlined.';
    const mark = f.selector ? this.view.marks.get(f.selector) : undefined;
    return mark !== undefined ? `\nFocus: the outline is on [${mark}].` : '\nFocus: something is outlined, but you can\'t make it out from here.';
  }
  private get wpm(): number { return this.spec.ability.senses.speechWpm ?? SPEECH_WPM.default; }

  private async srTarget(mark: number | undefined): Promise<PerceivedElement | undefined> {
    const sel = mark === undefined ? undefined : this.sr?.marks.get(mark);
    if (!sel) return undefined;
    // Overlap on the screen is the last resort, since under a dialog it finds what lies behind.
    const same = await this.page.evaluate(({ sel, cands }) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const nodes = new Map<Element, string>();
      for (const c of cands) { const n = document.querySelector(c); if (n && !nodes.has(n)) nodes.set(n, c); }
      for (let e: Element | null = el; e; e = e.parentElement) if (nodes.has(e)) return nodes.get(e)!;
      for (const [n, c] of nodes) if (el.contains(n)) return c;
      return null;
    }, { sel, cands: this.view.extract.elements.map((e) => e.selector) }).catch(() => null);
    if (same) return this.view.bySelector(same);
    const [resolved] = await resolveSelectors(this.page, this.view.extract, [sel]).catch(() => [undefined]);
    return resolved ? this.view.bySelector(resolved) : undefined;
  }

  private async srKeyStates(): Promise<KeyState[]> {
    const out: KeyState[] = [];
    const heardPts = new Set([...this.sr!.heardOnPage].flatMap((h) => (h.mark !== undefined ? [this.sr!.marks.get(h.mark)!] : [])));
    for (const [selector, element] of this.keyElements) {
      const el = this.view.bySelector(element);
      if (!el) continue;
      const pt = await this.page.locator(selector).first().getAttribute('data-pt', { timeout: 500 }).catch(() => null);
      const heard = !!pt && heardPts.has(`[data-pt="${pt}"]`);
      const phrase = heard ? this.sr!.heardOnPage.find((h) => h.mark !== undefined && this.sr!.marks.get(h.mark) === `[data-pt="${pt}"]`)?.phrase ?? '' : '';
      const unnamed = heard && /^(link|button)$/.test(phrase.trim());
      out.push({ selector, element, zone: heard ? 'legible' : 'missed', legible: heard && !unnamed ? el.words.length : 0, words: el.words.length,
        misunderstood: unnamed ? ['no accessible name'] : [], nearestFixationDeg: 0, fontPx: el.font.sizePx,
        contrast: Number(contrastRatio(parseColor(el.color).rgb, parseColor(el.background).rgb).toFixed(2)),
        region: region9({ x: el.box.x + el.box.width / 2, y: el.box.y + el.box.height / 2 }, this.view.viewport), inFirstViewport: onFirstScreen(el, this.view.extract) });
    }
    return out;
  }

  private async hasFocus(el: PerceivedElement): Promise<boolean> {
    return this.page.locator(el.selector).first().evaluate((n) => n === document.activeElement).catch(() => false);
  }

  get done(): boolean { return this.outcome !== undefined; }

  // maxActions is a target, not a stop: success or Patience ends a persona's run. The cap is a backstop for cost and
  // loops, at BACKSTOP times the target, or persistence mode's hard cap. An agent user's turn budget is a real limit,
  // so it stops at the target.
  get actionCap(): number { return this.spec.patience?.persist ? this.spec.patience.persistCap ?? PERSIST_CAP : this.spec.task.maxActions * (this.agentMode ? 1 : BACKSTOP); }

  // Persistence mode: the turn where a person with each budget would have quit, or null if it never ran out.
  quitPoints(): Record<Necessity, number | null> {
    // Damage before the first turn (a pop-up on arrival) is in the log but in no turn.
    const before = this.patience.log.length - this.turns.reduce((n, t) => n + t.damage.length, 0);
    let spent = this.patience.log.slice(0, before).reduce((n, d) => n + d.points, 0);
    const at = new Map<number, number>();
    for (const t of this.turns) { spent += t.damage.reduce((n, d) => n + d.points, 0); at.set(t.n, spent); }
    const out = {} as Record<Necessity, number | null>;
    for (const [need, mult] of Object.entries(NECESSITY) as [Necessity, number][]) {
      const budget = Math.round(this.spec.ability.stats.patience * mult);
      out[need] = [...at.entries()].find(([, s]) => s >= budget)?.[0] ?? null;
    }
    return out;
  }

  private glanceCount(): number {
    const n = this.spec.ability.attention.fixationsPerGlance;
    return this.patience.flustered ? flusteredAttention(n, this.spec.ability.readingMode).fixations : n;
  }

  private readingMode() {
    return this.patience.flustered ? flusteredAttention(1, this.spec.ability.readingMode).mode : this.spec.ability.readingMode;
  }

  // Playwright's click waits for the navigation it starts, so the clock starts before the action, not after it.
  private actionAt?: number;
  private async stable(): Promise<number> {
    const t0 = this.actionAt ?? Date.now();
    this.actionAt = undefined;
    const cap = t0 + RESPONSE_CAP_SEC * 1000;
    await this.page.waitForLoadState('load', { timeout: RESPONSE_CAP_SEC * 1000 }).catch(() => {});
    // No request pending for 500 ms: Playwright's networkidle, but blind to event streams and sockets, which an app may
    // hold open for good. The 500 ms of quiet is the harness's wait, not the system's.
    let quietSince = this.pending.size ? 0 : Date.now();
    while (Date.now() < cap) {
      if (this.pending.size) quietSince = 0; else if (!quietSince) quietSince = Date.now();
      if (quietSince && Date.now() - quietSince >= 500) break;
      await this.page.waitForTimeout(50);
    }
    return Math.min(RESPONSE_CAP_SEC, Math.max(0, (Date.now() - t0) / 1000 - 0.5));
  }

  private async busyState(): Promise<{ kind: 'spinner' | 'progress' | null; value?: number; quietMs: number }> {
    return this.page.evaluate(() => {
      const vis = (e: Element) => (e as HTMLElement).getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).opacity !== '0';
      const hx = (window as unknown as { __hx?: { last: number } }).__hx;
      const quietMs = hx ? performance.now() - hx.last : 1e9;
      for (const p of [...document.querySelectorAll('progress, [role=progressbar]')].filter(vis)) {
        if (p instanceof HTMLProgressElement) { if (p.hasAttribute('value')) return { kind: 'progress' as const, value: p.value / (p.max || 1), quietMs }; continue; }
        const now = p.getAttribute('aria-valuenow');
        if (now !== null) {
          const min = Number(p.getAttribute('aria-valuemin') ?? 0), max = Number(p.getAttribute('aria-valuemax') ?? 100);
          return { kind: 'progress' as const, value: (Number(now) - min) / ((max - min) || 1), quietMs };
        }
      }
      for (const r of [...document.querySelectorAll('[role=status], [aria-live]')].filter(vis)) {
        const m = /(\d{1,3})\s?%/.exec(r.textContent ?? '');
        if (m) return { kind: 'progress' as const, value: Number(m[1]) / 100, quietMs };
      }
      const busy = [...document.querySelectorAll('progress, [role=progressbar], [aria-busy=true], [class*=spinner], [class*=loader], [class*=loading]')].some(vis)
        // "Rendered 0.1 s" and "replies within a working day" are not work going on.
        || [...document.querySelectorAll('[role=status], [aria-live]')].filter(vis).some((r) => /\b(rendering|processing|loading|working(?!\s+(?:day|days|hours|week|weeks)\b)|exporting|saving|uploading|generating|preparing|please wait)\b/i.test(r.textContent ?? ''));
      return { kind: busy ? 'spinner' as const : null, quietMs };
    }).catch(() => ({ kind: null, quietMs: 1e9 }));
  }

  // Pointing at the handle and the drag are charged; a keyboard user sets it with the arrow keys.
  private async setSlider(el: PerceivedElement, target: number | string, text: string): Promise<{ resolved: string; note?: string; acted: boolean }> {
    const { min, max } = el.slider!, words = text.toLowerCase(), num = Number((words.match(/-?\d+(\.\d+)?/) ?? [])[0]);
    const want = /left|low|least|min|start|bottom|off|none/.test(words) ? min : /right|high|most|max|end|top|full/.test(words) ? max
      : /mid|half|cent/.test(words) ? (min + max) / 2 : /%/.test(words) && !Number.isNaN(num) ? min + (max - min) * num / 100
      : !Number.isNaN(num) ? Math.min(max, Math.max(min, num)) : null;
    if (want === null) return { resolved: `set [${target}]: "${text}" isn't a setting`, note: 'Give a slider a number, or a place along it: the left end, the middle, the right end.', acted: false };
    if (this.keyboard && !await this.hasFocus(el)) { const resolved = `set [${target}]: it doesn't have focus`; return { resolved, note: `${this.deadClick(resolved)} It doesn't have focus.`, acted: false }; }
    if (!this.keyboard) { await this.point(el, `[${target}]`); this.clock.add(KLM.fixation + 0.5, 'drag the handle'); }
    else this.clock.add(KLM.keystroke * 3, 'key: arrows');
    this.actionAt = Date.now();
    const loc = this.page.locator(el.selector).first();
    const native = await loc.evaluate((n) => n instanceof HTMLInputElement && n.type === 'range').catch(() => false);
    if (native) await loc.fill(String(want), { timeout: 5000 }).catch(() => {});
    else {                                                       // an ARIA slider: Home, then arrows up to it
      await loc.focus().catch(() => {}); await this.page.keyboard.press('Home');
      for (let i = 0; i < 200; i++) {
        const now = Number(await loc.getAttribute('aria-valuenow').catch(() => null));
        if (!(now < want)) break;
        await this.page.keyboard.press('ArrowRight');
      }
    }
    const got = await loc.evaluate((n) => Number(n instanceof HTMLInputElement ? n.value : n.getAttribute('aria-valuenow'))).catch(() => NaN);
    return { resolved: `set [${target}] to ${got}${got !== want ? ` (asked ${+want.toFixed(2)})` : ''}`, acted: true };
  }

  // Relative to its box; null when its centre shows, none does, or it isn't there. Scrolled into view first, as a click
  // would.
  private async visiblePoint(selector: string): Promise<{ x: number; y: number } | null> {
    const loc = this.page.locator(selector).first();
    await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
    return loc.evaluate((el) => {
      let r = el.getBoundingClientRect();
      const hits = (x: number, y: number) => { const t = document.elementFromPoint(r.left + x, r.top + y); return !!t && (t === el || el.contains(t)); };
      const find = () => {
        if (hits(r.width / 2, r.height / 2)) return null;
        for (const fy of [0.5, 0.25, 0.75, 0.1, 0.9]) for (const fx of [0.5, 0.25, 0.75, 0.1, 0.9]) if (hits(r.width * fx, r.height * fy)) return { x: r.width * fx, y: r.height * fy };
        return 'none' as const;
      };
      let p = find();
      // scrolled to the window's top edge, under a sticky bar: to its middle instead
      if (p === 'none') { el.scrollIntoView({ block: 'center' }); r = el.getBoundingClientRect(); p = find(); }
      return p === 'none' ? null : p;
    }, undefined, { timeout: 2000 }).catch(() => null);
  }

  // Playwright's tap aims in layout viewport coordinates, but a phone shows the visual viewport, which pans across a
  // wider page, so its taps land beside the control.
  // Throws, as a click does, when the control isn't on the screen or something else is on top.
  private async tapOn(selector: string, position?: { x: number; y: number }): Promise<void> {
    const loc = this.page.locator(selector).first();
    await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
    const pt = await loc.evaluate((el, p) => {
      const r = el.getBoundingClientRect(), v = window.visualViewport;
      const lx = r.left + (p ? p.x : r.width / 2), ly = r.top + (p ? p.y : r.height / 2);
      const hit = document.elementFromPoint(lx, ly);
      if (!hit || !(hit === el || el.contains(hit))) return 'covered' as const;
      const x = lx - (v?.offsetLeft ?? 0), y = ly - (v?.offsetTop ?? 0);
      return v && (x < 0 || y < 0 || x > v.width || y > v.height) ? 'off' as const : { x, y };
    }, position ?? null, { timeout: 2000 });
    if (typeof pt === 'string') throw new Error(pt === 'covered' ? 'something else is on top' : 'not on the screen');
    await this.page.touchscreen.tap(pt.x, pt.y);
  }

  private async hitArea(selector: string): Promise<{ width: number; height: number } | null> {
    await this.page.locator(selector).first().scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
    // tsx compiles with keepNames, which wraps named functions in a __name helper the page doesn't have
    await this.page.evaluate('globalThis.__name ??= (f) => f').catch(() => {});
    return this.page.locator(selector).first().evaluate(hitAreaInPage, undefined, { timeout: 2000 }).catch(() => null);
  }

  private async coveredBy(selector: string): Promise<string | null> {
    return this.page.locator(selector).first().evaluate((el, kb) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!top || el === top || el.contains(top)) return null;
      if (top.id === kb) return "the phone's keyboard";
      const text = (top.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 30);
      return `${top.tagName.toLowerCase()}${top.className && typeof top.className === 'string' ? `.${top.className.trim().split(/\s+/).join('.')}` : ''}${text ? ` "${text}"` : ''}`;
    }, KEYBOARD_ID, { timeout: 2000 }).catch(() => null);
  }

  // Playwright's clock is paused while the model thinks and run forward by the simulated cost of each glance, decision,
  // movement and keystroke; after an action it runs in real time, charged as response. So a notice that goes after 4 s
  // is there for 4 simulated seconds. During a long operation the page keeps real time: the work may be on a server,
  // which no clock in the page can stop.
  private get pageClock(): boolean { return this.spec.pageClock !== false && !this.agentMode; }
  private pageEpoch?: number;                    // page time (ms) at simulated second 0
  private frozen?: true;
  private async pageNow(): Promise<number> { return this.page.evaluate(() => Date.now()).catch(() => NaN); }
  private async catchUp(): Promise<void> {
    if (!this.pageClock || this.op) return;
    const now = await this.pageNow(); if (Number.isNaN(now)) return;
    // Where the page has run ahead (real time while it worked, a long operation, a new document), it is now.
    const due = this.pageEpoch === undefined ? -1 : Math.round(this.pageEpoch + this.clock.seconds * 1000 - now);
    if (due < 0 || due > 60_000) { this.pageEpoch = now - this.clock.seconds * 1000; return; }
    if (due >= 1) await this.page.clock.runFor(due).catch(() => {});
  }
  // During a long operation the page keeps real time; it is watched while the model thinks and paused the moment the
  // work is done, so what finishing shows is there when the persona looks.
  private opWatch?: { stop: boolean; done: Promise<void> };
  private watchOp(): void {
    const w = { stop: false, done: Promise.resolve() };
    w.done = (async () => {
      while (!w.stop && this.op) {
        await new Promise((res) => setTimeout(res, 250));
        if (w.stop || !this.op) return;
        const b = await this.busyState();
        if (!b.kind && this.pending.size === 0 && b.quietMs >= 300) {
          const now = await this.pageNow();
          if (!Number.isNaN(now)) await this.page.clock.pauseAt(now + 1).catch(() => {});
          this.op.settledWall = Date.now(); this.frozen = true; return;
        }
      }
    })();
    this.opWatch = w;
  }
  private async freeze(): Promise<void> {
    if (!this.pageClock) return;
    if (this.op) { this.watchOp(); return; }
    await this.catchUp();
    const now = await this.pageNow(); if (Number.isNaN(now)) return;
    await this.page.clock.pauseAt(now + 1).catch(() => {});
    this.frozen = true;
  }
  private async thaw(): Promise<void> {
    if (this.opWatch) { this.opWatch.stop = true; await this.opWatch.done; this.opWatch = undefined; }
    if (!this.pageClock || !this.frozen) return;
    await this.catchUp();
    await this.page.clock.resume().catch(() => {});
    this.frozen = undefined;
  }

  private async markAction(): Promise<void> {
    this.markedAt = Date.now();
    await this.page.evaluate(() => { const w = window as unknown as { __hx?: { mark: number; first: number | null; texts: unknown[] } }; if (w.__hx) { w.__hx.mark = performance.now(); w.__hx.first = null; w.__hx.texts = []; } }).catch(() => {});
  }

  private async flashes(selector?: string): Promise<{ text: string; matches: boolean }[]> {
    return this.page.evaluate((sel) => {
      const w = window as unknown as { __hx?: { texts: [Element, string][] } };
      const seen = new Set<string>(), out: { text: string; matches: boolean }[] = [];
      for (const [el, text] of w.__hx?.texts ?? []) {
        const now = (el as HTMLElement).innerText?.replace(/\s+/g, ' ').trim() ?? '';
        if (!el.isConnected || now.includes(text) || seen.has(text)) continue;
        seen.add(text);
        let matches = false;
        try { matches = !!sel && !!el.closest(sel); } catch {}
        out.push({ text, matches });
      }
      return out;
    }, selector).catch(() => []);
  }

  // Seconds from the action to the first DOM change, or null if nothing changed (or a new document loaded).
  private async firstResponse(): Promise<number | null> {
    return this.page.evaluate(() => { const w = window as unknown as { __hx?: { mark: number; first: number | null } }; return w.__hx && w.__hx.first !== null ? (w.__hx.first - w.__hx.mark) / 1000 : null; }).catch(() => null);
  }

  private chargeOp(): void {
    if (!this.op) return;
    const expected = this.spec.task.expectedWaitSec ?? 0;
    const due = Math.floor(Math.max(0, this.op.weighted - 2 - expected) / 2);
    if (due > this.op.damage) {
      const shown = [...new Set(this.op.feedback)].join(', ');
      this.op.damage += this.patience.waitDamage(due - this.op.damage, `waited ${((Date.now() - this.op.startedAt) / 1000).toFixed(0)} s; shown: ${shown}`, this.clock.seconds);
    }
  }

  // Waits at most LONG_OP_CHECK_SEC, so the persona can check back.
  private async waitForOp(): Promise<{ settled: boolean; line: string }> {
    const op = this.op!;
    const until = Math.min(op.startedAt + LONG_OP_CAP_SEC * 1000, Date.now() + LONG_OP_CHECK_SEC * 1000);
    let now = op.settledWall ?? Date.now();
    op.weighted += ((now - op.lastAt) / 1000) * WAIT_RATE[op.lastKind];
    op.lastAt = now;
    let settled = false, last = { kind: op.lastKind as keyof typeof WAIT_RATE, value: undefined as number | undefined };
    if (op.settledWall) settled = true;
    while (!settled && Date.now() < until) {
      await this.page.waitForTimeout(500);
      const b = await this.busyState();
      now = Date.now();
      op.weighted += ((now - op.lastAt) / 1000) * WAIT_RATE[op.lastKind];
      op.lastAt = now;
      op.lastKind = b.kind ?? 'none';
      op.feedback.push(op.lastKind);
      last = { kind: op.lastKind, value: b.value };
      if (!b.kind && this.pending.size === 0 && b.quietMs >= 1000) { settled = true; break; }
    }
    const elapsed = ((op.settledWall ?? Date.now()) - op.startedAt) / 1000;
    this.clock.add(elapsed - op.charged, 'wait: for the page to finish');
    op.charged = elapsed;
    this.chargeOp();
    if (settled) op.settledSec = Number(elapsed.toFixed(1));
    const line = settled ? `It finishes after about ${Math.round(elapsed)} s.`
      : elapsed >= LONG_OP_CAP_SEC ? `It's still working after ${Math.round(elapsed / 60)} minutes.`
      : `It's still working${last.kind === 'progress' && last.value !== undefined ? `: the progress bar is at ${Math.round(last.value * 100)} %` : last.kind === 'spinner' ? ': a spinner is turning' : ''}.`;
    return { settled: settled || elapsed >= LONG_OP_CAP_SEC, line };
  }

  // A key press can start a navigation after it returns: extraction then meets a destroyed context or a DOM being
  // replaced. Wait for the new page and try again.
  private async extract(): Promise<PageExtract> {
    for (let i = 0; ; i++) {
      try {
        // Once per document the page clock runs a second before the first look, uncharged, so what a page adds on a
        // timer at load is there.
        if (this.pageClock && !this.op && await this.page.evaluate(() => { const w = window as unknown as { __hxSettled?: true }; const was = !!w.__hxSettled; w.__hxSettled = true; return !was; }).catch(() => false)) {
          await this.page.clock.runFor(1000).catch(() => {});
          if (this.pageEpoch !== undefined) this.pageEpoch += 1000;
        }
        if (this.phone) {
          const kb = await this.page.evaluate(syncKeyboardInPage, { share: KEYBOARD_SHARE, id: KEYBOARD_ID }).catch(() => 'down' as const);
          if (kb === 'shown' || kb === 'hidden') this.keyboardChange = kb;
          this.keyboardUp = kb === 'shown' || kb === 'up';
        }
        // Entrances finish first: what fades or slides in is what a person sees. Finite animations only, 1.5 s at most
        // by homunculus's own timer (the page's may be paused); endless ones are left running.
        await Promise.race([
          this.page.evaluate(() => Promise.all(document.getAnimations()
            .filter((a) => a.playState === 'running' && Number.isFinite(Number(a.effect?.getComputedTiming().endTime)))
            .map((a) => a.finished.catch(() => {})))).catch(() => {}),
          new Promise((r) => setTimeout(r, 1500)),
        ]);
        const e = await extractPage(this.page, this.srMode ? 'ear' : 'sight', this.phone);
        // Under the keyboard nothing shows: on a phone the extraction's viewport is the visual viewport, which the
        // keyboard shrinks to end at its top edge (phone-keyboard.ts).
        // What moves, for a persona that sees: told, not looked at (motion.ts).
        if (!this.srMode && !this.agentMode) e.motion = await extractMotion(this.page, e.elements.map((x) => x.selector));
        await this.scent?.prepare(e.elements.map((x) => x.text));
        return e;
      } catch (e) {
        if (i >= 3 || !/context was destroyed|navigat|not of type 'Element'/i.test(String(e))) throw e;
        await this.page.waitForLoadState('load', { timeout: RESPONSE_CAP_SEC * 1000 }).catch(() => {});
      }
    }
  }

  private signature(e: PageExtract): string {
    return `${e.url}|${e.scroll.y}|${e.elements.map((x) => `${x.selector}:${x.text}${x.checked === undefined ? '' : x.checked ? ':on' : ':off'}${x.slider ? `:${x.slider.value}` : ''}`).join('|')}`;
  }

  // The browser's confirm, alert or prompt that the page asked for since the last look, drawn in the page; null if none.
  // trigger is what the persona did just before, done again if they press OK.
  private async showNative(trigger: NativeTrigger | undefined): Promise<NativeRequest | null> {
    const req = await this.page.evaluate(showNativeDialogInPage, NATIVE_DIALOG_ID).catch(() => null);
    if (req) { this.nativeTrigger = trigger; this.nativeDialogs.push({ ...req, turn: this.actionsUsed }); }
    return req;
  }

  // After OK on a stand-in: the action that opened it, again, off the clock, so the page's call now returns OK.
  private async replayNative(): Promise<boolean> {
    const t = this.nativeTrigger, last = this.nativeDialogs.at(-1);
    this.nativeTrigger = undefined;
    if (last) last.answered = 'ok';
    if (!t) return false;
    if (t.kind === 'click') {
      await this.page.locator(t.selector).first().evaluate((n) => (n as HTMLElement).click(), undefined, { timeout: 5000 }).catch(() => {});
    } else {
      if (t.focus) await this.page.locator(t.focus).first().focus({ timeout: 2000 }).catch(() => {});
      await this.page.keyboard.press(t.key).catch(() => {});
    }
    if (last) last.replayed = true;
    return true;
  }

  // A dialog counts as its own page.
  private dialog: string | null = null;
  private async openDialog(): Promise<string | null> {
    return this.page.evaluate(() => {
      const d = [...document.querySelectorAll<HTMLElement>('dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]')]
        .find((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden');
      if (!d) return null;
      const by = d.getAttribute('aria-labelledby');
      return d.getAttribute('aria-label') || (by && document.getElementById(by)?.textContent?.trim()) || d.querySelector('h1, h2, h3')?.textContent?.trim() || 'a dialog';
    }).catch(() => null);
  }

  private async focusOnElement(): Promise<boolean> {
    return this.page.evaluate(() => !!document.activeElement && document.activeElement !== document.body).catch(() => false);
  }

  private async errorsShown(): Promise<number> {
    // Only what shows: a hidden alert waiting for its error is not an error yet.
    return this.page.evaluate(() => [...document.querySelectorAll('[role=alert], [aria-invalid=true]')].filter((e) => (e as HTMLElement).getClientRects().length > 0).length).catch(() => 0);
  }

  private path(url: string): string { try { return new URL(url).pathname; } catch { return url; } }

  private apiWhyNot(): string {
    const log = requestsOf(this.page);
    const apis: Extract<SuccessCheck, { kind: 'api' }>[] = [];
    const walk = (c: SuccessCheck | undefined) => { if (!c) return; if (c.kind === 'api') apis.push(c); if (c.kind === 'all' || c.kind === 'any') c.checks.forEach(walk); };
    walk(this.spec.task.success);
    return log && apis.length ? ` (${apis.map((c) => whyNot(log, c)).join('; ')})` : '';
  }

  async start(): Promise<string> {
    logRequests(this.context);
    this.page = await this.context.newPage();
    if (this.pageClock) await this.page.clock.install();
    this.page.on('response', (r) => { if (r.request().isNavigationRequest() && r.frame() === this.page.mainFrame()) this.lastStatus = r.status(); });
    // An event stream or socket stays open by design: not a pending request.
    this.page.on('request', (r) => { if (!['eventsource', 'websocket'].includes(r.resourceType())) this.pending.add(r); });
    this.page.on('requestfinished', (r) => { this.pending.delete(r); });
    this.page.on('requestfailed', (r) => { this.pending.delete(r); });
    // The first and last DOM change after an action: the first visible response, and whether the page is still busy.
    await this.page.addInitScript(() => {
      const w = window as unknown as { __hx: { mark: number; first: number | null; last: number; texts: [Element, string][] } };
      w.__hx = { mark: 0, first: null, last: 0, texts: [] };
      // and the short texts that appear after it, so a label that flashes ("Copied" for 1.5 s) is still seen when the
      // look comes after the page settles
      new MutationObserver((records) => {
        const n = performance.now(); w.__hx.last = n; if (w.__hx.first === null && n >= w.__hx.mark) w.__hx.first = n;
        for (const r of records) {
          if (r.type === 'attributes') continue;
          const el = r.target.nodeType === 1 ? r.target as Element : r.target.parentElement;
          const text = (el as HTMLElement | null)?.innerText?.replace(/\s+/g, ' ').trim();
          if (el && text && text.length <= 60 && w.__hx.texts.length < 200) w.__hx.texts.push([el, text]);
        }
      }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    // confirm, alert and prompt are drawn in the page, where a persona can see and answer them (native-dialogs.ts).
    // tsx compiles with keepNames, which wraps their inner functions in a __name helper the page doesn't have.
    await this.page.addInitScript('globalThis.__name ??= (f) => f;');
    await this.page.addInitScript(NATIVE_DIALOG_INIT);
    // The link is opened in the same tab so sign-in kept in sessionStorage survives, before the clock starts.
    if (this.spec.task.setup?.loginUrl) {
      await this.page.goto(new URL(this.spec.task.setup.loginUrl, this.spec.task.startUrl).href);
      await this.page.waitForLoadState('networkidle').catch(() => {});
      await this.page.waitForTimeout(300);
    }
    await this.page.goto(this.spec.task.startUrl);
    const response = await this.stable();
    this.clock.add(response, 'response: first load');
    await this.showNative(undefined);
    const extract = await this.extract();
    this.view = new PageView(this.spec.ability, this.spec.archetype, this.spec.jargon, this.viewing, this.chances, this.random, extract, this.scent);
    this.pages.push({ url: extract.url, title: extract.title });
    this.dialog = await this.openDialog();
    if (this.dialog) this.patience.damage('interruption', `"${this.dialog}" opened as the page loaded`, this.clock.seconds);
    this.pointer = { x: extract.viewport.width / 2, y: extract.viewport.height / 2 };
    await this.noteKeyElements();
    await this.freeze();
    this.shown = await this.openTurn(true);
    return this.shown;
  }

  private async openTurn(newPage: boolean, lookAt?: Point[], seeking?: string[]): Promise<string> {
    if (this.srMode) return this.openHeard(newPage);
    if (this.agentMode) return this.openSnapshot();
    const meant = seeking?.length ? await this.meantLabels(seeking) : undefined;
    const g = this.view.glance({ newPage, count: this.glanceCount(), flustered: this.patience.flustered, ...(lookAt ? { lookAt } : {}), ...(seeking?.length ? { seeking } : {}),
      ...(meant?.size ? { meant } : {}) });
    const seconds = g.fixations.length * KLM.fixation;
    this.clock.add(seconds, `glance: ${g.fixations.length} fixations`);
    this.view.secondsOnPage += seconds;
    // Once per term per page: a dialog closing, or a page met again, doesn't charge it twice.
    for (const f of g.newComprehensionFailures) {
      const key = `${this.path(this.view.extract.url)}|${f.term}`;
      if (this.comprehensionCharged.has(key)) continue;
      this.comprehensionCharged.add(key);
      this.patience.damage('comprehension_failed', this.view.describeTerm(f.selector, f.term), this.clock.seconds);
    }
    if (lookAt && g.fruitless) this.patience.damage('fruitless_look', 'a look that found nothing new', this.clock.seconds);
    const url = this.view.extract.url;
    // A dead end is about the page, not the persona's perception: an error status, or no control anywhere on it.
    const controls = this.view.extract.elements.filter((e) => e.kind === 'control');
    if ((this.lastStatus >= 400 || controls.length === 0) && !this.deadEndPages.has(url)) {
      this.deadEndPages.add(url);
      this.patience.damage('dead_end', this.lastStatus >= 400 ? `HTTP ${this.lastStatus}` : 'no next step in view', this.clock.seconds);
    }
    this.patience.tick(this.clock.seconds);
    this.leak.perceive(this.readableText());
    return this.view.observation(this.patience.feeling()).text + await this.focusLine();
  }

  // Cut at the profile's snapshot budget, as agent harnesses cut long pages. No glance, no chances, no time drain.
  private async openSnapshot(): Promise<string> {
    // Key elements' refs first: any snapshot replaces the page's ref table, so the page's own must come last, or the
    // refs the agent is shown stop resolving.
    this.keyRefs = new Map();
    for (const selector of this.keyElements.keys()) {
      const own = await this.page.locator(selector).first().ariaSnapshot({ mode: 'ai', timeout: 1000 }).catch(() => '');
      const ref = /\[ref=(\w+)\]/.exec(own)?.[1];
      if (ref) this.keyRefs.set(selector, { ref, named: /"[^"]+"/.test(own.split('\n')[0] ?? '') });
    }
    // Refs are shown as e1, e2 … in order, whatever frame prefix Playwright gives them after a navigation.
    this.refs = new Map();
    const full = (await this.page.ariaSnapshot({ mode: 'ai' }).catch(() => '')).replace(/\[ref=([\w]+)\]/g, (_, ref: string) => {
      const n = this.refs.size + 1; this.refs.set(n, ref); return `[ref=e${n}]`;
    });
    const budget = this.spec.ability.agent?.snapshotTokens ?? 8000;
    const cut = full.length > budget * 4;
    const shown = cut ? full.slice(0, Math.max(0, full.lastIndexOf('\n', budget * 4))) : full;
    this.snapshotText = shown;
    this.tokensSeen += Math.ceil(shown.length / 4);
    return [`- Page URL: ${this.page.url()}`, `- Page Title: ${await this.page.title().catch(() => '')}`, '- Page Snapshot:', '```yaml', shown, '```',
      ...(cut ? [`(Snapshot cut at about ${budget} tokens; about ${Math.ceil((full.length - shown.length) / 4)} more were not shown.)`] : [])].join('\n');
  }

  private async agentTarget(ref: number | undefined): Promise<PerceivedElement | undefined> {
    if (ref === undefined) return undefined;
    const real = this.refs.get(ref);
    if (!real) return undefined;
    const marked = await this.page.getByRef(real).evaluate((e, r) => { e.setAttribute('data-hx-ref', r); return true; }, `e${ref}`).catch(() => false);
    if (!marked) return undefined;
    const [resolved] = await resolveSelectors(this.page, this.view.extract, [`[data-hx-ref="e${ref}"]`]).catch(() => [undefined]);
    return resolved ? this.view.bySelector(resolved) : undefined;
  }

  private async agentKeyStates(): Promise<KeyState[]> {
    const out: KeyState[] = [];
    for (const [selector, element] of this.keyElements) {
      const el = this.view.bySelector(element);
      if (!el) continue;
      const key = this.keyRefs.get(selector);
      const shownAs = key ? [...this.refs.entries()].find(([, r]) => r === key.ref)?.[0] : undefined;
      const seen = shownAs !== undefined && this.snapshotText.includes(`[ref=e${shownAs}]`);
      const named = seen && !!key?.named;
      out.push({ selector, element, zone: seen ? 'legible' : 'missed', legible: named ? el.words.length : 0, words: el.words.length,
        misunderstood: seen && !named ? ['no accessible name'] : [], nearestFixationDeg: 0, fontPx: el.font.sizePx,
        contrast: Number(contrastRatio(parseColor(el.color).rgb, parseColor(el.background).rgb).toFixed(2)),
        region: region9({ x: el.box.x + el.box.width / 2, y: el.box.y + el.box.height / 2 }, this.view.viewport), inFirstViewport: onFirstScreen(el, this.view.extract) });
    }
    return out;
  }

  // Screen-reader mode: on a new page the reader starts reading; otherwise the persona hears what its last action
  // announced. Time goes at speech rate. No glance, no chances of noticing.
  private srRescoped = false;
  private async openHeard(newPage: boolean): Promise<string> {
    const rescoped = this.srRescoped;
    this.srRescoped = false;
    if ((newPage && !rescoped) || !this.sr) {
      this.sr ??= new ScreenReader(this.page);
      await this.sr.attach();
      this.pendingHeard.push(...await this.sr.sayAll(SAY_ALL_SEC, this.wpm));
    }
    const heard = this.pendingHeard;
    this.pendingHeard = [];
    const words = heard.reduce((n, h) => n + h.phrase.split(/\s+/).length, 0);
    if (words) this.clock.add(speechSec(words, this.wpm), `speech: ${words} words`);
    const url = this.view.extract.url;
    const controls = this.view.extract.elements.filter((e) => e.kind === 'control');
    if ((this.lastStatus >= 400 || controls.length === 0) && !this.deadEndPages.has(url)) {
      this.deadEndPages.add(url);
      this.patience.damage('dead_end', this.lastStatus >= 400 ? `HTTP ${this.lastStatus}` : 'no next step on the page', this.clock.seconds);
    }
    this.patience.tick(this.clock.seconds);
    this.lastHeard = heard;
    this.leak.perceive(heard.map((h) => h.phrase).join('\n'));
    return observationText(this.view.extract.title, heard, this.patience.feeling(), newPage && !rescoped);
  }

  private readableText(): string {
    if (this.srMode) return this.lastHeard.map((h) => h.phrase).join('\n');
    if (this.agentMode) return this.snapshotText;
    const out: string[] = [];
    for (const p of this.view.last.perceived) {
      if (p.zone !== 'legible' && p.zone !== 'partial') continue;
      const el = this.view.extract.elements[p.id]!;
      // Icons and images have no words; their "legible" index 0 stands for the glyph.
      out.push(p.legibleWords.flatMap((i) => (el.words[i] ? [el.words[i].text] : [])).join(' '));
    }
    return out.join('\n');
  }

  private readableStems(): Set<string> {
    return new Set((this.readableText().toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem));
  }

  private target(turn: Turn): PerceivedElement | undefined {
    if (turn.action.target === undefined) return undefined;
    return this.view.visibleMarks().get(turn.action.target);
  }

  private async point(el: PerceivedElement, what: string): Promise<void> {
    if (this.hand === 'keyboard') { this.clock.add(KLM.homing, 'homing: to the mouse'); this.hand = 'mouse'; }
    const box = { ...el.box, x: el.box.x - this.view.viewport.x, y: el.box.y - this.view.viewport.y };
    this.clock.add(pointingSec(this.pointer, box, this.spec.ability.senses.input), `point: ${what}`);
    this.pointer = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await this.catchUp();
  }

  // The browser really clicks, types and tabs, so a custom control works or fails on its own, with no chance drawn.
  private async interact(el: PerceivedElement): Promise<Check | null> {
    const touch = this.spec.ability.senses.input === 'touch';
    if (!touch) return null;
    // The area that takes the tap, not the element's box: a checkbox's whole label card, a clear ring round a small
    // button.
    const hit = await this.hitArea(el.selector);
    const side = Math.min(hit ? Math.round(hit.width) : el.box.width, hit ? Math.round(hit.height) : el.box.height);
    const effects: Effect[] = [];
    if (touch && side < 24) effects.push({ name: `touch target ${Math.floor(side)} px, under 24`, points: 45 });
    else if (touch && side < 44) effects.push({ name: `touch target ${Math.floor(side)} px, under 44`, points: 65 });
    if (!effects.length) return null;
    const hardest = effects.reduce((a, b) => (b.points < a.points ? b : a));
    const stat = this.spec.ability.stats.techFluency * POINTS_PER_STAT;
    return this.chances.check({ check: 'operating', subject: el.selector,
      effects: [{ name: effects.map((f) => f.name).join('; '), points: hardest.points }, ...(stat ? [{ name: 'how at home with technology', points: stat }] : [])] });
  }

  private deadClick(why: string): string {
    this.patience.damage('dead_click', why, this.clock.seconds);
    return 'Nothing happened.';
  }

  async act(turn: Turn): Promise<string> {
    if (this.done) return `${OUTCOME_TEXT[this.outcome!]} The test is over. Stop here.`;
    const clockFrom = this.clock.log.length, damageFrom = this.patience.log.length, checksFrom = this.chances.log.length;
    const shown = this.shown;
    const fixations = [...this.view.last.fixations];
    const viewportY = this.view.viewport.y;
    const extractBefore = this.view.extract;
    const keys = this.srMode ? await this.srKeyStates() : this.agentMode ? await this.agentKeyStates() : this.keyStates();
    const keyElementsBefore = new Set(this.keyElements.values());
    const pathBefore = this.path(this.page.url());
    this.clock.add(KLM.decide, 'decide');
    this.actionsUsed++;
    const before = this.signature(this.view.extract);
    const errorsBefore = await this.errorsShown();
    const a = turn.action.type === 'read' && turn.action.target === undefined && regionsFrom(turn.action.text ?? '').length
      ? { ...turn.action, type: 'look' as const } : turn.action;
    const leaks = this.agentMode ? [] : this.leak.check(turn);   // an agent user is the real thing: nothing to leak
    if (leaks.length) this.leakingTurns++;
    let resolved = '', note = '', lookAt: Point[] | undefined, pageAction = false, backtrack = false;
    let endedOp: LongOp | undefined, busyLine = '';
    let trigger: NativeTrigger | undefined;   // this action, to do again if it opens a browser dialog and OK is pressed
    if (this.op && turn.action.type !== 'wait') {
      if (this.op.settledWall && this.op.settledSec === null) this.op.settledSec = Number(((this.op.settledWall - this.op.startedAt) / 1000).toFixed(1));
      const { startedAt: _s, charged: _c, weighted: _w, lastAt: _l, lastKind: _k, settledWall: _sw, ...rest } = this.op;
      endedOp = rest; this.op = undefined;
    }
    await this.thaw();
    await this.markAction();

    const el = this.srMode ? await this.srTarget(a.target) : this.agentMode ? await this.agentTarget(a.target) : this.target(turn);
    const needsTarget = ['click', 'hover', 'type', 'select', 'read', 'focus'].includes(a.type);
    const focusedBefore = this.sr ? await this.sr.focusedPt() : null;
    const hadFocus = this.keyboard ? await this.focusOnElement() : false;
    if (this.srMode && ['look', 'read', 'scroll', 'hover'].includes(a.type)) {
      resolved = `${a.type}: not available by screen reader`;
      note = 'You can\'t see the page. Move with the screen reader (sr) or the keyboard (focus, press).';
    } else if (this.agentMode && ['look', 'read', 'sr', 'focus'].includes(a.type)) {
      resolved = `${a.type}: not available to a snapshot agent`;
      note = 'That action isn\'t available. Use click, type, select, press, hover, scroll, back, navigate, wait, done or give_up.';
    } else if (a.type === 'navigate' && !this.agentMode) {
      resolved = 'navigate: not available to a persona';
      note = 'You can only use what is on the page.';
    } else if (a.type === 'hover' && this.touch) {
      resolved = 'hover: not on a touchscreen';
      note = 'There is no hovering on a touchscreen: your finger taps, or it doesn\'t.';
    } else if (needsTarget && !el) {
      resolved = `dead click: no mark [${a.target ?? '?'}] in the observation`;
      note = this.deadClick(resolved);
    } else switch (a.type) {
      case 'look': {
        const target = a.target !== undefined ? this.view.visibleMarks().get(a.target) : undefined;
        // Marks named in the text are looked at, up to three, before any region it names.
        const named = !target && a.text ? [...a.text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])).filter((n, i, all) => all.indexOf(n) === i)
          .flatMap((n) => { const el = this.view.visibleMarks().get(n); return el ? [{ n, el }] : []; }).slice(0, 3) : [];
        const regions = !target && !named.length && a.text ? regionsFrom(a.text) : [];
        lookAt = target ? this.view.aimAt(target) : named.length ? named.flatMap(({ el }) => this.view.aimAt(el).slice(0, 1))
          : regions.length ? regions.map((r) => this.view.regionPoint(r)) : undefined;
        resolved = lookAt ? `look at ${target ? `[${a.target}]` : named.length ? named.map(({ n }) => `[${n}]`).join(', ') : regions.join(', ')}` : 'look at nothing recognisable';
        if (lookAt) note = `You look at ${target || named.length === 1 ? 'it' : named.length ? 'them' : regionsPhrase(regions)}.${this.spec.task.seesPictures && this.view && !this.srMode && !this.agentMode ? ' What you see there comes with this as a picture.' : ''}`;
        else note = 'You look around, but you need a mark number or a part of the page, such as "left" or "top right".';
        break;
      }
      case 'read': {
        const mode = this.readingMode();
        const words = el!.words.length;
        // The chance of reading it all: 65 to start, less for length and small text, more for what the person knows.
        const effects: Effect[] = [{ name: 'to start', points: 65 }];
        if (Math.floor(words / 40) > 0) effects.push({ name: `${words} words`, points: -5 * Math.floor(words / 40) });
        if (el!.font.sizePx < 14) effects.push({ name: `${el!.font.sizePx} px text`, points: -10 });
        if (this.spec.archetype.domainKnowledge) effects.push({ name: 'what the person knows', points: this.spec.archetype.domainKnowledge * POINTS_PER_STAT });
        const full = this.chances.check({ check: 'reading', subject: el!.selector, effects,
          tries: mode === 'skim' ? 'both needed' : mode === 'thorough' ? 'second chance' : 'one' });
        const sentences = el!.text.split(/(?<=[.!?])\s+/);
        const got = full.success ? el!.text : mode === 'skim' ? sentences[0]! : mode === 'normal' ? sentences.slice(0, 2).join(' ') : el!.text;
        const n = got.split(/\s+/).length;
        this.clock.add(readingSec(n, mode, this.spec.ability.readingWpm) * (mode === 'thorough' && !full.success ? 2 : 1), `read: ${n} words`);
        this.view.learn(el!.selector, el!.words.map((_, i) => i).slice(0, full.success ? undefined : n));
        resolved = `read [${a.target}]: ${full.success ? 'all' : `${n} of ${words} words`}`;
        note = `You read [${a.target}]: "${got}"${full.success || got === el!.text ? '' : ' …'}`;
        break;
      }
      case 'click': {
        // A native drop-down opens its list in browser chrome, outside the page: show the options instead of calling it
        // a dead click.
        if (el!.role === 'combobox' && el!.tag === 'select') {
          if (!this.keyboard) await this.point(el!, `[${a.target}]`);
          const options = await this.page.locator(el!.selector).first().evaluate((s) => [...(s as HTMLSelectElement).options].map((o) => o.text)).catch(() => [] as string[]);
          this.clock.add(readingSec(options.join(' ').split(/\s+/).length, this.readingMode(), this.spec.ability.readingWpm), `read: ${options.length} options`);
          resolved = `open the list in [${a.target}]`;
          note = `The list opens: ${options.map((o) => `"${o}"`).join(', ')}. Use select with the option you want.`;
          break;
        }
        if (this.keyboard) {
          // A screen reader activates the element on its reading cursor, as NVDA does in browse mode, even if Tab can't
          // reach it: its Enter ticks a checkbox, where a browser's Enter doesn't.
          if (this.srMode) {
            const focused = await this.hasFocus(el!);
            this.clock.add(KLM.keystroke, focused ? 'key: Enter' : 'key: Enter on the reading cursor');
            this.actionAt = Date.now();
            // a click on the element itself, not at a screen point, so an overlay over it doesn't take it
            await this.page.locator(el!.selector).first().evaluate((n) => (n as HTMLElement).click(), undefined, { timeout: 5000 }).catch(() => {});
            await this.page.waitForEvent('framenavigated', { timeout: 300 }).catch(() => {});
            pageAction = true;
            trigger = { kind: 'click', selector: el!.selector };
            resolved = `activate [${a.target}] ${focused ? '' : 'from the reading cursor '}${el!.selector}`;
            break;
          }
          if (!await this.hasFocus(el!)) { resolved = `click [${a.target}]: it doesn't have focus`; note = `${this.deadClick(resolved)} It doesn't have focus.`; break; }
          this.clock.add(KLM.keystroke, 'key: Enter');
          this.actionAt = Date.now();
          await this.page.keyboard.press('Enter');
          await this.page.waitForEvent('framenavigated', { timeout: 300 }).catch(() => {});
          pageAction = true;
          trigger = { kind: 'press', key: 'Enter', focus: el!.selector };
          resolved = `activate [${a.target}] ${el!.selector}`;
          break;
        }
        await this.point(el!, `[${a.target}]`);
        const operated = await this.interact(el!);
        if (operated && !operated.success) { resolved = `click [${a.target}]: interaction failed`; note = this.deadClick(resolved); break; }
        const double = /double/i.test(a.text ?? '');
        try {
          this.actionAt = Date.now();
          // At a part of it that shows: a sticky bar or a card may cover its centre.
          const position = await this.visiblePoint(el!.selector);
          const at = position ? { position } : {};
          const loc = this.page.locator(el!.selector).first();
          if (double && this.touch) { await this.tapOn(el!.selector, position ?? undefined); await this.tapOn(el!.selector, position ?? undefined); this.clock.add(DOUBLE_CLICK_SEC, 'double-tap: the second tap'); }
          else if (double) { await loc.dblclick({ timeout: 5000, ...at }); this.clock.add(DOUBLE_CLICK_SEC, 'double-click: the second press'); }
          else if (this.touch) await this.tapOn(el!.selector, position ?? undefined);
          else await loc.click({ timeout: 5000, ...at });
          pageAction = true;
          if (!double) trigger = { kind: 'click', selector: el!.selector };
          resolved = `${double ? (this.touch ? 'double-tap' : 'double-click') : this.touch ? 'tap' : 'click'} [${a.target}] ${el!.selector}`;
        } catch {
          // A press lands on what is on top, as a person's does: an overlay that closes when tapped closes.
          const over = await this.coveredBy(el!.selector);
          const centre = over ? await this.page.locator(el!.selector).first().evaluate((n) => {
            const r = n.getBoundingClientRect(), v = window.visualViewport;
            return { x: r.left + r.width / 2, y: r.top + r.height / 2, vx: r.left + r.width / 2 - (v?.offsetLeft ?? 0), vy: r.top + r.height / 2 - (v?.offsetTop ?? 0) };
          }, undefined, { timeout: 2000 }).catch(() => null) : null;
          if (over && centre) {
            if (this.touch) await this.page.touchscreen.tap(centre.vx, centre.vy).catch(() => {});
            else await this.page.mouse.click(centre.x, centre.y).catch(() => {});
            pageAction = true;
            resolved = `click [${a.target}]: covered by ${over}, so the ${this.touch ? 'tap' : 'click'} went to that`;
          } else { resolved = `click [${a.target}]: the browser could not click it${over ? `: covered by ${over}` : ''}`; note = this.deadClick(resolved); }
        }
        break;
      }
      case 'hover': {
        await this.point(el!, `[${a.target}]`);
        await this.page.locator(el!.selector).first().hover({ timeout: 5000 }).catch(() => {});
        pageAction = true;
        resolved = `hover [${a.target}]`;
        // A native tooltip (a title attribute) is drawn outside the page, so the page never shows it: after the
        // browser's delay, say what it shows.
        const tip = await this.page.locator(el!.selector).first().evaluate((n) =>
          ((n.closest('[title]') as HTMLElement | null)?.title || n.querySelector('svg > title')?.textContent || '').replace(/\s+/g, ' ').trim()).catch(() => '');
        if (tip) {
          this.clock.add(TOOLTIP_DELAY_SEC, 'wait: for the tooltip');
          this.leak.perceive(tip);
          resolved += ': a tooltip';
          note = `A tooltip appears: "${tip.slice(0, 200)}"`;
        }
        break;
      }
      case 'type': {
        if (el!.role === 'slider' && el!.slider) { const r = await this.setSlider(el!, a.target!, a.text ?? ''); resolved = r.resolved; note = r.note ?? note; pageAction = r.acted; break; }
        if (!['textbox', 'searchbox', 'combobox', 'spinbutton'].includes(el!.role)) { resolved = `type into [${a.target}]: not a text field`; note = this.deadClick(resolved); break; }
        if (this.keyboard && !await this.hasFocus(el!)) { resolved = `type into [${a.target}]: it doesn't have focus`; note = `${this.deadClick(resolved)} It doesn't have focus.`; break; }
        if (!this.keyboard) await this.point(el!, `[${a.target}]`);
        if (this.hand === 'mouse' && !this.touch) { this.clock.add(KLM.homing, 'homing: to the keyboard'); this.hand = 'keyboard'; }
        const text = a.text ?? '';
        this.clock.add(typingSec(text.length, this.touch ? PHONE_KEYSTROKE : KLM.keystroke), `type: ${text.length} characters${this.touch ? ' on the phone\'s keyboard' : ''}`);
        try {
          this.actionAt = Date.now();
          await this.page.locator(el!.selector).first().fill(text, { timeout: 5000 });
          pageAction = true; resolved = `type into [${a.target}]: "${text}"`;
          this.entered.set(el!.selector, await this.page.locator(el!.selector).first().inputValue().catch(() => text));
        }
        catch { resolved = `type into [${a.target}]: the browser could not type there`; note = this.deadClick(resolved); }
        break;
      }
      case 'select': {
        if (el!.role === 'slider' && el!.slider) { const r = await this.setSlider(el!, a.target!, a.text ?? ''); resolved = r.resolved; note = r.note ?? note; pageAction = r.acted; break; }
        if (this.keyboard && !await this.hasFocus(el!)) { resolved = `select in [${a.target}]: it doesn't have focus`; note = `${this.deadClick(resolved)} It doesn't have focus.`; break; }
        if (!this.keyboard) await this.point(el!, `[${a.target}]`);
        const native = await this.page.locator(el!.selector).first().evaluate((s) => s instanceof HTMLSelectElement).catch(() => false);
        if (!native) { resolved = `select in [${a.target}]: not a native list; it opens on a click`; note = 'It isn\'t a list you can pick from directly: click it to open it.'; break; }
        const options = await this.page.locator(el!.selector).first().evaluate((s) => [...(s as HTMLSelectElement).options].map((o) => o.text)).catch(() => [] as string[]);
        this.clock.add(choiceSec(options.length), `choose: ${options.length} options`);
        const wanted = (a.text ?? '').toLowerCase();
        const match = options.find((o) => o.toLowerCase() === wanted) ?? options.find((o) => o.toLowerCase().includes(wanted) && wanted);
        if (!match) { resolved = `select in [${a.target}]: no option like "${a.text}"`; note = 'There is no option like that.'; break; }
        this.actionAt = Date.now();
        await this.page.locator(el!.selector).first().selectOption({ label: match }).catch(() => {});
        this.entered.set(el!.selector, await this.page.locator(el!.selector).first().inputValue().catch(() => match));
        pageAction = true;
        resolved = `select "${match}" in [${a.target}]`;
        break;
      }
      case 'scroll': {
        const up = /up/i.test(a.text ?? '');
        const dy = (up ? -0.9 : 0.9) * this.view.viewport.height;
        const moved = await this.page.evaluate((d) => { const y = window.scrollY; window.scrollBy(0, d); return window.scrollY !== y; }, dy);
        // An app that scrolls a panel, not the page: the wheel over the middle of the view moves whatever scrolls under
        // it.
        if (!moved) {
          await this.page.mouse.move(this.view.viewport.width / 2, this.view.viewport.height / 2);
          await this.page.mouse.wheel(0, dy);
          await this.page.waitForTimeout(150);
        }
        this.clock.add(SCROLL_SEC, `${this.touch ? 'swipe' : 'scroll'}: ${up ? 'up' : 'down'}`);
        pageAction = true;
        resolved = `scroll ${up ? 'up' : 'down'}`;
        note = this.touch ? `You swipe the page ${up ? 'down, back towards the top' : 'up, to see further down'}.` : `You scroll ${up ? 'up' : 'down'}.`;
        break;
      }
      case 'back': {
        // Back from the run's first page has nowhere to go: the tab's blank starting page is the harness's, not the
        // persona's.
        if (this.backDepth === 0) {
          resolved = 'back: no earlier page';
          note = this.deadClick(resolved) + ' This is the first page; there is nothing to go back to.';
          break;
        }
        this.actionAt = Date.now();
        await this.page.goBack({ timeout: 10_000 }).catch(() => {});
        if (this.page.url() === 'about:blank') { await this.page.goForward({ timeout: 10_000 }).catch(() => {}); resolved = 'back: no earlier page'; note = `${this.deadClick(resolved)} There is nothing to go back to.`; break; }
        pageAction = true;
        backtrack = true;
        resolved = 'back';
        note = 'You go back.';
        break;
      }
      case 'sr': {
        const command = commandFrom(a.text ?? '');
        if (!this.sr || !command) { resolved = `sr: no command like "${a.text ?? ''}"`; note = 'The screen reader has no command like that. Try "next heading", "next link", "next form field", "next landmark", "next item" or "elements list".'; break; }
        this.clock.add(KLM.keystroke, `key: ${command}`);
        this.pendingHeard.push(...await this.sr.command(command));
        resolved = `sr ${command}`;
        break;
      }
      case 'focus': {
        // One action per five Tab stops, rounded up; outside the tab order it can't be reached. An item of a composite
        // widget (ARIA's roving tabindex) is reached by Tab to the widget, then arrows.
        const order = await this.page.locator(el!.selector).first().evaluate((target) => {
          const all = [...document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')]
            .filter((e) => e.tabIndex >= 0 && !(e as HTMLButtonElement).disabled && e.getClientRects().length > 0);
          const stopsTo = (t: Element) => {
            const i = all.indexOf(t as HTMLElement), from = all.indexOf(document.activeElement as HTMLElement);
            return i < 0 ? -1 : i >= from ? i - from : all.length - from + i;
          };
          document.querySelectorAll('[data-homunc-entry], [data-homunc-item]').forEach((e) => { e.removeAttribute('data-homunc-entry'); e.removeAttribute('data-homunc-item'); });
          const stops = stopsTo(target);
          const COMPOSITE = '[role=menubar], [role=toolbar], [role=tablist], [role=listbox], [role=menu], [role=radiogroup], [role=tree]';
          const widget = stops < 0 ? target.closest(COMPOSITE) : null;
          if (!widget) return { stops, total: all.length, arrows: 0, at: -1, across: false, widget: '' };
          const items = [...widget.querySelectorAll<HTMLElement>('[role^=menuitem], [role=tab], [role=option], [role=radio], [role=treeitem], a[href], button, input, [tabindex]')]
            .filter((e) => e.closest(COMPOSITE) === widget && !(e as HTMLButtonElement).disabled && e.getClientRects().length > 0);
          const entry = items.find((e) => e.tabIndex >= 0) ?? ((widget as HTMLElement).tabIndex >= 0 ? widget as HTMLElement : null);
          const at = items.indexOf(target as HTMLElement), from = entry ? Math.max(0, items.indexOf(entry)) : 0;
          if (!entry || at < 0) return { stops, total: all.length, arrows: 0, at: -1, across: false, widget: '' };
          entry.setAttribute('data-homunc-entry', '');
          items.forEach((e, i) => e.setAttribute('data-homunc-item', String(i)));
          const role = widget.getAttribute('role')!;
          const across = (widget.getAttribute('aria-orientation') ?? (['menubar', 'toolbar', 'tablist'].includes(role) ? 'horizontal' : 'vertical')) === 'horizontal';
          return { stops: stopsTo(entry), total: all.length, arrows: Math.abs(at - from), at, across, widget: role };
        }).catch(() => ({ stops: -1, total: 0, arrows: 0, at: -1, across: false, widget: '' }));
        if (order.stops < 0) { resolved = `focus [${a.target}]: can't reach it with Tab`; note = `${this.deadClick(resolved)} Tab never reaches it.`; break; }
        const entry = order.widget ? '[data-homunc-entry]' : el!.selector;
        // a widget that is itself the Tab stop may hand focus to an item as it arrives (Radix's menubar)
        const focusedOn = (selector: string, within = false) => this.page.locator(selector).first()
          .evaluate((n, within) => n === document.activeElement || (within && n.contains(document.activeElement))
            || (!!n.id && document.activeElement?.getAttribute('aria-activedescendant') === n.id), within).catch(() => false);
        // Real Tab presses, so a screen reader announces every element on the way. If the page's tab order differs,
        // keep pressing, up to once round every control; if focus never visits the mark, it is trapped.
        let was = focusedBefore, presses = 0;
        const visited = new Set<string>();
        const tab = async (key = 'Tab') => {
          await this.page.keyboard.press(key); presses++;
          if (key !== 'Tab') await this.page.waitForTimeout(40);         // presses closer together are lost
          if (this.sr) { const h = await this.sr.focusChange(was); this.pendingHeard.push(...h); was = await this.sr.focusedPt(); }
          visited.add(await this.page.evaluate(() => { const e = document.activeElement; return e && e !== document.body ? `${e.tagName}#${e.id}|${[...(e.parentElement?.children ?? [])].indexOf(e)}|${e.textContent?.slice(0, 40)}` : 'body'; }));
        };
        for (let i = 0; i < order.stops; i++) await tab();
        while (!await focusedOn(entry, !!order.widget) && presses < order.stops + order.total + 1) await tab();
        const tabs = presses;
        const inWidget = !!order.widget && await focusedOn(entry, true);
        // counted from the item focus arrived on (a widget may return to the item used last)
        const from = inWidget ? await this.page.evaluate(() => Number(document.activeElement?.closest('[data-homunc-item]')?.getAttribute('data-homunc-item') ?? -1)) : -1;
        const arrows = from >= 0 ? Math.abs(order.at - from) : order.arrows, forward = from >= 0 ? order.at > from : true;
        const key = order.across ? (forward ? 'ArrowRight' : 'ArrowLeft') : (forward ? 'ArrowDown' : 'ArrowUp');
        if (inWidget) for (let i = 0; i < arrows; i++) await tab(key);
        const reached = await focusedOn(el!.selector);
        if (inWidget && !reached) {
          this.actionsUsed += Math.max(1, Math.ceil(presses / 5)) - 1;
          this.clock.add(presses * KLM.keystroke, `key: Tab × ${tabs}, ${key} × ${presses - tabs}`);
          resolved = `focus [${a.target}]: Tab reaches the ${order.widget}, but ${key} doesn't reach it`;
          note = `${this.deadClick(resolved)} The arrow keys don't get there.`;
          break;
        }
        const trapped = !reached && !visited.has('body') && visited.size < order.total
          ? await this.page.evaluate(() => {
            const e = document.activeElement as HTMLElement | null;
            const region = e?.closest<HTMLElement>('dialog, [role=dialog], [role=alertdialog], form, nav, section, aside, header, footer, main');
            const modal = !!e?.closest('dialog[open], [role=dialog][aria-modal=true], [role=alertdialog]');
            const name = region ? `${region.getAttribute('aria-label') ?? region.querySelector('h1,h2,h3,legend')?.textContent?.trim() ?? region.tagName.toLowerCase()}` : 'part of the page';
            return { name, modal };
          })
          : null;
        this.actionsUsed += Math.max(1, Math.ceil(presses / 5)) - 1;
        this.clock.add(presses * KLM.keystroke, presses > tabs ? `key: Tab × ${tabs}, ${key} × ${presses - tabs}` : `key: Tab × ${presses}`);
        if (trapped) {
          resolved = `focus [${a.target}]: Tab cycles through ${visited.size} controls in "${trapped.name}" and never reaches it`;
          if (trapped.modal) note = `Tab stays inside "${trapped.name}" until it is closed.`;
          else { this.patience.damage('focus_lost', `focus trapped: ${resolved}`, this.clock.seconds); note = `Tab keeps going round "${trapped.name}" and never gets out.`; }
          break;
        }
        if (!reached) await this.page.locator(el!.selector).first().focus().catch(() => {});
        resolved = `focus [${a.target}]: ${tabs} Tab stops${presses > tabs ? `, then ${presses - tabs} × ${key} in the ${order.widget}` : ''}`;
        if (this.sightedKeyboard) {
          this.tabbedOnPage = true;
          // Without a focus style the persona can't see when to stop: focus ends one or two stops off the mark.
          if (!(await this.focusState())?.visible) {
            const off = 1 + Math.floor(this.tabRandom() * 2), back = this.tabRandom() < 0.5 && presses > off;
            for (let i = 0; i < off; i++) await this.page.keyboard.press(back ? 'Shift+Tab' : 'Tab');
            this.clock.add(off * KLM.keystroke, `key: ${back ? 'Shift+' : ''}Tab × ${off}`);
            resolved += `; no focus style shows, so focus ended ${off} stop${off > 1 ? 's' : ''} ${back ? 'short of' : 'past'} it`;
            this.patience.damage('silent_action', `${resolved}`, this.clock.seconds);
            note = 'You press Tab about as many times as it should take, but no outline shows anywhere: you can\'t tell which control has focus.';
            break;
          }
        }
        if (presses === 0) { resolved = `focus [${a.target}]: it has focus already`; note = 'Focus is on it already.'; }
        else if (!this.sr) note = 'You tab to it.';
        break;
      }
      case 'press': {
        const key = ({ enter: 'Enter', return: 'Enter', space: 'Space', tab: 'Tab', 'shift+tab': 'Shift+Tab', escape: 'Escape', esc: 'Escape',
          home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown',
          up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', arrowup: 'ArrowUp', arrowdown: 'ArrowDown',
          arrowleft: 'ArrowLeft', arrowright: 'ArrowRight' } as Record<string, string>)[(a.text ?? '').toLowerCase().replace(/\s+/g, '').replace(/key$/, '')];
        if (this.phone && /^(done|hidekeyboard|hide)$/i.test((a.text ?? '').replace(/\s+/g, ''))) {
          this.clock.add(KLM.keystroke, 'key: Done, on the phone\'s keyboard');
          await this.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.()).catch(() => {});
          pageAction = true;
          resolved = 'press Done';
          break;
        }
        if (!key) { resolved = `press: no key "${a.text ?? ''}"`; note = 'Press one of Tab, Shift+Tab, Enter, Space, Escape, Home, End, Page Up, Page Down or an arrow key.'; break; }
        this.clock.add(KLM.keystroke, `key: ${key}`);
        // Which known element has focus, read without touching the page: Enter or Space on it may open a browser dialog.
        const focusSel = key === 'Enter' || key === 'Space' ? await this.page.evaluate((sels) => sels.find((sel) => {
          try { return document.querySelector(sel) === document.activeElement; } catch { return false; }
        }), this.view.extract.elements.map((x) => x.selector)).catch(() => undefined) : undefined;
        this.actionAt = Date.now();
        await this.page.keyboard.press(key);
        if (key === 'Enter' || key === 'Space') trigger = { kind: 'press', key, ...(focusSel ? { focus: focusSel } : {}) };
        if (key === 'Tab' || key === 'Shift+Tab') this.tabbedOnPage = true;
        await this.page.waitForEvent('framenavigated', { timeout: 300 }).catch(() => {});
        pageAction = true;
        resolved = `press ${key}`;
        break;
      }
      case 'navigate': {
        const url = (() => { try { return new URL(a.text ?? '', this.page.url()).href; } catch { return ''; } })();
        if (!url) { resolved = `navigate: no URL in "${a.text ?? ''}"`; note = 'Give a URL in action.text.'; break; }
        this.actionAt = Date.now();
        await this.page.goto(url, { timeout: 10_000 }).catch(() => {});
        pageAction = true;
        resolved = `navigate ${url}`;
        break;
      }
      case 'wait': {
        if (!this.op) { this.clock.add(2, 'wait'); resolved = 'wait'; note = 'You wait.'; break; }
        const w = await this.waitForOp();
        resolved = `wait: ${w.line}`;
        note = `You wait. ${w.line}`;
        if (w.settled) {
          const { startedAt: _s, charged: _c, weighted: _w, lastAt: _l, lastKind: _k, settledWall: _sw, ...rest } = this.op;
          endedOp = rest; this.op = undefined;
        }
        break;
      }
      case 'give_up':
        if (this.spec.patience?.persist) { resolved = `give up refused (persistence mode): ${a.text ?? ''}`; note = 'You can\'t leave this: it has to get done today. Keep trying.'; break; }
        this.outcome = 'gave_up'; resolved = `give up: ${a.text ?? ''}`; break;
      case 'done': {
        // Once the check has passed, the goal was reached, even if the persona wandered off before saying so.
        const ok = this.spec.task.success ? this.succeededSilently !== undefined || await checkSuccess(this.page, this.spec.task.success) : false;
        await this.checkSideEffects();
        const side = this.sideEffects.length > 0;
        this.outcome = ok ? (side ? 'partial_success' : 'success') : 'false_success';
        resolved = `done: the success check ${ok ? 'passed' : 'failed'}${side ? ', and a side effect fired' : ''}${ok ? '' : this.apiWhyNot()}`;
        break;
      }
    }

    // OK on the stand-in for a browser dialog: the action that opened it, again and off the clock, so the page's call
    // now answers OK. Its response is timed below like any other.
    let replayed = false;
    if (pageAction && await this.page.evaluate(takeReplayInPage).catch(() => false)) {
      replayed = await this.replayNative();
      resolved += replayed ? '; the browser dialog closes and the page goes ahead' : '; OK can\'t be replayed: no action of yours opened this dialog';
    }

    await this.catchUp();
    if (this.leakingTurns >= LEAKING_TURNS_TO_VOID) { this.outcome = 'invalid'; resolved += `; run void: ${this.leakingTurns} leaking turns`; }
    let reply: string;
    if (this.done) {
      reply = `${OUTCOME_TEXT[this.outcome!]} The test is over. Stop here.`;
    } else {
      if (pageAction) {
        const response = await this.stable();
        this.clock.add(response, 'response');
        const busy = await this.busyState();
        if (busy.kind || this.pending.size > 0) {
          const kind = busy.kind ?? 'none';
          this.op = { startedTurn: this.turns.length + 1, ...(el?.selector ? { trigger: el.selector } : {}), firstResponseSec: await this.firstResponse(),
            settledSec: null, feedback: [kind], damage: 0, startedAt: this.markedAt, charged: response, weighted: response * WAIT_RATE[kind], lastAt: Date.now(), lastKind: kind };
          this.chargeOp();
          busyLine = busy.kind === 'progress' && busy.value !== undefined ? `The page is still working: a progress bar is at ${Math.round(busy.value * 100)} %.`
            : busy.kind === 'spinner' ? 'The page is still working: a spinner is turning.' : '';
        } else {
          this.patience.wait(Math.max(0, response - (this.spec.task.expectedWaitSec ?? 0)), this.clock.seconds);
        }
      }
      // An answer the replay didn't use must not answer a later dialog.
      if (replayed) await this.page.evaluate(dropAnswersInPage).catch(() => {});
      const lastNative = this.nativeDialogs.at(-1);
      if (lastNative && !lastNative.answered && !await this.page.evaluate((id) => !!document.getElementById(id), NATIVE_DIALOG_ID).catch(() => true)) {
        lastNative.answered = 'cancel';
        this.nativeTrigger = undefined;
      }
      // A browser dialog this action opened is drawn before the page is looked at, so it is what the persona sees.
      await this.showNative(trigger);
      this.keyboardChange = undefined;
      const extract = await this.extract();
      if (this.keyboardChange === 'shown') note = `${note ? `${note} ` : ''}Your phone's keyboard comes up over the bottom of the screen; press Done to put it away.`;
      else if (this.keyboardChange === 'hidden') note = `${note ? `${note} ` : ''}The keyboard goes away.`;
      const pathChanged = this.path(extract.url) !== this.path(this.view.extract.url);
      const dialogNow = await this.openDialog();
      const dialogChanged = dialogNow !== this.dialog;
      const newPage = pathChanged || dialogChanged;
      const prompted = ['click', 'press', 'type', 'select'].includes(a.type) && !pathChanged;
      if (dialogNow && dialogChanged && !prompted) this.patience.damage('interruption', `"${dialogNow}" opened without being asked for`, this.clock.seconds);
      if (this.keyboard && hadFocus && !pathChanged && a.type !== 'sr' && !await this.focusOnElement()) {
        this.patience.damage('focus_lost', `${resolved}: focus went back to the top of the page`, this.clock.seconds);
      }
      if (a.type === 'click' && pageAction && this.signature(extract) === before) note = this.deadClick(`click [${a.target}]: nothing changed`);
      if (await this.errorsShown() > errorsBefore) this.patience.damage('error', 'an error or validation message appeared', this.clock.seconds);
      if (!newPage && this.entered.size) {
        const lost: string[] = [];
        for (const [sel, value] of this.entered) {
          if (sel === el?.selector && (a.type === 'type' || a.type === 'select')) continue;
          const now = await this.page.locator(sel).first().inputValue({ timeout: 1000 }).catch(() => null);
          // Lost means emptied or replaced, not formatted: "0.3" shown back as "0.30 EV" still holds what was typed.
          const num = (t: string) => parseFloat(t.replace(/^[−–]/, '-'));
          const kept = now !== null && (now === value || (value.trim() !== '' && now.includes(value.trim())) || (!isNaN(num(value)) && num(now) === num(value)));
          if (now !== null && !kept) lost.push(sel);
        }
        if (lost.length) {
          this.patience.damage('input_lost', `${lost.length} field${lost.length > 1 ? 's' : ''} you filled in ${lost.length > 1 ? 'were' : 'was'} cleared`, this.clock.seconds);
          for (const sel of lost) this.entered.delete(sel);
        }
      }
      if (this.spec.patience?.recovery && el && keyElementsBefore.has(el.selector) && ['click', 'type', 'select'].includes(a.type)
        && !/failed|could not|not a text field|no option/.test(resolved) && !this.recoveredOn.has(pathBefore)) {
        this.recoveredOn.add(pathBefore);
        this.patience.recover(`used ${el.text || el.selector}`, this.clock.seconds);
      }
      if (this.sr && !newPage && (a.type === 'press' || a.type === 'click')) this.pendingHeard.push(...await this.sr.focusChange(focusedBefore));
      if (this.sr && dialogChanged && !pathChanged) {
        this.pendingHeard.push(...await this.sr.rescope(), ...await this.sr.toFocus());
        this.srRescoped = true;
      }
      if (this.srMode && !newPage && pageAction && this.signature(extract) !== before && this.pendingHeard.length === 0) {
        this.patience.damage('silent_action', `${resolved}: the page changed, nothing was announced`, this.clock.seconds);
      }
      if (pathChanged) this.backDepth = backtrack ? Math.max(0, this.backDepth - 1) : this.backDepth + 1;
      if (newPage) {
        this.entered.clear();
        if (pathChanged && (backtrack || this.pages.some((p) => this.path(p.url) === this.path(extract.url)))) this.patience.damage('backtrack', `back to ${this.path(extract.url)}`, this.clock.seconds);
        const shownBefore = this.view.extract;
        if (pathChanged) this.underDialog = undefined; else if (dialogNow && !this.dialog) this.underDialog = shownBefore;
        this.view = new PageView(this.spec.ability, this.spec.archetype, this.spec.jargon, this.viewing, this.chances, this.random, extract, this.scent);
        if (!pathChanged && !dialogNow && this.underDialog) {
          this.view.onsetsSince([this.underDialog, shownBefore]);
          const onset = this.view.onsetPoints(this.pointer, 2);
          if (onset.length) lookAt = [...onset, ...(lookAt ?? [])];
          this.underDialog = undefined;
        }
        this.tabbedOnPage = false;
        this.pages.push({ url: extract.url, title: dialogNow ? `${extract.title} · dialog: ${dialogNow}` : extract.title });
        await this.noteKeyElements();
        if (!note) note = pathChanged ? 'A new page opens.' : dialogNow ? 'A dialog opens.' : 'The dialog closes.';
        this.dialog = dialogNow;
      } else {
        this.view.update(extract);
        if (pageAction && a.type === 'click' && !note) note = 'The page changes.';
        const onset = this.view.onsetPoints(this.pointer, 2);
        if (onset.length) lookAt = [...onset, ...(lookAt ?? [])];
      }
      const success = this.spec.task.success;
      const flashed = await this.flashes(success?.kind === 'dom' ? success.selector : undefined);
      // a screen reader says a change only from a live region
      if (flashed.length && !this.srMode) note = `${note ? `${note} ` : ''}${flashed.slice(0, 3).map((f) => `"${f.text}" showed for a moment.`).join(' ')}`;
      const flashedDone = success?.kind === 'dom' && success.text !== undefined && flashed.some((f) => f.matches && f.text.includes(success.text!));
      if (success && this.succeededSilently === undefined && (flashedDone || await checkSuccess(this.page, success))) { this.succeededSilently = this.actionsUsed; this.successTurn = this.turns.length + 1; }
      await this.checkCheckpoints();
      await this.checkSideEffects();
      await this.freeze();
      const observation = await this.openTurn(newPage, lookAt, turn.expectSee);
      const expect = (turn.expectSee ?? []).flatMap((w) => (w.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem));
      let expectationMet: boolean | undefined, expectOnPage: string[] | undefined;
      if (expect.length) {
        const readable = this.readableStems();
        expectationMet = expect.some((w) => readable.has(w));
        // A word missing from the page is a wording question; a word on the page but unread is a seeing one.
        const onPage = new Set(this.view.extract.elements.flatMap((e) => e.words.flatMap((w) => (w.text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem))));
        expectOnPage = [...new Set(expect.filter((w) => onPage.has(w)))];
        const mode = this.spec.patience?.expectationDamage ?? 'page';
        const here = this.path(this.page.url());
        const charge = mode === 'turn' || (mode === 'page' && !this.expectationCharged.has(here)) || (mode === 'clicks' && ['click', 'type', 'select'].includes(a.type));
        if (!expectationMet && charge) {
          this.patience.damage('expectation_unmet', `expected ${turn.expectSee!.join(', ')}`, this.clock.seconds);
          this.expectationCharged.add(here);
        }
      }
      if (this.spec.task.endAtSuccess && this.successTurn !== undefined) this.outcome = 'success';
      else if (this.patience.exhausted) this.outcome = this.spec.task.necessity === 'must' ? 'would_contact_support' : 'abandoned';
      else if (this.actionsUsed >= this.actionCap) this.outcome = 'out_of_budget';
      else if (this.agentMode && this.tokensSeen >= (this.spec.ability.agent?.tokenBudget ?? Infinity)) this.outcome = 'out_of_budget';
      else if (this.spec.task.timeBudgetSec && this.clock.seconds >= this.spec.task.timeBudgetSec) this.outcome = 'out_of_budget';
      const seen = busyLine ? `${observation}\n${busyLine}` : observation;
      reply = this.done ? `${note ? `${note}\n\n` : ''}${OUTCOME_TEXT[this.outcome!]} The test is over. Stop here.` : `${note ? `${note}\n\n` : ''}${seen}`;
      this.shown = observation;
      this.turns.push(this.recordTurn(turn, shown, resolved, reply, fixations, viewportY, clockFrom, damageFrom, checksFrom, expectationMet, leaks, keys, el?.selector, endedOp, expectOnPage, this.turnScent(el, fixations, extractBefore)));
      await this.snapshot();
      return reply;
    }
    this.turns.push(this.recordTurn(turn, shown, resolved, reply, fixations, viewportY, clockFrom, damageFrom, checksFrom, undefined, leaks, keys, el?.selector, endedOp, undefined, this.turnScent(el, fixations, extractBefore)));
    await this.snapshot();
    return reply;
  }

  private recordTurn(turn: Turn, shown: string, resolved: string, reply: string, fixations: Fixation[], viewportY: number,
    c: number, d: number, r: number, expectationMet: boolean | undefined, leaks: Leak[], keys: KeyState[], target: string | undefined, longOp?: LongOp, expectOnPage?: string[], scent?: TurnScent): TurnRecord {
    return {
      n: this.turns.length + 1, url: this.page.url(), shown, turn, resolved, reply, clockAtEnd: Number(this.clock.seconds.toFixed(2)),
      clock: this.clock.log.slice(c), damage: this.patience.log.slice(d), checks: this.chances.log.slice(r), fixations, viewportY,
      patience: this.patience.current, ...(expectationMet === undefined ? {} : { expectationMet }), ...(expectOnPage ? { expectOnPage } : {}), ...(leaks.length ? { leaks } : {}),
      ...(keys.length ? { keys } : {}), ...(target ? { target } : {}), ...(longOp ? { longOp } : {}), ...(scent ? { scent } : {}),
    };
  }

  private async snapshot(): Promise<void> {
    if (!this.spec.screenshotsDir) return;
    const t = this.turns.at(-1)!;
    const n = String(t.n).padStart(2, '0');
    await this.page.screenshot({ path: `${this.spec.screenshotsDir}/turn-${n}.png` }).catch(() => {});
    t.screenshot = `turn-${n}.png`;
    await this.saveView(`view-${n}.png`);
    // A look also shows the model that part of the persona view, for the next call only: not blurred with eccentricity
    // (a person looking there sees it sharp), missed elements and failed words smeared.
    const view = this.spec.task.seesPictures && t.turn.action.type === 'look' ? await this.saveView(undefined, true) : undefined;
    if (view && this.spec.task.seesPictures && t.turn.action.type === 'look' && t.resolved.startsWith('look at ') && this.view!.last.fixations.length) {
      const clip = lookClip(this.view!.last.fixations, radiusPx(USEFUL_FIELD_DEG, this.viewing), this.view!.viewport);
      const crop = await cropView(this.page, view, clip, this.view!.viewport).catch(() => undefined);
      if (crop) { this.lookImage = crop.toString('base64'); await writeFile(`${this.spec.screenshotsDir}/look-${n}.png`, crop).catch(() => {}); }
    }
  }
  private lookImage: string | undefined;
  takeLookImage(): string | undefined { const img = this.lookImage; this.lookImage = undefined; return img; }

  async openingScreenshot(): Promise<void> {
    if (!this.spec.screenshotsDir) return;
    await this.page.screenshot({ path: `${this.spec.screenshotsDir}/turn-00.png` }).catch(() => {});
    await this.saveView('view-00.png');
  }

  // For the replay: sharp near fixations, missed elements and failed terms smeared. Not shown to the model in sheet
  // mode. Screen-reader personas have none.
  private async saveView(file: string | undefined, sharp = false): Promise<Buffer | undefined> {
    if (this.srMode || this.agentMode || !this.view) return;
    const v = this.view;
    const elements: ViewElement[] = v.last.perceived.filter((p) => p.zone !== 'offscreen').map((p) => {
      const el = v.extract.elements[p.id]!;
      const failed = el.words.filter((w) => p.redacted.includes(w.text.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))).map((w) => w.box);
      const mark = v.marks.get(el.selector);
      // What the persona already knows on this page isn't smeared, even if this glance didn't reach it.
      const known = (v.memory.get(el.selector)?.legibleWords.size ?? 0) > 0 || v.memory.get(el.selector)?.detected;
      const zone = p.zone === 'missed' && known ? 'detected' : p.zone;
      return { box: el.box, zone, ...(mark !== undefined ? { mark } : {}), ...(failed.length ? { failedWordBoxes: failed } : {}) };
    });
    // Colour and contrast filters apply only while the view is captured, so the plain screenshot stays the real page.
    // Blur doesn't: acuity is modelled by the legibility rule, and Chromium's fixed blur would count it twice.
    const vision = this.spec.ability.senses.vision === 'blurredVision' ? 'typical' : this.spec.ability.senses.vision;
    try {
      if (vision !== 'typical') await emulateVision(this.page, vision);
      const png = await personaView(this.page, { viewport: v.viewport, viewing: this.viewing, fixations: v.last.fixations, elements, usefulFieldDeg: USEFUL_FIELD_DEG, sharp });
      if (file) await writeFile(`${this.spec.screenshotsDir}/${file}`, png);
      if (vision !== 'typical') await emulateVision(this.page, 'typical').catch(() => {});
      return png;
    } catch { /* a page mid-navigation: the replay shows the screenshot alone */ }
    if (vision !== 'typical') await emulateVision(this.page, 'typical').catch(() => {});
  }

  private reached = new Map<string, number>();
  private async checkCheckpoints(): Promise<void> {
    for (const c of this.spec.task.checkpoints ?? []) {
      if (this.reached.has(c.id)) continue;
      if (await checkSuccess(this.page, c.check).catch(() => false)) this.reached.set(c.id, this.turns.length + 1);
    }
  }
  checkpoints(): { id: string; label: string; turn: number | null }[] {
    return (this.spec.task.checkpoints ?? []).map((c) => ({ id: c.id, label: c.label, turn: this.reached.get(c.id) ?? null }));
  }

  summary() {
    return {
      ...(this.spec.task.checkpoints?.length ? { checkpoints: this.checkpoints() } : {}),
      outcome: this.outcome ?? null,
      succeededWithoutNoticing: this.outcome !== 'success' && this.outcome !== 'partial_success' && this.succeededSilently !== undefined,
      actions: this.actionsUsed,
      target: this.spec.task.maxActions,
      overTarget: Number((this.actionsUsed / this.spec.task.maxActions).toFixed(2)),
      seconds: Number(this.clock.seconds.toFixed(2)),
      ...(this.agentMode ? { snapshotTokens: this.tokensSeen } : {}),
      timeBy: this.clock.totals(),
      patienceLeft: this.patience.current,
      patienceMax: this.patience.config.max,
      patienceBase: this.spec.ability.stats.patience,   // the profile's own Patience: damage spikes and severity use it
      damage: this.patience.log,
      pages: this.pages,
      deadClicks: this.patience.log.filter((e) => e.event === 'dead_click').length,
      looks: this.turns.filter((t) => t.turn.action.type === 'look').length,
      backtracks: this.patience.log.filter((e) => e.event === 'backtrack').length,
      leaks: this.turns.flatMap((t) => t.leaks ?? []),
      leakingTurns: this.leakingTurns,
      harness: this.outcome === 'invalid',            // void: excluded from findings
      sideEffects: this.sideEffects.map((f) => ({ ...f, check: this.spec.task.sideEffects![f.check] })),
      frictionPoints: this.patience.log.reduce((n, d) => n + d.points, 0),
      successTurn: this.successTurn ?? null,
      ...(this.nativeDialogs.length ? { nativeDialogs: this.nativeDialogs } : {}),
      ...(this.spec.patience?.persist ? { persist: true as const, quitPoints: this.quitPoints() } : {}),
    };
  }
}
