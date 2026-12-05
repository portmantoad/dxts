// A persona run on a native app: the web run's turn loop on a phone, with the same glance, legibility, chances, clock
// and Patience; the persona acts by touch.
// Sighted touch users only. It has the web run's public surface, so the run store, findings and briefs take it as is.
import { copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Fixation, Point } from '@dxts/perceive/attention/glance.ts';
import { viewingOf, type Viewing } from '@dxts/perceive/attention/visual-field.ts';
import { BACKSTOP, OUTCOME_TEXT, SCROLL_SEC, type KeyState, type Outcome, type PersonaRunSpec, type TurnRecord } from '../director/persona-run.ts';
import { eccentricityDeg } from '@dxts/perceive/attention/visual-field.ts';
import { contrastRatio, parseColor } from '@dxts/core/contrast.ts';
import { region9 } from '@dxts/perceive/perceive/observe.ts';
import { Clock, KLM, PHONE_KEYSTROKE, pointingSec, readingSec, RESPONSE_CAP_SEC, typingSec } from '@dxts/core/clock.ts';
import { LeakCheck, LEAKING_TURNS_TO_VOID, type Leak } from '@dxts/core/leak.ts';
import { stem } from '@dxts/core/text-lint.ts';
import { flusteredAttention, Patience } from '@dxts/core/patience.ts';
import { PageView, regionsFrom, regionsPhrase } from '@dxts/perceive/view.ts';
import { Chances, mulberry32, POINTS_PER_STAT, seedFrom, type Effect } from '@dxts/core/chance.ts';
import type { PageExtract, PerceivedElement } from '@dxts/perceive/perceive/extract.ts';
import type { Turn } from '@dxts/core/brief.ts';
import { NECESSITY, type SuccessCheck } from '@dxts/core/types.ts';
import { flatten, type Device, type NativeNode, type NativeSnapshot } from './device.ts';
import { measure, nativeExtract, type Remembered } from './native-extract.ts';

const SETTLE_MS = 3000;
const ERROR_WORDS = /\b(error|invalid|please enter|required|try again|couldn'?t|can'?t be|not valid)\b/i;
const KEYBOARD_DONE = /^(done|return|go|search|next|send)$/i;

/** The web's other kinds can't be read here. */
export function nativeCheck(c: SuccessCheck, root: NativeNode, url: string): boolean {
  switch (c.kind) {
    case 'screen': {
      return flatten(root).some((n) => (c.id === undefined || n.id === c.id) && (c.label === undefined || n.label.toLowerCase().includes(c.label.toLowerCase()))
        && (c.text === undefined || `${n.label} ${n.value ?? ''}`.toLowerCase().includes(c.text.toLowerCase())));
    }
    case 'url': return new RegExp(c.matches).test(url);
    case 'all': return c.checks.every((x) => nativeCheck(x, root, url));
    case 'any': return c.checks.some((x) => nativeCheck(x, root, url));
    default: throw new Error(`a native app's goal can't use a ${c.kind} check: use screen (an element in the accessibility tree)`);
  }
}

export class NativeRun {
  readonly clock = new Clock();
  readonly turns: TurnRecord[] = [];
  readonly pages: { url: string; title: string }[] = [];
  shown = '';
  outcome?: Outcome;
  succeededSilently?: number;
  private successTurn?: number;
  private readonly patience: Patience;
  private readonly chances: Chances;
  private readonly random: () => number;
  private readonly viewing: Viewing;
  private readonly leak: LeakCheck;
  private view!: PageView;
  private snap!: NativeSnapshot;
  private extract!: PageExtract & { keyboard?: { x: number; y: number; width: number; height: number } };
  private actionsUsed = 0;
  private leakingTurns = 0;
  private pointer: Point = { x: 0, y: 0 };
  private entered = new Map<string, string>();
  private expectationCharged = new Set<string>();
  private comprehensionCharged = new Set<string>();
  private deadEndPages = new Set<string>();
  private tmp = '';
  private readonly remember: Remembered = new Map();

