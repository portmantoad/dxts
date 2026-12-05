// Review, comparison, and first-click store for peeper (single-screen checks, reviews, and design loops).
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { loadAbility, loadArchetype, REPO, RUNS } from '@dxts/core/personas.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { audit } from '@dxts/perceive/audit/audit.ts';
import { openSettled } from '@dxts/perceive/browser/session.ts';
import { extractPage } from '@dxts/perceive/perceive/extract.ts';
import { markedScreenshot } from '@dxts/perceive/marks.ts';
import { driveFirstClick, NEUTRAL_ARCHETYPE, PageStore, type FirstClickRun } from '@dxts/perceive/first-click.ts';
import { extractDesignFacts, type DesignFacts } from './facts.ts';
import { lintDesign, type LintResult } from './lint.ts';

export const DIMENSIONS = ['hierarchy', 'typography', 'spacing', 'alignment', 'colour', 'consistency', 'affordance', 'density'] as const;

export const ReviewSchema = z.object({
  notes: z.array(z.object({
    mark: z.number().int(),
    dimension: z.enum(DIMENSIONS),
    severity: z.enum(['major', 'minor']),
    observation: z.string(),
    evidence: z.array(z.string()).describe('measured facts only, quoted from the design facts: sizes, colours, ratios, counts'),
    suggestion: z.string(),
    principle: z.string(),
  })).max(10),
  keep: z.array(z.string()).max(3),
  summary: z.string(),
});
export type Review = z.infer<typeof ReviewSchema>;

export const ComparisonSchema = z.object({
  verdicts: z.array(z.object({
    dimension: z.enum(DIMENSIONS),
    better: z.enum(['first', 'second', 'same']),
    why: z.string(),
  })).describe('one verdict per dimension'),
  overall: z.enum(['first', 'second', 'same']),
  why: z.string(),
});
export type Comparison = z.infer<typeof ComparisonSchema>;

export interface ReviewResult {
  accepted: Review['notes'];
  dropped: { note: Review['notes'][number]; reason: string }[];
  keep: string[];
  summary: string;
}

export interface ReviewSpec {
  url: string;
  brief?: string;
  viewport?: { width: number; height: number };
}

export interface ReviewRun {
  id: string;
  kind: 'review';
  status: 'ready' | 'begun' | 'done' | 'cancelled';
  created: string;
  turns: { turn: unknown; outcome: string }[];
  runner?: string;
  models?: string[];
  error?: string;
  url: string;
  brief?: string;
  facts: DesignFacts;
  lint: LintResult[];
  readsFirst: { fixation: number; newlyLegible: string[] }[];
  marks: Record<number, { selector: string; text: string; role: string }>;
  screenshot: string;
  result?: ReviewResult;
}

export interface ComparisonRun {
  id: string;
  kind: 'comparison';
  status: 'ready' | 'begun' | 'done' | 'cancelled';
  created: string;
  turns: { turn: unknown; outcome: string }[];
  runner?: string;
  models?: string[];
  error?: string;
  first: string;
  second: string;
  brief?: string;
  text: string;
  screenshots: [string, string];
  result?: Comparison;
}

export type NitpickerRun = FirstClickRun | ReviewRun | ComparisonRun;

export const REVIEWER_SYSTEM_PROMPT = 'You are an experienced product designer reviewing a screen. Be specific, cite only measured facts, and never invent numbers.';

