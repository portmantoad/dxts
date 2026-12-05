// The words report, no model: the words personas expected (expectSee) against what the pages have and what was read.
// A word the page lacks is a wording question; a word the page has but nobody read is a seeing one.
import type { Browser } from 'playwright';
import { contentWords, stem } from '@dxts/core/text-lint.ts';
import { GOVUK_AVOID, PLAIN_UI, SYNONYM_GROUPS, type Avoid } from '@dxts/core/word-lists.ts';

export interface WordsTurn { url: string; shown: string; turn: { expectSee?: string[] }; expectationMet?: boolean; expectOnPage?: string[] }
export interface WordsRun { id: string; task: { id: string; prompt?: string; scentGoal?: string; setup?: { loginUrl?: string; localStorage?: Record<string, string> } }; ability: string; personaTurns?: WordsTurn[] }
export interface PageWords { text: string; labels: string[] }

const stems = (text: string) => new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem));
export const pagePath = (url: string) => { try { return new URL(url).pathname; } catch { return url; } };

export interface Sought { word: string; page: string; expected: number; read: number; onPage: boolean | undefined; goals: Set<string>; abilities: Set<string>; asWritten: Map<string, number>; inGoal: boolean }

export function sought(runs: WordsRun[]): Sought[] {
  const by = new Map<string, Sought>();
  for (const r of runs) {
    const turns = r.personaTurns ?? [];
    turns.forEach((t, i) => {
      const next = turns[i + 1];
      const written = new Map<string, string>();
      for (const phrase of t.turn.expectSee ?? []) for (const raw of phrase.toLowerCase().match(/[a-z]+/g) ?? []) { const st = [...contentWords(raw)][0]; if (st && !written.has(st)) written.set(st, raw); }
      const words = [...written.keys()];
      if (!words.length) return;
      const goalWords = contentWords(`${r.task.prompt ?? ''} ${r.task.scentGoal ?? ''}`);
      const page = pagePath(next?.url ?? t.url);
      const readThere = next ? stems(next.shown) : new Set<string>();
      for (const w of words) {
        const key = `${page} ${w}`;
        const s = by.get(key) ?? { word: w, page, expected: 0, read: 0, onPage: undefined, goals: new Set<string>(), abilities: new Set<string>(), asWritten: new Map<string, number>(), inGoal: false };
        s.expected++; if (readThere.has(w)) s.read++;
        s.asWritten.set(written.get(w)!, (s.asWritten.get(written.get(w)!) ?? 0) + 1); if (goalWords.has(w)) s.inGoal = true;
        if (t.expectOnPage) s.onPage = (s.onPage ?? false) || t.expectOnPage.includes(w);
        s.goals.add(r.task.id); s.abilities.add(r.ability);
        by.set(key, s);
      }
    });
  }
  return [...by.values()];
}

export interface LabelFlag { label: string; page: string; word: string; use: string; why: string }

export function lintLabels(pages: Map<string, PageWords>, unfamiliar: string[]): { flags: LabelFlag[]; mixed: { group: string[]; found: Map<string, string[]> }[] } {
  const flags: LabelFlag[] = [];
  const has = (label: string, word: string) => new RegExp(`(^|[^\\p{L}])${word.replace(/ /g, '[\\s-]')}([^\\p{L}]|$)`, 'iu').test(label);
  const lists: [Avoid[], string][] = [[GOVUK_AVOID, 'GOV.UK words to avoid'], [PLAIN_UI, 'plain interface words']];
  for (const [page, p] of pages) for (const label of p.labels) {
    for (const [list, why] of lists) for (const a of list) if (has(label, a.word)) flags.push({ label, page, word: a.word, use: a.use, why: a.unless ? `${why} (fine for ${a.unless})` : why });
    for (const u of unfamiliar) if (has(label, u)) flags.push({ label, page, word: u, use: 'a word this archetype knows', why: 'unfamiliar to an archetype' });
  }
  const mixed: { group: string[]; found: Map<string, string[]> }[] = [];
  for (const group of SYNONYM_GROUPS) {
    const found = new Map<string, string[]>();
    for (const [page, p] of pages) for (const w of group) if (has(p.text, w)) found.set(w, [...(found.get(w) ?? []), page]);
    if (found.size > 1) mixed.push({ group, found });
  }
  return { flags, mixed };
}

export async function loadPage(browser: Browser, url: string, setup?: WordsRun['task']['setup']): Promise<PageWords | undefined> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    if (setup?.localStorage) await context.addInitScript((it: Record<string, string>) => { for (const [k, v] of Object.entries(it)) localStorage.setItem(k, v); }, setup.localStorage);
    const page = await context.newPage();
    if (setup?.loginUrl) { await page.goto(new URL(setup.loginUrl, url).href); await page.waitForTimeout(300); }
    const res = await page.goto(url); await page.waitForTimeout(400);
    if (!res || res.status() >= 400) return undefined;
    return await page.evaluate(`({ text: document.body.innerText,
      labels: [...document.querySelectorAll('h1, h2, h3, h4, a, button, label, legend, th, summary, [role=tab], input[type=submit]')]
        .map((e) => (e.innerText || e.value || '').trim().replace(/\\s+/g, ' ')).filter((t) => t && t.length < 80) })`) as PageWords;
  } catch { return undefined; } finally { await context.close(); }
}

