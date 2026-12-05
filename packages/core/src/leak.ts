// Narration that names a distinctive string the persona never perceived on this run: suite jargon, a redacted term, a
// URL, or a key label's word in neither the task prompt nor the everyday UI words. A fidelity warning; three leaking
// turns void the run as Harness.
import type { Turn } from './brief.ts';
import { stem } from './text-lint.ts';

export const LEAKING_TURNS_TO_VOID = 3;

// A persona naming one has leaked nothing.
const EVERYDAY = `account add address admin album app apply archive back basket bill billing book buy cancel card cart
change checkout choose clear close comment confirm contact continue copy create dashboard date delete detail done download
draft edit email enter file filter find folder forgot friend get go help hide history home inbox info information invite
join language link list log login logout manage member menu message more name new next notice notification ok open option
order page password pay payment people person phone photo picture place plan post preference previous print privacy profile
publish remove reply report reset save search security see select send sent setting share sign signin signup start
status submit subscribe subscription support team term upload user username view`;
// Words anyone uses about pictures and media in an editor: asking for "the full size" doesn't leak a "Full".
const EVERYDAY_MEDIA = `actual after before clip colour color compare crop effect export final frame full image import layer loop
original pause play preview quality redo render screen side size split undo version video whole zoom`;
const EVERYDAY_STEMS = new Set(`${EVERYDAY} ${EVERYDAY_MEDIA}`.split(/\s+/).map(stem));
// The IA lint reads a label's other words as possibly not the audience's own (src/structure/ia.ts).
export const EVERYDAY_WORDS: ReadonlySet<string> = new Set([...EVERYDAY_STEMS, ...'a an and are as at be but by can do for from have i if in into is it its me my no not of on or so that the then there this to too up was we what when where which who will with you your all active overview required action'.split(' ').map(stem)]);
const STOP = new Set('a an and are as at be but by can do for from have i if in into is it its me my no not of on or so that the then there this to too up was we what when where which who will with you your'.split(' '));

export type LeakKind = 'jargon' | 'redacted' | 'url' | 'key-label';
export interface Leak { kind: LeakKind; term: string; field: string }

const URL_RE = /\bhttps?:\/\/[^\s"')]+|\b[\w-]+\.(?:html?|php|aspx?)\b|(?:^|[\s"'(])(\/[\w-]+(?:\/[\w.-]+)+)/gi;
const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export class LeakCheck {
  private readonly terms = new Map<string, { term: string; kind: LeakKind }>();   // stem → term
  private readonly told: Set<string>;
  private readonly toldText: string;
  readonly seen = new Set<string>();
  private seenText = '';

  // `told` is everything the persona was given: the brief, the prompt, the profile values.
  constructor(opts: { jargon: string[]; redacted?: string[]; told: string }) {
    this.toldText = opts.told.toLowerCase();
    this.told = new Set(wordsOf(opts.told).map(stem));
    for (const t of opts.jargon) this.add(t, 'jargon', false);
    for (const t of opts.redacted ?? []) this.add(t, 'redacted', false);
  }

  private add(term: string, kind: LeakKind, onlyDistinctive: boolean): void {
    for (const w of wordsOf(term)) {
      const s = stem(w);
      if (this.told.has(s) || this.terms.has(s)) continue;
      if (onlyDistinctive && (w.length < 3 || STOP.has(w) || EVERYDAY_STEMS.has(s))) continue;
      this.terms.set(s, { term, kind });
    }
  }

  // A one-word key label leaks by that word; a longer one only as the phrase, in order: "addresses or delivery"
  // describes a goal, "delivery addresses" is the label.
  keyLabel(label: string): void {
    const stems = wordsOf(label).filter((w) => !STOP.has(w)).map(stem);
    if (stems.length <= 1) { this.add(label, 'key-label', true); return; }
    // A label of everyday or told words only ("Invite people") is how anyone might put the goal: never a leak.
    if (stems.every((x) => this.told.has(x) || EVERYDAY_STEMS.has(x))) return;
    this.phrases.push({ term: label, stems });
  }
  private readonly phrases: { term: string; stems: string[] }[] = [];

  perceive(text: string): void {
    for (const w of wordsOf(text)) this.seen.add(stem(w));
    this.seenText += ` ${text.toLowerCase()}`;
  }

  check(turn: Turn): Leak[] {
    const fields: [string, string][] = [['reaction', turn.reaction], ['remark', turn.remark], ['expectation', turn.expectation],
      ['expectSee', (turn.expectSee ?? []).join(', ')], ['action', turn.action.text ?? '']];
    const leaks: Leak[] = [];
    const named = new Set<string>();
    for (const [field, text] of fields) {
      if (!text) continue;
      for (const w of wordsOf(text)) {
        const s = stem(w), hit = this.terms.get(s);
        if (!hit || this.seen.has(s) || named.has(hit.term)) continue;
        named.add(hit.term);
        leaks.push({ kind: hit.kind, term: hit.term, field });
      }
      const seq = wordsOf(text).filter((w) => !STOP.has(w)).map(stem);
      for (const p of this.phrases) {
        if (named.has(p.term) || p.stems.every((x) => this.seen.has(x))) continue;
        if (seq.some((_, i) => p.stems.every((x, j) => seq[i + j] === x))) { named.add(p.term); leaks.push({ kind: 'key-label', term: p.term, field }); }
      }
      for (const m of text.matchAll(URL_RE)) {
        const url = (m[1] ?? m[0]).trim().toLowerCase().replace(/[.,;:!?)]+$/, '');   // a sentence's full stop isn't part of it
        if (named.has(url) || this.seenText.includes(url) || this.toldText.includes(url)) continue;
        named.add(url);
        leaks.push({ kind: 'url', term: url, field });
      }
    }
    return leaks;
  }
}