const makeId = (kind: string) => `${kind}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;

export function citedNumbers(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*px\b/gi)) out.push(`${Number(m[1])}px`);
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*:\s*1\b/g)) out.push(`${Number(m[1]).toFixed(1)}:1`);
  for (const m of text.matchAll(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/gi)) out.push(m[0].toLowerCase());
  for (const m of text.matchAll(/\bweight\s*(\d{3})\b|\b(\d{3})\s*weight\b/gi)) out.push(`w${m[1] ?? m[2]}`);
  return out;
}

function factStrings(f: DesignFacts): Set<string> {
  const s = new Set<string>();
  const hex = (css: string) => { const m = css.match(/\d+/g)!.slice(0, 3).map(Number); return `#${m.map((v) => v.toString(16).padStart(2, '0')).join('')}`; };
  for (const x of f.fontSizes) s.add(`${x.value}px`);
  for (const x of f.spacing) s.add(`${x.value}px`);
  for (const x of f.leftEdges) s.add(`${x.value}px`);
  for (const x of f.fontWeights) s.add(`w${x.value}`);
  for (const p of f.contrastPairs) { s.add(`${p.ratio.toFixed(1)}:1`); s.add(`${(Math.floor(p.ratio * 10) / 10).toFixed(1)}:1`); }
  for (const c of [...f.textColours, ...f.fillColours, ...f.borderColours]) s.add(hex(c.value));
  for (const v of Object.values(f.cssVariables)) if (/^#[0-9a-f]{3,6}$/i.test(v)) {
    const full = v.length === 4 ? `#${[...v.slice(1)].map((c) => c + c).join('')}` : v;
    s.add(v.toLowerCase()); s.add(full.toLowerCase());
  }
  return s;
}

export class ReviewStore extends PageStore {
  private readonly reviewRuns = new Map<string, ReviewRun | ComparisonRun>();

  constructor(root = process.cwd(), recordDir = RUNS) {
    super(root, recordDir);
  }

  getRun(runId: string): NitpickerRun {
    const rev = this.reviewRuns.get(runId);
    if (rev) return rev;
    return super.get(runId);
  }

  private async saveReview(run: ReviewRun | ComparisonRun): Promise<void> {
    await mkdir(this.recordDir, { recursive: true });
    const { ...copy } = run as (ReviewRun | ComparisonRun) & { screenshot?: string; screenshots?: string[] };
    if ('screenshot' in copy && copy.screenshot) copy.screenshot = `(${copy.screenshot.length} base64 chars)`;
    if ('screenshots' in copy && copy.screenshots) copy.screenshots = copy.screenshots.map((s) => `(${s.length} base64 chars)`) as [string, string];
    await writeFile(join(this.recordDir, `${run.id}.json`), JSON.stringify(copy, null, 2));
  }