// the stem is for matching only
const shownWord = (asWritten: Map<string, number>) => [...asWritten].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';

export function wordsMarkdown(o: { title: string; sought: Sought[]; pages: Map<string, PageWords>; flags: LabelFlag[]; mixed: { group: string[]; found: Map<string, string[]> }[]; fresh: boolean }): string {
  const out: string[] = [`# Words: ${o.title}`, '',
    'What personas looked for against what the pages call it, from the words each persona said it expected to see next.',
    'A word **not on the page** is a wording question: people call the thing something else. A word **on the page but',
    'unread** is a seeing one. Then each visited page\'s labels against GOV.UK\'s words to avoid, a plain interface list',
    'on ASD-STE100\'s principles, and the archetypes\' unfamiliar terms. Synthetic: the expected words come from the',
    'persona model, so check them against the goals\' own wording before renaming anything.', ''];
  if (o.fresh) out.push('Whether a word is on a page was checked by loading the page fresh (older runs did not record it), so a page whose content depends on what happened earlier in a run may be off.', '');
  const missing = o.sought.filter((s) => s.read < s.expected);
  const sitewide = new Map<string, { expected: number; read: number; goals: Set<string>; asWritten: Map<string, number>; inGoal: boolean }>();
  for (const s of o.sought) { const x = sitewide.get(s.word) ?? { expected: 0, read: 0, goals: new Set(), asWritten: new Map(), inGoal: false }; x.expected += s.expected; x.read += s.read; s.goals.forEach((g) => x.goals.add(g));
    for (const [w, n] of s.asWritten) x.asWritten.set(w, (x.asWritten.get(w) ?? 0) + n); x.inGoal ||= s.inGoal; sitewide.set(s.word, x); }
  out.push('## The words people looked for most', '', 'In the goal: the goal\'s own words (written in users\' words at stage 1) use it too, so it is not only the persona model\'s word.', '',
    '| Word | Expected | Read after | Goals | In the goal |', '|---|---|---|---|---|');
  for (const [, x] of [...sitewide].sort((a, b) => b[1].expected - a[1].expected).slice(0, 20)) out.push(`| ${shownWord(x.asWritten)} | ${x.expected} | ${x.read} | ${x.goals.size} | ${x.inGoal ? 'yes' : ''} |`);
  const notOn = missing.filter((s) => s.onPage === false).sort((a, b) => (b.expected - b.read) - (a.expected - a.read));
  out.push('', '## Not on the page: a wording question', '', '| Page | Looked for | Times | In the goal | Goals | The page\'s own labels |', '|---|---|---|---|---|---|');
  for (const s of notOn.slice(0, 40)) out.push(`| ${s.page} | ${shownWord(s.asWritten)} | ${s.expected - s.read} of ${s.expected} | ${s.inGoal ? 'yes' : ''} | ${[...s.goals].join(', ')} | ${(o.pages.get(s.page)?.labels ?? []).slice(0, 8).join(' · ')} |`);
  const unread = missing.filter((s) => s.onPage === true).sort((a, b) => (b.expected - b.read) - (a.expected - a.read));
  out.push('', '## On the page but unread: a seeing question', '', '| Page | Looked for | Unread | Goals | Profiles |', '|---|---|---|---|---|');
  for (const s of unread.slice(0, 40)) out.push(`| ${s.page} | ${shownWord(s.asWritten)} | ${s.expected - s.read} of ${s.expected} | ${[...s.goals].join(', ')} | ${[...s.abilities].join(', ')} |`);
  const unknown = missing.filter((s) => s.onPage === undefined).length;
  if (unknown) out.push('', `${unknown} expected words on pages that could not be loaded fresh are left out.`);
  out.push('', '## Labels against the word lists', '', '| Page | Label | Word | Instead | List |', '|---|---|---|---|---|');
  const seen = new Set<string>();
  for (const f of o.flags) { const k = `${f.label}|${f.word}`; if (seen.has(k)) continue; seen.add(k); out.push(`| ${f.page} | ${f.label} | ${f.word} | ${f.use} | ${f.why} |`); }
  out.push('', '## One idea, several words', '');
  for (const m of o.mixed) out.push(`- ${m.group.join(' / ')}: ${[...m.found].map(([w, ps]) => `"${w}" on ${ps.length} page${ps.length > 1 ? 's' : ''}`).join(', ')}. Pick one, unless they mean different things here.`);
  if (!o.mixed.length) out.push('None.');
  out.push('', 'Sources: GOV.UK A to Z style guide, "Words to avoid" (Crown copyright, Open Government Licence v3.0); the plain interface list is homunculus\'s own, on the principles of ASD-STE100 Simplified Technical English (ASD), whose dictionary is not reproduced.');
  return out.join('\n') + '\n';
}
