// Skips the attention model: the persona gets only what Guidepup's virtual screen reader announces. Time goes at speech
// rate.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Page } from 'playwright';

const require = createRequire(import.meta.url);

// The browser bundle is an ES module; its one export becomes a page global.
let bundle: string | undefined;
function source(): string {
  if (!bundle) {
    const path = require.resolve('@guidepup/virtual-screen-reader/browser.js');
    bundle = readFileSync(path, 'utf8').replace(/export\s*\{\s*([\w$]+) as Virtual,\s*([\w$]+) as virtual\s*\};?/, 'window.__vsr = { Virtual: $1, virtual: $2 };');
    if (!bundle.includes('window.__vsr')) throw new Error('could not load the virtual screen reader');
  }
  return bundle;
}

export interface Heard { mark?: number; phrase: string }

export const SAY_ALL_SEC = 10;              // on a new page the reader starts reading; the persona listens about this long
const COMMANDS: [RegExp, string][] = [
  [/elements? list|list of (links|headings)|links list/, 'list'],
  [/prev\w*\s+heading/, 'moveToPreviousHeading'], [/heading/, 'moveToNextHeading'],
  [/prev\w*\s+landmark|prev\w*\s+region/, 'moveToPreviousLandmark'], [/landmark|region/, 'moveToNextLandmark'],
  [/prev\w*\s+link/, 'moveToPreviousLink'], [/link/, 'moveToNextLink'],
  [/prev\w*\s+(form )?field|prev\w*\s+(control|input|box)/, 'previousField'], [/(form )?field|control|input|box/, 'nextField'],
  [/prev\w*|back|up/, 'previous'], [/next|down|read|continue|item/, 'next'],
];

export function commandFrom(text: string): string | null {
  const t = text.toLowerCase();
  for (const [re, c] of COMMANDS) if (re.test(t)) return c;
  return null;
}

export class ScreenReader {
  readonly marks = new Map<number, string>();
  private readonly byPt = new Map<string, number>();
  private nextMark = 1;
  readonly heardOnPage: Heard[] = [];

  constructor(private readonly page: Page) {}

  async attach(): Promise<void> {
    this.marks.clear(); this.byPt.clear(); this.heardOnPage.length = 0;
    await this.page.evaluate('globalThis.__name ??= (f) => f');   // tsx keeps function names with a helper the page lacks
    await this.page.addScriptTag({ content: source(), type: 'module' });
    await this.page.waitForFunction(() => (window as unknown as { __vsr?: unknown }).__vsr, null, { timeout: 5000 });
    await this.page.evaluate(() => {
      // NVDA and VoiceOver keep to an open modal dialog (aria-modal, or a <dialog> opened modal), else the page.
      (window as unknown as { __hxScope: () => Element }).__hxScope = () => [...document.querySelectorAll('[aria-modal="true"], dialog')]
        .filter((d) => (d.tagName !== 'DIALOG' || d.matches(':modal') || d.getAttribute('aria-modal') === 'true') && d.getClientRects().length > 0).at(-1) ?? document.body;
    });
    await this.page.evaluate(async () => {
      const w = window as unknown as { __vsr: { virtual: { start: (o: object) => Promise<void> } }; __hxScope: () => Element };
      await w.__vsr.virtual.start({ container: w.__hxScope() });
    });
  }

  async rescope(): Promise<Heard[]> {
    const r = await this.page.evaluate(async () => {
      const w = window as unknown as { __vsr: { virtual: { start: (o: object) => Promise<void>; stop: () => Promise<void> } }; __hxScope?: () => Element };
      if (!w.__hxScope) return null;
      await w.__vsr.virtual.stop().catch(() => {});
      const c = w.__hxScope();
      await w.__vsr.virtual.start({ container: c });
      if (c === document.body) return { dialog: null };
      const label = c.getAttribute('aria-label') ?? (c.getAttribute('aria-labelledby') ? document.getElementById(c.getAttribute('aria-labelledby')!)?.textContent : null);
      return { dialog: (label ?? '').replace(/\s+/g, ' ').trim() };
    });
    if (!r || r.dialog === null) return [];
    return this.hear([{ phrase: r.dialog ? `dialog, ${r.dialog}` : 'dialog' }]);
  }

  // On entering a dialog the restarted reader's last phrase is the dialog's, not the control the app focused.
  async toFocus(): Promise<Heard[]> {
    const r = await this.page.evaluate(async () => {
      type V = { next(): Promise<void>; lastSpokenPhrase(): Promise<string>; activeNode: Node | null };
      const w = window as unknown as { __vsr: { virtual: V }; __ptN?: number };
      const v = w.__vsr.virtual, el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const on = () => { const n = v.activeNode; const e = n && (n.nodeType === 1 ? n as Element : n.parentElement); return !!e && (e === el || el.contains(e)); };
      for (let i = 0; i < 200 && !on(); i++) { const before = v.activeNode; await v.next(); if (v.activeNode === before) break; }
      if (!on()) return null;
      if (!el.dataset.pt) el.dataset.pt = String((w.__ptN = (w.__ptN ?? 0) + 1));
      return { phrase: await v.lastSpokenPhrase(), pt: el.dataset.pt };
    });
    if (!r) return [];
    const [phrase] = await this.live([r]);
    return this.hear([{ phrase: phrase!, mark: this.markFor(r.pt)! }]);
  }