  constructor(readonly spec: PersonaRunSpec, private readonly device: Device) {
    const { ability, archetype } = spec;
    if (ability.senses.input !== 'touch' || ability.senses.vision === 'snapshot' || ability.senses.vision === 'screenReader')
      throw new Error(`${ability.id}: a native app is played by a sighted touch profile only, so far (typical-phone, marguerite-phone)`);
    this.patience = new Patience({ max: Math.round(ability.stats.patience * NECESSITY[spec.task.necessity ?? 'want']), secondsPerPatience: ability.attention.secondsPerPatience,
      timePressure: archetype.timePressure, errorMultiplier: ability.temperament.errorMultiplier, waitMultiplier: ability.temperament.waitMultiplier,
      ...(spec.patience?.persist ? { persist: true } : {}) });
    this.chances = new Chances(seedFrom(spec.seed, 'dice'));
    this.random = mulberry32(seedFrom(spec.seed, 'scanpath'));
    this.viewing = viewingOf(ability);
    this.leak = new LeakCheck({ jargon: spec.jargon, ...(spec.redacted ? { redacted: spec.redacted } : {}),
      told: spec.brief ?? `${spec.task.prompt}\n${JSON.stringify(archetype.profile ?? {})}` });
  }

  get done(): boolean { return this.outcome !== undefined; }
  get actionCap(): number { return this.spec.patience?.persist ? this.spec.patience.persistCap ?? 30 : this.spec.task.maxActions * BACKSTOP; }
  takeLookImage(): string | undefined { return undefined; }

  async start(): Promise<string> {
    this.tmp = await mkdtemp(join(tmpdir(), 'homunc-native-'));
    await this.device.textSize(this.spec.ability.senses.zoom ?? 1);
    const t = Date.now();
    await this.device.launch();
    await this.settle();
    this.clock.add(Math.min(RESPONSE_CAP_SEC, (Date.now() - t) / 1000), 'response: the app opens');
    this.view = new PageView(this.spec.ability, this.spec.archetype, this.spec.jargon, this.viewing, this.chances, this.random, this.extract);
    this.pages.push({ url: this.extract.url, title: this.extract.title });
    this.pointer = { x: this.extract.viewport.width / 2, y: this.extract.viewport.height * 0.75 };
    this.shown = this.openTurn(true);
    if (this.spec.screenshotsDir) await copyFile(this.snap.screenshot, join(this.spec.screenshotsDir, 'turn-00.png')).catch(() => {});
    return this.shown;
  }

  async openingScreenshot(): Promise<void> {}

  private async settle(): Promise<void> {
    let prev = '';
    for (const end = Date.now() + SETTLE_MS; ;) {
      const snap = await this.device.snapshot();
      const sig = JSON.stringify(flatten(snap.root).map((n) => [n.role, n.label, n.value, Math.round(n.frame.x), Math.round(n.frame.y)]));
      if (sig === prev || Date.now() > end) { this.snap = snap; break; }
      prev = sig;
      await new Promise((r) => setTimeout(r, 250));
    }
    const { lines, bmp } = await measure(this.snap, this.tmp);
    this.extract = nativeExtract(this.snap, { app: this.device.app, platform: this.device.platform, lines, bmp, remember: this.remember });
  }

  private glanceCount(): number {
    const n = this.spec.ability.attention.fixationsPerGlance;
    return this.patience.flustered ? flusteredAttention(n, this.spec.ability.readingMode).fixations : n;
  }