  async lint(url: string): Promise<LintResult[]> {
    const context = await (await this.browse()).newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const tab = await context.newPage();
      await openSettled(tab, await this.resolve(url));
      return lintDesign(await extractDesignFacts(tab));
    } finally { await context.close(); }
  }

  async startReview(spec: ReviewSpec): Promise<ReviewRun> {
    const viewport = spec.viewport ?? { width: 1280, height: 800 };
    const typical = await loadAbility('typical');
    const archetype = await loadArchetype(join(REPO, 'fixtures/archetypes/returning-customer.yaml')).catch(() => NEUTRAL_ARCHETYPE);
    const context = await (await this.browse()).newContext({ viewport });
    try {
      const tab = await context.newPage();
      await openSettled(tab, await this.resolve(spec.url));
      const facts = await extractDesignFacts(tab);
      const page = await extractPage(tab);
      const inView = page.elements.filter((e) => e.box.y < viewport.height && e.box.y + e.box.height > 0);
      const marks = new Map(inView.map((e, i) => [i + 1, e]));
      const png = await markedScreenshot(tab, [...marks].map(([m, e]) => ({ mark: m, ...e.box })));
      const a = audit({ page, ability: { ...typical, senses: { ...typical.senses, viewport: { ...viewport, touch: false } } }, archetype,
        jargon: [], keySelectors: [], seed: spec.url, draws: 1 });
      const run: ReviewRun = {
        id: makeId('review'), kind: 'review', status: 'ready', created: new Date().toISOString(), turns: [],
        url: spec.url, ...(spec.brief ? { brief: spec.brief } : {}), facts, lint: lintDesign(facts),
        readsFirst: a.readsFirst.fixations.map((f, i) => ({ fixation: i + 1, newlyLegible: f.newlyLegible })),
        marks: Object.fromEntries([...marks].map(([m, e]) => [m, { selector: e.selector, text: e.text, role: e.role }])),
        screenshot: png.toString('base64'),
      };
      this.reviewRuns.set(run.id, run);
      return run;
    } finally { await context.close(); }
  }

  async startComparison(spec: { first: string; second: string; brief?: string; viewport?: { width: number; height: number } }): Promise<ComparisonRun> {
    const viewport = spec.viewport ?? { width: 1280, height: 800 };
    const shots: string[] = [], summaries: string[] = [];
    for (const [label, url] of [['First', spec.first], ['Second', spec.second]] as const) {
      const context = await (await this.browse()).newContext({ viewport });
      try {
        const tab = await context.newPage();
        await openSettled(tab, await this.resolve(url));
        const f = await extractDesignFacts(tab);
        const list = <T>(xs: { value: T; count: number }[], unit = '') => xs.map((x) => `${x.value}${unit} ×${x.count}`).join(', ');
        summaries.push([`${label} version:`,
          `  font sizes: ${list(f.fontSizes, ' px')}`,
          `  buttons: ${f.buttons.map((b) => `"${b.text}" ${b.filled ? 'filled' : 'not filled'}`).join('; ') || 'none'}`,
          `  lowest contrast: ${f.contrastPairs[0] ? `${f.contrastPairs[0].ratio.toFixed(2)}:1 at ${f.contrastPairs[0].sizePx} px` : 'none'}`,
          `  lint: ${lintDesign(f).filter((r) => !r.ok).map((r) => `${r.rule} fails (${r.message})`).join('; ') || 'all rules pass'}`].join('\n'));
        shots.push((await tab.screenshot()).toString('base64'));
      } finally { await context.close(); }
    }
    const text = [
      'You are comparing two versions of the same screen as an experienced product designer. The first image is the',
      'first version and the second image is the second. For each design dimension, say which version is better, or',
      '"same" if neither is. Then give an overall verdict. Judge the design, not the order they are shown in.',
      spec.brief ? `\nThe look the designer wants: ${spec.brief}` : '',
      `\nDimensions: ${DIMENSIONS.join(', ')}.`,
      '\nMeasured facts:', ...summaries,
    ].filter((l) => l !== '').join('\n');
    const run: ComparisonRun = { id: makeId('comparison'), kind: 'comparison', status: 'ready', created: new Date().toISOString(), turns: [],
      first: spec.first, second: spec.second, ...(spec.brief ? { brief: spec.brief } : {}), text, screenshots: [shots[0]!, shots[1]!] };
    this.reviewRuns.set(run.id, run);
    return run;
  }

  comparisonInputs(runId: string): { text: string; images: [string, string] } {
    const run = this.getRun(runId);
    if (run.kind !== 'comparison') throw new Error(`${runId} is not a comparison`);
    run.status = 'begun';
    return { text: run.text, images: run.screenshots };
  }

  async submitComparison(runId: string, comparison: Comparison): Promise<Comparison> {
    const run = this.getRun(runId);
    if (run.kind !== 'comparison') throw new Error(`${runId} is not a comparison`);
    run.result = comparison;
    run.turns.push({ turn: comparison, outcome: `overall: ${comparison.overall}` });
    run.status = 'done';
    await this.saveReview(run);
    return comparison;
  }

  reviewInputs(runId: string): { text: string; image: string } {
    const run = this.getRun(runId);
    if (run.kind !== 'review') throw new Error(`${runId} is not a review`);
    run.status = 'begun';
    const f = run.facts;
    const list = <T>(xs: { value: T; count: number }[], unit = '') => xs.map((x) => `${x.value}${unit} ×${x.count}`).join(', ');
    const text = [
      'You are reviewing how this interface looks, as an experienced product designer. The screenshot shows the first',
      'viewport with numbered marks. Every note must name one mark. Cite only numbers that appear in the design facts',
      'below; a note citing a size, colour or ratio not in the facts is dropped. Return at most ten notes, ranked, and',
      'up to three things to keep. No overall score.',
      run.brief ? `\nThe look the designer wants: ${run.brief}` : '',
      '\nMarks:',
      ...Object.entries(run.marks).map(([m, e]) => `  [${m}] ${e.role}${e.text ? ` "${e.text.slice(0, 60)}"` : ''}`),
      '\nDesign facts:',
      `  font sizes: ${list(f.fontSizes, ' px')}`,
      `  font weights: ${list(f.fontWeights)}`,
      `  text colours: ${list(f.textColours)}`,
      `  fills: ${list(f.fillColours)}`,
      `  spacing values: ${list(f.spacing, ' px')}`,
      `  text left edges: ${list(f.leftEdges, ' px')}`,
      `  contrast pairs, lowest first: ${f.contrastPairs.slice(0, 8).map((p) => `${p.ratio.toFixed(2)}:1 at ${p.sizePx} px (${p.samples[0]})`).join('; ')}`,
      `  buttons: ${f.buttons.map((b) => `"${b.text}" ${b.filled ? 'filled' : 'not filled'}`).join('; ') || 'none'}`,
      '\nLint:',
      ...run.lint.map((r) => `  ${r.skipped ? 'skipped' : r.ok ? 'ok' : 'FAILS'} ${r.rule}: ${r.message}`),
      '\nWhat reads first for a typical viewer (attention model, uncalibrated), fixation by fixation:',
      ...run.readsFirst.map((r) => `  ${r.fixation}. ${r.newlyLegible.join(' · ') || '—'}`),
      '\nWhen you are done, call submit_review once with your notes.',
    ].filter((l) => l !== '').join('\n');
    return { text, image: run.screenshot };
  }

  async submitReview(runId: string, review: Review): Promise<ReviewResult> {
    const run = this.getRun(runId);
    if (run.kind !== 'review') throw new Error(`${runId} is not a review`);
    const facts = factStrings(run.facts);
    const measured = run.facts.fontSizes.map((x) => x.value);
    const isDifference = (n: string) => n.endsWith('px') && measured.some((a) => measured.some((b) => Math.abs(Math.abs(a - b) - parseFloat(n)) < 0.01));
    const accepted: Review['notes'] = [], dropped: ReviewResult['dropped'] = [];
    for (const note of review.notes) {
      if (!run.marks[note.mark]) { dropped.push({ note, reason: `no mark [${note.mark}]` }); continue; }
      const invented = citedNumbers([note.observation, ...note.evidence].join(' ')).filter((n) => !facts.has(n) && !isDifference(n));
      if (invented.length) { dropped.push({ note, reason: `cites numbers not in the facts: ${invented.join(', ')}` }); continue; }
      accepted.push(note);
    }
    run.result = { accepted, dropped, keep: review.keep, summary: review.summary };
    run.turns.push({ turn: review, outcome: `${accepted.length} accepted, ${dropped.length} dropped` });
    run.status = 'done';
    await this.saveReview(run);
    return run.result;
  }

  drive(runId: string, complete: Complete, runner: string): void {
    const run = this.getRun(runId);
    if (run.status !== 'ready') throw new Error(`${runId} is ${run.status}`);
    run.runner = runner;
    const job = run.kind === 'review' ? driveReview(this, runId, complete).then((m) => [m])
      : run.kind === 'comparison' ? driveComparison(this, runId, complete).then((m) => [m])
      : driveFirstClick(this, runId, complete);
    job.then(async (models) => {
      run.models = models;
      if (run.kind === 'first_click') {
        await mkdir(this.recordDir, { recursive: true });
        await writeFile(join(this.recordDir, `${run.id}.json`), JSON.stringify(run, null, 2));
      }
    }).catch(async (e: Error) => {
      run.error = e.message;
      run.status = 'cancelled';
      if (run.kind !== 'first_click') await this.saveReview(run);
    });
  }
}

export async function driveReview(store: ReviewStore, runId: string, complete: Complete): Promise<string> {
  const { text, image } = store.reviewInputs(runId);
  const { value, model } = await complete({ system: REVIEWER_SYSTEM_PROMPT, user: text, images: [image], schema: ReviewSchema });
  await store.submitReview(runId, value);
  return model;
}

export async function driveComparison(store: ReviewStore, runId: string, complete: Complete): Promise<string> {
  const { text, images } = store.comparisonInputs(runId);
  const { value, model } = await complete({ system: REVIEWER_SYSTEM_PROMPT, user: text, images, schema: ComparisonSchema });
  await store.submitComparison(runId, value);
  return model;
}