  private markFor(pt: string | null): number | undefined {
    if (!pt) return undefined;
    let m = this.byPt.get(pt);
    if (m === undefined) { m = this.nextMark++; this.byPt.set(pt, m); this.marks.set(m, `[data-pt="${pt}"]`); }
    return m;
  }

  private async step(command: string): Promise<{ phrase: string; pt: string | null; moved: boolean }> {
    return this.page.evaluate(async (cmd) => {
      type V = { next(): Promise<void>; previous(): Promise<void>; perform(c: unknown): Promise<void>; lastSpokenPhrase(): Promise<string>;
        activeNode: Node | null; commands: Record<string, unknown> };
      const w = window as unknown as { __vsr: { virtual: V }; __ptN?: number };
      const v = w.__vsr.virtual;
      const before = v.activeNode;
      const isField = (n: Node | null) => { const e = n && (n.nodeType === 1 ? n as Element : n.parentElement); return !!e && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(e.tagName); };
      if (cmd === 'next') await v.next();
      else if (cmd === 'previous') await v.previous();
      else if (cmd === 'nextField' || cmd === 'previousField') {
        for (let i = 0; i < 200; i++) { await (cmd === 'nextField' ? v.next() : v.previous()); if (isField(v.activeNode)) break; }
      } else await v.perform(v.commands[cmd]);
      const n = v.activeNode;
      const el = n && (n.nodeType === 1 ? n as HTMLElement : n.parentElement);
      let pt: string | null = null;
      if (el) { if (!el.dataset.pt) el.dataset.pt = String((w.__ptN = (w.__ptN ?? 0) + 1)); pt = el.dataset.pt; }
      return { phrase: await v.lastSpokenPhrase(), pt, moved: n !== before };
    }, command);
  }

  // The virtual reader reads a checkbox's checked attribute, not its state, so a box an app ticks in script is
  // announced "not checked".
  // A real screen reader says checked, pressed and expanded as they are now.
  private async live(items: { phrase: string; pt: string | null }[]): Promise<string[]> {
    const states = await this.page.evaluate((pts) => pts.map((pt) => {
      const el = pt ? document.querySelector<HTMLElement>(`[data-pt="${pt}"]`) : null;
      if (!el) return '';
      const aria = (a: string) => el.getAttribute(a);
      const checkable = (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) || /^(checkbox|radio|switch|menuitemcheckbox|menuitemradio)$/.test(aria('role') ?? '');
      return [checkable ? ((el instanceof HTMLInputElement ? el.checked : aria('aria-checked') === 'true') ? 'checked' : 'not checked') : '',
        aria('aria-pressed') ? (aria('aria-pressed') === 'true' ? 'pressed' : 'not pressed') : '',
        aria('aria-expanded') ? (aria('aria-expanded') === 'true' ? 'expanded' : 'collapsed') : ''].filter(Boolean).join(', ');
    }), items.map((x) => x.pt));
    return items.map((x, i) => {
      let phrase = x.phrase;
      for (const [on, off] of [['checked', 'not checked'], ['pressed', 'not pressed'], ['expanded', 'collapsed']] as const) {
        const now = states[i]!.split(', ').find((y) => y === on || y === off);
        if (now) phrase = phrase.replace(new RegExp(`\\b(${off}|${on})\\b`), now);
      }
      return phrase;
    });
  }

  // Returns nothing if the reader didn't move (the end of the page).
  async command(command: string): Promise<Heard[]> {
    if (command === 'list') return this.elementsList();
    const r = await this.step(command);
    if (!r.moved) return [{ phrase: command.startsWith('previous') || command.startsWith('moveToPrevious') ? 'top of page' : 'bottom of page' }];
    const [phrase] = await this.live([r]);
    return this.hear([{ phrase: phrase!, ...(this.markFor(r.pt) !== undefined ? { mark: this.markFor(r.pt)! } : {}) }]);
  }

  async sayAll(seconds: number, wpm: number): Promise<Heard[]> {
    const out: Heard[] = [];
    let spoken = 0;
    for (let i = 0; i < 60 && spoken < seconds; i++) {
      const r = await this.step('next');
      if (!r.moved) break;
      const [phrase] = await this.live([r]);
      out.push({ phrase: phrase!, ...(this.markFor(r.pt) !== undefined ? { mark: this.markFor(r.pt)! } : {}) });
      spoken += (r.phrase.split(/\s+/).length / wpm) * 60;
    }
    return this.hear(out);
  }