  private openTurn(newPage: boolean, lookAt?: Point[], seeking?: string[]): string {
    const g = this.view.glance({ newPage, count: this.glanceCount(), flustered: this.patience.flustered, ...(lookAt ? { lookAt } : {}), ...(seeking?.length ? { seeking } : {}) });
    const seconds = g.fixations.length * KLM.fixation;
    this.clock.add(seconds, `glance: ${g.fixations.length} fixations`);
    this.view.secondsOnPage += seconds;
    for (const f of g.newComprehensionFailures) {
      const key = `${this.view.extract.title}|${f.term}`;
      if (this.comprehensionCharged.has(key)) continue;
      this.comprehensionCharged.add(key);
      this.patience.damage('comprehension_failed', this.view.describeTerm(f.selector, f.term), this.clock.seconds);
    }
    if (lookAt && g.fruitless) this.patience.damage('fruitless_look', 'a look that found nothing new', this.clock.seconds);
    if (!this.view.extract.elements.some((e) => e.kind === 'control') && !this.deadEndPages.has(this.view.extract.url)) {
      this.deadEndPages.add(this.view.extract.url);
      this.patience.damage('dead_end', 'no next step in view', this.clock.seconds);
    }
    this.patience.tick(this.clock.seconds);
    this.leak.perceive(this.readableText());
    const keys = this.extract.keyboard ? '\nYour phone\'s keyboard is up over the bottom of the screen.' : '';
    return this.view.observation(this.patience.feeling()).text + keys;
  }

  private readableText(): string {
    const out: string[] = [];
    for (const p of this.view.last.perceived) {
      if (p.zone !== 'legible' && p.zone !== 'partial') continue;
      const el = this.view.extract.elements[p.id]!;
      out.push(p.legibleWords.flatMap((i) => (el.words[i] ? [el.words[i].text] : [])).join(' '));
    }
    return out.join('\n');
  }

  // The goal names key elements as native selectors (#reserve is the identifier "reserve").
  private keyStates(): KeyState[] {
    const out: KeyState[] = [];
    const v = this.view;
    for (const selector of this.spec.task.keyElements ?? []) {
      const el = v.extract.elements.find((e) => e.selector === selector || e.selector.startsWith(`${selector}@`));
      const p = el && v.last.perceived[el.id];
      if (!el || !p) continue;
      const mem = v.memory.get(el.selector);
      const b = el.box;
      const near = Math.min(Infinity, ...v.fixations.map((f) => eccentricityDeg(Math.max(b.x - f.x, 0, f.x - b.x - b.width), Math.max(b.y - f.y, 0, f.y - b.y - b.height), this.viewing)));
      out.push({ selector, element: el.selector, zone: p.zone, legible: mem?.legibleWords.size ?? 0, words: el.words.length,
        ...(v.marks.has(el.selector) ? { mark: v.marks.get(el.selector)! } : {}),
        misunderstood: [...(mem?.comprehension ?? [])].filter(([, r]) => !r.success).map(([t]) => t),
        nearestFixationDeg: Number(near.toFixed(2)), fontPx: el.font.sizePx,
        contrast: el.unmeasured ? NaN : Number(contrastRatio(parseColor(el.color).rgb, parseColor(el.background).rgb).toFixed(2)),
        region: region9({ x: b.x + b.width / 2, y: b.y + b.height / 2 }, v.viewport), inFirstViewport: b.y < v.extract.viewport.height });
    }
    return out;
  }

  private signature(e: PageExtract): string {
    return `${e.url}|${e.elements.map((x) => `${x.selector}:${x.text}${x.checked === undefined ? '' : x.checked ? ':on' : ':off'}`).join('|')}`;
  }

  private errorsShown(): number {
    return flatten(this.snap.root).filter((n) => n.role === 'alert' || (n.role === 'text' && ERROR_WORDS.test(n.label))).length;
  }

  private deadTap(why: string): string {
    this.patience.damage('dead_click', why, this.clock.seconds);
    return 'Nothing happened.';
  }

  private point(el: PerceivedElement, what: string): void {
    this.clock.add(pointingSec(this.pointer, el.box, 'touch'), `point: ${what}`);
    this.pointer = { x: el.box.x + el.box.width / 2, y: el.box.y + el.box.height / 2 };
  }

  // A small touch target can be missed, as fingers miss.
  private missed(el: PerceivedElement): boolean {
    const side = Math.min(el.box.width, el.box.height);
    const points = side < 24 ? 45 : side < 44 ? 65 : undefined;
    if (points === undefined) return false;
    const stat = this.spec.ability.stats.techFluency * POINTS_PER_STAT;
    const c = this.chances.check({ check: 'operating', subject: el.selector,
      effects: [{ name: `touch target ${Math.floor(side)} pt, under ${side < 24 ? 24 : 44}`, points }, ...(stat ? [{ name: 'how at home with technology', points: stat }] : [])] });
    return !c.success;
  }