  // Uses a second reader so the cursor stays put. Sliders, spin buttons, switches and list boxes are form fields too.
  private async elementsList(): Promise<Heard[]> {
    const items = await this.page.evaluate(async () => {
      type V = { start(o: object): Promise<void>; stop(): Promise<void>; next(): Promise<void>; lastSpokenPhrase(): Promise<string>; activeNode: Node | null };
      const w = window as unknown as { __vsr: { Virtual: new () => V }; __ptN?: number };
      const v = new w.__vsr.Virtual();
      await v.start({ container: (window as unknown as { __hxScope?: () => Element }).__hxScope?.() ?? document.body });
      const out: { phrase: string; pt: string }[] = [];
      let last: Node | null = null;
      for (let i = 0; i < 400; i++) {
        await v.next();
        const n = v.activeNode;
        if (n === last) break;
        last = n;
        const el = n && (n.nodeType === 1 ? n as HTMLElement : n.parentElement);
        const phrase = await v.lastSpokenPhrase();
        if (!el || !/^(link|heading|button|textbox|searchbox|combobox|listbox|checkbox|radio|switch|slider|spinbutton)\b|, (link|button)\b|heading, /.test(phrase)) continue;
        if (!/^(A|BUTTON|INPUT|SELECT|TEXTAREA|H[1-6])$/.test(el.tagName) && !el.getAttribute('role')) continue;
        if (!el.dataset.pt) el.dataset.pt = String((w.__ptN = (w.__ptN ?? 0) + 1));
        out.push({ phrase, pt: el.dataset.pt });
      }
      await v.stop();
      return out;
    });
    const phrases = await this.live(items);
    return this.hear(items.map((x, i) => ({ phrase: phrases[i]!, mark: this.markFor(x.pt)! })));
  }

  // As NVDA and VoiceOver do: the newly focused element if focus moved, else its new state if that changed. A slider's
  // or spin button's value is its state, its aria-valuetext if any.
  async focusChange(previous: string | null): Promise<Heard[]> {
    const r = await this.page.evaluate(async () => {
      const w = window as unknown as { __vsr: { virtual: { lastSpokenPhrase(): Promise<string> } }; __ptN?: number };
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      if (!el.dataset.pt) el.dataset.pt = String((w.__ptN = (w.__ptN ?? 0) + 1));
      const aria = (a: string) => el.getAttribute(a);
      const checkable = (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) || /^(checkbox|radio|switch|menuitemcheckbox|menuitemradio)$/.test(aria('role') ?? '');
      const state = [
        checkable ? ((el instanceof HTMLInputElement ? el.checked : aria('aria-checked') === 'true') ? 'checked' : 'not checked') : '',
        aria('aria-pressed') ? (aria('aria-pressed') === 'true' ? 'pressed' : 'not pressed') : '',
        aria('aria-expanded') ? (aria('aria-expanded') === 'true' ? 'expanded' : 'collapsed') : '',
        aria('aria-selected') === 'true' ? 'selected' : '',
        el instanceof HTMLSelectElement ? el.selectedOptions[0]?.text ?? '' : '',
        (el instanceof HTMLInputElement && el.type === 'range') || /^(slider|spinbutton)$/.test(aria('role') ?? '')
          ? aria('aria-valuetext') ?? aria('aria-valuenow') ?? (el as HTMLInputElement).value ?? '' : '',
      ].filter(Boolean).join(', ');
      const was = el.dataset.srState;
      el.dataset.srState = state;
      return { phrase: await w.__vsr.virtual.lastSpokenPhrase(), pt: el.dataset.pt, state, changed: was !== undefined && was !== state };
    });
    if (!r) return [];
    if (r.pt === previous) return r.changed && r.state ? this.hear([{ phrase: r.state, mark: this.markFor(r.pt)! }]) : [];
    // Focus arrived by the action that toggled it: the reader's phrase is from before.
    const [phrase] = await this.live([r]);
    return this.hear([{ phrase: phrase!, mark: this.markFor(r.pt)! }]);
  }

  async focusedPt(): Promise<string | null> {
    return this.page.evaluate(() => (document.activeElement && document.activeElement !== document.body ? (document.activeElement as HTMLElement).dataset.pt ?? null : null));
  }

  private hear(items: Heard[]): Heard[] { this.heardOnPage.push(...items); return items; }

  heardText(): string { return this.heardOnPage.map((h) => h.phrase).join('\n'); }
}

export function observationText(title: string, heard: Heard[], feeling: string, newPage: boolean): string {
  const lines = ['You hear the page through a screen reader.', `Page: "${title}"`];
  lines.push(heard.length ? (newPage ? 'The screen reader starts reading:' : 'Since your last action you heard:') : 'Since your last action you heard nothing.');
  for (const h of heard) lines.push(`  ${h.mark !== undefined ? `[${h.mark}] ` : ''}"${h.phrase}"`);
  lines.push(`You feel: ${feeling}`);
  return lines.join('\n');
}