  private tapPoint(el: PerceivedElement): Point {
    const bottom = Math.min(el.box.y + el.box.height, this.extract.keyboard?.y ?? Infinity, this.extract.viewport.height);
    const top = Math.max(el.box.y, 0);
    return { x: el.box.x + el.box.width / 2, y: (top + Math.max(top + 1, bottom)) / 2 };
  }

  async act(turn: Turn): Promise<string> {
    if (this.done) return `${OUTCOME_TEXT[this.outcome!]} The test is over. Stop here.`;
    const clockFrom = this.clock.log.length, damageFrom = this.patience.log.length, checksFrom = this.chances.log.length;
    const shown = this.shown;
    const fixations: Fixation[] = [...this.view.last.fixations];
    const keys = this.keyStates();
    this.clock.add(KLM.decide, 'decide');
    this.actionsUsed++;
    const before = this.signature(this.extract);
    const errorsBefore = this.errorsShown();
    const keyboardBefore = !!this.extract.keyboard;
    const a = turn.action.type === 'read' && turn.action.target === undefined && regionsFrom(turn.action.text ?? '').length ? { ...turn.action, type: 'look' as const } : turn.action;
    const leaks: Leak[] = this.leak.check(turn);
    if (leaks.length) this.leakingTurns++;
    let resolved = '', note = '', lookAt: Point[] | undefined, acted = false, backtrack = false;
    const el = a.target !== undefined ? this.view.visibleMarks().get(a.target) : undefined;
    const needsTarget = ['click', 'type', 'select', 'read'].includes(a.type);
    const actionStart = Date.now();
    if (['hover', 'sr', 'focus', 'navigate'].includes(a.type)) {
      resolved = `${a.type}: not on a phone app`;
      note = a.type === 'hover' ? 'There is no hovering on a touchscreen: your finger taps, or it doesn\'t.' : 'You can only use what is on the screen.';
    } else if (needsTarget && !el) {
      resolved = `dead tap: no mark [${a.target ?? '?'}] in the observation`;
      note = this.deadTap(resolved);
    } else switch (a.type) {
      case 'look': {
        const target = a.target !== undefined ? this.view.visibleMarks().get(a.target) : undefined;
        const named = !target && a.text ? [...a.text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])).filter((n, i, all) => all.indexOf(n) === i)
          .flatMap((n) => { const e = this.view.visibleMarks().get(n); return e ? [{ n, el: e }] : []; }).slice(0, 3) : [];
        const regions = !target && !named.length && a.text ? regionsFrom(a.text) : [];
        lookAt = target ? this.view.aimAt(target) : named.length ? named.flatMap(({ el: e }) => this.view.aimAt(e).slice(0, 1))
          : regions.length ? regions.map((r) => this.view.regionPoint(r)) : undefined;
        resolved = lookAt ? `look at ${target ? `[${a.target}]` : named.length ? named.map(({ n }) => `[${n}]`).join(', ') : regions.join(', ')}` : 'look at nothing recognisable';
        note = lookAt ? `You look at ${target || named.length === 1 ? 'it' : named.length ? 'them' : regionsPhrase(regions)}.` : 'You look around, but you need a mark number or a part of the screen, such as "left" or "top right".';
        break;
      }
      case 'read': {
        const words = el!.words.length;
        const effects: Effect[] = [{ name: 'to start', points: 65 }];
        if (Math.floor(words / 40) > 0) effects.push({ name: `${words} words`, points: -5 * Math.floor(words / 40) });
        if (el!.font.sizePx < 14) effects.push({ name: `${el!.font.sizePx} pt text`, points: -10 });
        if (this.spec.archetype.domainKnowledge) effects.push({ name: 'what the person knows', points: this.spec.archetype.domainKnowledge * POINTS_PER_STAT });
        const mode = this.spec.ability.readingMode;
        const full = this.chances.check({ check: 'reading', subject: el!.selector, effects, tries: mode === 'skim' ? 'both needed' : mode === 'thorough' ? 'second chance' : 'one' });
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
        this.point(el!, `[${a.target}]`);
        const p = this.tapPoint(el!);
        if (this.missed(el!)) {
          await this.device.tap(p.x + el!.box.width / 2 + 6, p.y);
          acted = true; resolved = `tap [${a.target}]: missed, beside it`; break;
        }
        await this.device.tap(p.x, p.y);
        acted = true; resolved = `tap [${a.target}] ${el!.selector}`;
        break;
      }
      case 'type': {
        if (!['textbox', 'searchbox'].includes(el!.role)) { resolved = `type into [${a.target}]: not a text field`; note = this.deadTap(resolved); break; }
        this.point(el!, `[${a.target}]`);
        const p = this.tapPoint(el!);
        await this.device.tap(p.x, p.y);
        const text = a.text ?? '';
        this.clock.add(typingSec(text.length, PHONE_KEYSTROKE), `type: ${text.length} characters on the phone's keyboard`);
        // deleted a key at a time, as a person clears it
        const node = flatten(this.snap.root).find((n) => (n.id && `#${n.id}` === el!.selector.replace(/@\d+$/, '')) || n.frame.x === el!.box.x && n.frame.y === el!.box.y);
        const held = node?.value && node.value !== node.placeholder ? node.value.length : 0;
        await this.device.type('\b'.repeat(held) + text);
        this.entered.set(el!.selector, text);
        acted = true; resolved = `type into [${a.target}]: "${text}"`;
        break;
      }
      case 'select': { resolved = `select in [${a.target}]: tap it to open it`; note = 'Tap it to see the choices.'; break; }
      case 'scroll': {
        const up = /up/i.test(a.text ?? '');
        const { width, height } = this.extract.viewport;
        const span = Math.min(height * 0.5, (this.extract.keyboard?.y ?? height) * 0.6);
        await this.device.swipe(width / 2, up ? height * 0.3 : height * 0.3 + span, 0, up ? span : -span);
        this.clock.add(SCROLL_SEC, `swipe: ${up ? 'up' : 'down'}`);
        acted = true; resolved = `swipe ${up ? 'up' : 'down'}`;
        note = `You swipe the screen ${up ? 'down, back towards the top' : 'up, to see further down'}.`;
        break;
      }
      case 'back': {
        // the navigation bar's back button, as most people use, else the edge swipe
        const button = this.device.platform === 'ios' ? flatten(this.snap.root).find((n) => n.id === 'BackButton' || (n.role === 'button' && n.frame.y < 120 && n.frame.x < 40 && flatten(this.snap.root).some((b) => b.role === 'navbar' && b.children.includes(n)))) : undefined;
        if (button) await this.device.tap(button.frame.x + button.frame.width / 2, button.frame.y + button.frame.height / 2);
        else await this.device.back();
        acted = true; backtrack = true; resolved = 'back';
        note = this.device.platform === 'ios' && !button ? 'You swipe in from the left edge to go back.' : 'You go back.';
        break;
      }
      case 'press': {
        const key = (a.text ?? '').replace(/\s+/g, '');
        if (!this.extract.keyboard) { resolved = `press ${key}: no keyboard up`; note = 'The keyboard isn\'t up.'; break; }
        const k = flatten(this.snap.root).find((n) => (n.role === 'key' || n.role === 'button') && KEYBOARD_DONE.test(n.label) && this.extract.keyboard && n.frame.y >= this.extract.keyboard.y - 50);
        if (!k || !KEYBOARD_DONE.test(key) && !/hide/i.test(key)) { resolved = `press ${key}: no such key`; note = 'There is no key like that on this keyboard.'; break; }
        this.clock.add(KLM.keystroke, `key: ${k.label}, on the phone's keyboard`);
        await this.device.tap(k.frame.x + k.frame.width / 2, k.frame.y + k.frame.height / 2);
        acted = true; resolved = `press ${k.label}`;
        break;
      }
      case 'wait': { this.clock.add(2, 'wait'); await new Promise((r) => setTimeout(r, 2000)); acted = true; resolved = 'wait'; note = 'You wait.'; break; }
      case 'give_up':
        if (this.spec.patience?.persist) { resolved = `give up refused (persistence mode): ${a.text ?? ''}`; note = 'You can\'t leave this: it has to get done today. Keep trying.'; break; }
        this.outcome = 'gave_up'; resolved = `give up: ${a.text ?? ''}`; break;
      case 'done': {
        const ok = this.spec.task.success ? this.succeededSilently !== undefined || nativeCheck(this.spec.task.success, this.snap.root, this.extract.url) : false;
        this.outcome = ok ? 'success' : 'false_success';
        resolved = `done: the success check ${ok ? 'passed' : 'failed'}`;
        break;
      }
    }

    if (this.leakingTurns >= LEAKING_TURNS_TO_VOID) { this.outcome = 'invalid'; resolved += `; run void: ${this.leakingTurns} leaking turns`; }
    let reply: string, expectationMet: boolean | undefined, expectOnPage: string[] | undefined;
    if (this.done) reply = `${OUTCOME_TEXT[this.outcome!]} The test is over. Stop here.`;
    else {
      const titleBefore = this.extract.title;
      if (acted) {
        await this.settle();
        this.clock.add(Math.min(RESPONSE_CAP_SEC, Math.max(0, (Date.now() - actionStart) / 1000 - 0.5)), 'response');
      }
      const newPage = this.extract.title !== titleBefore;
      if (a.type === 'click' && acted && this.signature(this.extract) === before) note = this.deadTap(`tap [${a.target}]: nothing changed`);
      // a swipe that moves nothing is seen not to, or a persona swipes on through a form that fits the screen
      if (a.type === 'scroll' && this.signature(this.extract) === before) note = `The screen doesn't move: there is nothing further ${/up/i.test(a.text ?? '') ? 'up' : 'down'}.`;
      if (this.errorsShown() > errorsBefore) this.patience.damage('error', 'an error message appeared', this.clock.seconds);
      if (!newPage && this.entered.size) {
        const lost: string[] = [];
        // its value, not a placeholder shown in an empty one (which may contain what was typed)
        const held = new Map(flatten(this.snap.root).filter((n) => n.role === 'textbox' || n.role === 'searchbox')
          .map((n) => [n.id ? `#${n.id}` : `${n.role}:${n.label || n.placeholder || ''}`, n.value && n.value !== n.placeholder ? n.value : '']));
        for (const [sel, value] of this.entered) {
          if (sel === el?.selector && a.type === 'type') continue;
          const now = held.get(sel.replace(/@\d+$/, ''));
          if (now !== undefined && value.trim() && !now.includes(value.trim())) lost.push(sel);
        }
        if (lost.length) {
          this.patience.damage('input_lost', `${lost.length} field${lost.length > 1 ? 's' : ''} you filled in ${lost.length > 1 ? 'were' : 'was'} cleared`, this.clock.seconds);
          for (const sel of lost) this.entered.delete(sel);
        }
      }
      if (newPage) {
        this.entered.clear();
        if (backtrack || this.pages.some((p) => p.url === this.extract.url)) this.patience.damage('backtrack', `back to ${this.extract.title}`, this.clock.seconds);
        this.view = new PageView(this.spec.ability, this.spec.archetype, this.spec.jargon, this.viewing, this.chances, this.random, this.extract);
        this.pages.push({ url: this.extract.url, title: this.extract.title });
        if (!note) note = 'A new screen opens.';
      } else {
        this.view.update(this.extract);
        if (acted && a.type === 'click' && !note) note = 'The screen changes.';
        const onset = this.view.onsetPoints(this.pointer, 2);
        if (onset.length) lookAt = [...onset, ...(lookAt ?? [])];
      }
      if (!!this.extract.keyboard !== keyboardBefore) note = `${note ? `${note} ` : ''}${this.extract.keyboard ? 'Your phone\'s keyboard comes up over the bottom of the screen.' : 'The keyboard goes away.'}`;
      if (this.spec.task.success && this.succeededSilently === undefined && nativeCheck(this.spec.task.success, this.snap.root, this.extract.url)) {
        this.succeededSilently = this.actionsUsed; this.successTurn = this.turns.length + 1;
      }
      if (this.spec.task.endAtSuccess && this.successTurn !== undefined) this.outcome = 'success';
      else if (this.patience.exhausted) this.outcome = this.spec.task.necessity === 'must' ? 'would_contact_support' : 'abandoned';
      else if (this.actionsUsed >= this.actionCap) this.outcome = 'out_of_budget';
      else if (this.spec.task.timeBudgetSec && this.clock.seconds >= this.spec.task.timeBudgetSec) this.outcome = 'out_of_budget';
      const observation = this.openTurn(newPage, lookAt, turn.expectSee);
      const expect = (turn.expectSee ?? []).flatMap((w) => (w.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem));
      if (expect.length) {
        const readable = new Set((this.readableText().toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem));
        expectationMet = expect.some((w) => readable.has(w));
        const onPage = new Set(this.view.extract.elements.flatMap((e) => e.words.flatMap((w) => (w.text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem))));
        expectOnPage = [...new Set(expect.filter((w) => onPage.has(w)))];
        if (!expectationMet && !this.expectationCharged.has(this.extract.url)) {
          this.patience.damage('expectation_unmet', `expected ${turn.expectSee!.join(', ')}`, this.clock.seconds);
          this.expectationCharged.add(this.extract.url);
        }
      }
      reply = this.done ? `${note ? `${note}\n\n` : ''}${OUTCOME_TEXT[this.outcome!]} The test is over. Stop here.` : `${note ? `${note}\n\n` : ''}${observation}`;
      this.shown = observation;
    }
    const n = this.turns.length + 1;
    const record: TurnRecord = {
      n, url: this.extract.url, shown, turn, resolved, reply, clockAtEnd: Number(this.clock.seconds.toFixed(2)),
      clock: this.clock.log.slice(clockFrom), damage: this.patience.log.slice(damageFrom), checks: this.chances.log.slice(checksFrom), fixations,
      viewportY: 0, patience: this.patience.current, ...(expectationMet === undefined ? {} : { expectationMet }), ...(expectOnPage ? { expectOnPage } : {}),
      ...(leaks.length ? { leaks } : {}), ...(keys.length ? { keys } : {}), ...(el ? { target: el.selector } : {}),
    };
    if (this.spec.screenshotsDir) {
      const file = `turn-${String(n).padStart(2, '0')}.png`;
      if (await copyFile(this.snap.screenshot, join(this.spec.screenshotsDir, file)).then(() => true, () => false)) record.screenshot = file;
    }
    this.turns.push(record);
    return reply;
  }

  summary() {
    return {
      outcome: this.outcome ?? null,
      succeededWithoutNoticing: this.outcome !== 'success' && this.outcome !== 'partial_success' && this.succeededSilently !== undefined,
      actions: this.actionsUsed, target: this.spec.task.maxActions, overTarget: Number((this.actionsUsed / this.spec.task.maxActions).toFixed(2)),
      seconds: Number(this.clock.seconds.toFixed(2)), timeBy: this.clock.totals(),
      patienceLeft: this.patience.current, patienceMax: this.patience.config.max, patienceBase: this.spec.ability.stats.patience,
      damage: this.patience.log, pages: this.pages,
      deadClicks: this.patience.log.filter((e) => e.event === 'dead_click').length,
      looks: this.turns.filter((t) => t.turn.action.type === 'look').length,
      backtracks: this.patience.log.filter((e) => e.event === 'backtrack').length,
      leaks: this.turns.flatMap((t) => t.leaks ?? []), leakingTurns: this.leakingTurns, harness: this.outcome === 'invalid',
      sideEffects: [], frictionPoints: this.patience.log.reduce((n, d) => n + d.points, 0), successTurn: this.successTurn ?? null,
      platform: this.device.platform,
    };
  }
}
