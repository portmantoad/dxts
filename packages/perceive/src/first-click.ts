// Single-screen glance, first-click, audit, and what-if session runner shared by peeper and homunculus.
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Browser, Page } from 'playwright';
import type { Archetype } from '@dxts/core/types.ts';
import { loadAbility, loadArchetype, REPO, RUNS } from '@dxts/core/personas.ts';
import { identityHits, modelFacingFields } from '@dxts/core/identity-lint.ts';
import { PERSONA_SYSTEM, personaBrief, TurnSchema, type Turn } from '@dxts/core/brief.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { FIRST_CLICK_QUESTION, GIVE_UP, LOOK_REGIONS, markOptions, seededUniform, type Decide } from '@dxts/core/runners/decision-api.ts';
import type { Fixation } from './attention/glance.ts';
import { audit, type AuditResult } from './audit/audit.ts';
import { whatIf, type WhatIfResult } from './audit/whatif.ts';
import { resolveSelectors } from './audit/resolve.ts';
import { serve, type Served } from './browser/serve.ts';
import { contextFor, fenceLocal, launchBrowser, openSettled, seedStorage } from './browser/session.ts';
import { extractPage, type PageExtract } from './perceive/extract.ts';
import type { Observation } from './perceive/observe.ts';
import { DECIDE_SEC, LookSession } from './look.ts';

export const LOOK_BUDGET_SEC = 10;

export const NEUTRAL_ARCHETYPE: Archetype = {
  id: 'neutral', report: { name: 'Neutral', bio: 'No vocabulary or habits.', basis: 'harness default' }, context: '',
  domainKnowledge: 0, knowledge: { familiar: [], unfamiliar: [], habits: [] }, timePressure: 1, goals: [], source: 'manual',
};

export interface FirstClickSpec {
  url: string;
  ability: string;
  goal: string;
  keySelectors?: string[];
  archetype?: string;
  jargon?: string[];
  seed?: string;
  patch?: string;
  localStorage?: Record<string, string>;
  lookBudgetSec?: number;
}

export interface FirstClickRun {
  id: string;
  kind: 'first_click';
  status: 'ready' | 'begun' | 'done' | 'cancelled';
  created: string;
  turns: { turn: unknown; outcome: string }[];
  runner?: string;
  models?: string[];
  error?: string;
  url: string;
  ability: string;
  archetype: string;
  goal: string;
  keySelectors: string[];
  brief: string;
  observation: string;
  marks: Record<number, { selector: string; role: string; text: string; control: boolean }>;
  fixations: Fixation[];
  looks: { target: string; where: string; fruitless: boolean; atSec: number }[];
  secondsToChoice?: number;
  lookBudgetSec?: number;
  result?: { outcome: 'clicked' | 'dead_click' | 'gave_up' | 'invalid'; mark?: number; selector?: string; text?: string; key?: boolean; control?: boolean };
  spread?: { mark: number | null; look?: string; selector?: string; text?: string; key: boolean; p: number }[];
}

export type FirstClickSpread = NonNullable<FirstClickRun['spread']>[number];

export interface FirstClickHost {
  begin(runId: string): string;
  act(runId: string, turn: Turn): Promise<string>;
  get(runId: string): FirstClickRun | { status: string };
  memoryFor(runId: string): string;
}

export async function settledPage(tab: Page, pending: Set<unknown>): Promise<void> {
  const cap = Date.now() + 10_000;
  await tab.waitForLoadState('load', { timeout: 10_000 }).catch(() => {});
  let quietSince = 0;
  while (Date.now() < cap) {
    if (pending.size) quietSince = 0; else if (!quietSince) quietSince = Date.now();
    if (quietSince && Date.now() - quietSince >= 500) break;
    await tab.waitForTimeout(50);
  }
}

export async function keysInPage(tab: Page, page: PageExtract, keys: string[]): Promise<string[]> {
  if (!keys.length) return [];
  const sels = page.elements.map((e) => e.selector);
  const hit = await tab.evaluate(({ sels, keys }) => sels.filter((s) => {
    let el: Element | null = null;
    try { el = document.querySelector(s); } catch { return false; }
    return !!el && keys.some((k) => { try { return el!.matches(k) || !!el!.closest(k); } catch { return false; } });
  }), { sels, keys }).catch(() => [] as string[]);
  return [...new Set([...keys, ...hit])];
}

export function noteObservationMarks(run: FirstClickRun, observation: Observation, page: PageExtract): void {
  for (const [m, elementId] of observation.marks) {
    const el = page.elements[elementId]!;
    run.marks[m] = { selector: el.selector, role: el.role, text: el.text, control: el.kind === 'control' };
  }
}

export async function prepareFirstClick(browser: Browser, resolveUrl: (u: string) => Promise<string>, spec: FirstClickSpec): Promise<{ run: FirstClickRun; session: LookSession }> {
  const ability = await loadAbility(spec.ability);
  const archetype = spec.archetype ? await loadArchetype(spec.archetype)
    : await loadArchetype(join(REPO, 'fixtures/archetypes/returning-customer.yaml')).catch(() => NEUTRAL_ARCHETYPE);
  const hits = identityHits(modelFacingFields(archetype, ability));
  if (hits.length) throw new Error(`identity lint: ${hits.map((h) => `${h.field}: "${h.word}" (${h.category})`).join('; ')}`);
  const runId = `first-click-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
  const seed = spec.seed ?? runId;
  const context = await contextFor(browser, ability);
  const url = await resolveUrl(spec.url);
  await fenceLocal(context, url);
  if (spec.localStorage) await seedStorage(context, spec.localStorage);
  let page: PageExtract, keys: string[] = [];
  try {
    const tab = await context.newPage();
    const pending = new Set<unknown>();
    tab.on('request', (r) => pending.add(r)); tab.on('requestfinished', (r) => pending.delete(r)); tab.on('requestfailed', (r) => pending.delete(r));
    await tab.goto(url);
    await settledPage(tab, pending);
    if (spec.patch) { await tab.evaluate(spec.patch); await settledPage(tab, pending); }
    page = await extractPage(tab, 'sight', ability.senses.device?.kind === 'phone');
    keys = await keysInPage(tab, page, spec.keySelectors ?? []);
  } finally { await context.close(); }

  const session = new LookSession(page, ability, archetype, spec.jargon ?? [], seed);
  session.start();
  const observation = session.observation();
  const run: FirstClickRun = {
    id: runId, kind: 'first_click', status: 'ready', created: new Date().toISOString(), turns: [],
    url: spec.url, ability: ability.id, archetype: archetype.id, goal: spec.goal, keySelectors: keys,
    brief: personaBrief(ability, archetype, spec.goal, 'first_click'), observation: observation.text, fixations: session.fixations,
    marks: {}, looks: [], ...(spec.lookBudgetSec ? { lookBudgetSec: spec.lookBudgetSec } : {}),
  };
  noteObservationMarks(run, observation, page);
  return { run, session };
}

export function stepFirstClick(run: FirstClickRun, session: LookSession, turn: Turn): string {
  if (turn.action.type === 'read') turn = { ...turn, action: { ...turn.action, type: 'look' } };
  if (!['look', 'click', 'give_up'].includes(turn.action.type)) {
    session.seconds += DECIDE_SEC;
    const recent = run.turns.slice(-2).every((t) => (t as { outcome: string }).outcome.startsWith('In this test'));
    if (recent && run.turns.length >= 2) {
      run.result = { outcome: 'invalid' };
      run.status = 'done';
      const outcome = 'The test is over. Stop here.';
      run.turns.push({ turn, outcome });
      return outcome;
    }
    const outcome = 'In this test you can only look (or read) to see more, then click one mark or give up. Nothing else happens on this screen.';
    run.turns.push({ turn, outcome });
    return outcome;
  }
  if (turn.action.type === 'look') {
    if (session.seconds >= (run.lookBudgetSec ?? LOOK_BUDGET_SEC)) {
      const outcome = 'You have spent your time looking. Choose now: click one mark, or give up.';
      run.turns.push({ turn, outcome });
      return outcome;
    }
    const markEl = turn.action.target === undefined ? undefined : [...session.marks.byElement].find(([, m]) => m === turn.action.target)?.[0];
    const done = session.look({ ...(markEl !== undefined ? { elementId: markEl } : {}), ...(turn.action.text ? { text: turn.action.text } : {}) });
    let outcome: string;
    if (!done) {
      session.seconds += DECIDE_SEC;
      outcome = `You can't look at that: give a mark number you were shown, or a part of the page such as "left" or "top right".`;
    } else {
      const observation = session.observation();
      run.observation = observation.text;
      noteObservationMarks(run, observation, session.page);
      run.looks.push({ target: turn.action.target !== undefined ? `[${turn.action.target}]` : turn.action.text ?? '', where: done.where,
        fruitless: done.fruitless, atSec: Number(session.seconds.toFixed(2)) });
      const left = Math.max(0, (run.lookBudgetSec ?? LOOK_BUDGET_SEC) - session.seconds);
      outcome = [`You look at ${done.where}.${done.fruitless ? ' Nothing new catches your eye.' : ''}`, '', observation.text, '',
        left > 0 ? `About ${Math.round(left)} seconds left to choose.` : 'Time is up: choose now, click one mark or give up.'].join('\n');
    }
    run.turns.push({ turn, outcome });
    return outcome;
  }

  run.secondsToChoice = Number((session.seconds + DECIDE_SEC).toFixed(2));
  let outcome: string;
  if (turn.action.type === 'give_up') {
    run.result = { outcome: 'gave_up' };
    outcome = 'You gave up. The test is over. Stop here.';
  } else if (turn.action.type !== 'click') {
    run.result = { outcome: 'invalid' };
    outcome = 'The test is over. Stop here.';
  } else {
    const target = turn.action.target === undefined ? undefined : run.marks[turn.action.target];
    if (!target) {
      run.result = { outcome: 'dead_click', ...(turn.action.target !== undefined ? { mark: turn.action.target } : {}) };
      outcome = `Nothing happened: there is no mark [${turn.action.target ?? '?'}] in what you saw. The test is over. Stop here.`;
    } else {
      run.result = { outcome: 'clicked', mark: turn.action.target!, selector: target.selector, text: target.text,
        key: run.keySelectors.includes(target.selector), control: target.control };
      outcome = 'Your click is recorded. The test is over. Stop here.';
    }
  }
  run.turns.push({ turn, outcome });
  run.status = 'done';
  return outcome;
}

const MAX_DECISIONS = 6;

export async function decideFirstClick(store: FirstClickHost, runId: string, decide: Decide, seed: string): Promise<{ spread: FirstClickSpread[]; model: string; cost: number; decisions: number }> {
  store.begin(runId);
  const run = store.get(runId) as FirstClickRun;
  const brief = run.brief.split('\nThis is a first-click test')[0]!;
  let seen = run.observation, cost = 0, model = '', spread: FirstClickSpread[] = [];
  for (let step = 0; step < MAX_DECISIONS; step++) {
    const canLook = !/Time is up: choose now/.test(seen) && step < MAX_DECISIONS - 1;
    const options = Object.fromEntries(Object.entries(markOptions(seen)).filter(([k]) => k === GIVE_UP || run.marks[Number(k)]?.control !== false));
    if (canLook) for (const r of LOOK_REGIONS) options[`look ${r}`] = `Look more closely at the ${r} of the page before choosing`;
    const answer = await decide(`${brief}\n\nWhat they see now:\n${seen}`, FIRST_CLICK_QUESTION, options);
    cost += answer.cost; model = answer.model;
    const total = Object.values(answer.probabilities).reduce((t, p) => t + p, 0) || 1;
    spread = Object.entries(answer.probabilities).map(([k, p]): FirstClickSpread => {
      if (k === GIVE_UP) return { mark: null, key: false, p: p / total };
      if (k.startsWith('look ')) return { mark: null, look: k.slice(5), key: false, p: p / total };
      const m = run.marks[Number(k)];
      return { mark: Number(k), ...(m ? { selector: m.selector, text: m.text } : {}), key: !!m && run.keySelectors.includes(m.selector), p: p / total };
    }).sort((a, b) => b.p - a.p);
    let u = seededUniform(`${seed}/${step}`), pick = spread.at(-1)!;
    for (const x of spread) { if (u < x.p) { pick = x; break; } u -= x.p; }
    const action: Turn['action'] = pick.look ? { type: 'look', text: pick.look }
      : pick.mark === null ? { type: 'give_up', text: 'Nothing here looks right.' } : { type: 'click', target: pick.mark };
    run.spread = spread;
    run.models = [model];
    seen = await store.act(runId, { reaction: '', expectationMet: 'n/a', remark: '', expectation: '', expectSee: [], confidence: pick.p, action });
    if (store.get(runId).status === 'done') return { spread, model, cost, decisions: step + 1 };
  }
  await store.act(runId, { reaction: '', expectationMet: 'n/a', remark: '', expectation: '', expectSee: [], confidence: 0, action: { type: 'give_up', text: 'Out of time.' } });
  return { spread, model, cost, decisions: MAX_DECISIONS };
}

export async function driveFirstClick(store: FirstClickHost, runId: string, complete: Complete, maxTurns = 30): Promise<string[]> {
  const models: string[] = [];
  let shown = store.begin(runId);
  for (let i = 0; i < maxTurns; i++) {
    const user = i === 0 ? shown : `${store.memoryFor(runId)}\n\n${shown}`;
    const { value, model } = await complete({ system: PERSONA_SYSTEM, user, schema: TurnSchema, run: runId });
    models.push(model);
    (store.get(runId) as FirstClickRun).models = [...models];
    shown = await store.act(runId, value);
    if (store.get(runId).status === 'done') break;
  }
  return models;
}

export class PageStore implements FirstClickHost {
  private readonly runs = new Map<string, FirstClickRun>();
  private readonly sessions = new Map<string, LookSession>();
  protected browser?: Browser;
  protected server?: Served;

  constructor(readonly root = process.cwd(), readonly recordDir = RUNS) {}

  async resolve(url: string): Promise<string> {
    if (!url.startsWith('/')) return url;
    this.server ??= await serve(REPO);
    return this.server.url + url;
  }

  async browse(): Promise<Browser> {
    this.browser ??= await launchBrowser();
    return this.browser;
  }

  get(runId: string): FirstClickRun {
    const run = this.runs.get(runId);
    if (!run) throw new Error(`no run ${runId}`);
    return run;
  }

  async startFirstClick(spec: FirstClickSpec): Promise<FirstClickRun> {
    const { run, session } = await prepareFirstClick(await this.browse(), (u) => this.resolve(u), spec);
    this.runs.set(run.id, run);
    this.sessions.set(run.id, session);
    return run;
  }

  begin(runId: string): string {
    const run = this.get(runId);
    if (run.status === 'done' || run.status === 'cancelled') return 'This run is over. Stop here.';
    run.status = 'begun';
    return [PERSONA_SYSTEM, '', run.brief, '', run.observation, '', `About ${run.lookBudgetSec ?? LOOK_BUDGET_SEC} seconds to choose.`].join('\n');
  }

  memoryFor(runId: string): string {
    const run = this.get(runId);
    const recent = run.turns.slice(-5).map((t) => {
      const turn = t.turn as Turn;
      const a = turn.action;
      const what = a.type === 'look' ? `looked at ${a.target !== undefined ? `[${a.target}]` : a.text ?? 'the page'}` : a.type;
      return `- You ${what}. You said: "${turn.remark}"`;
    });
    return [run.brief, ...(recent.length ? ['', 'What you have done so far:', ...recent] : [])].join('\n');
  }

  async act(runId: string, turn: Turn): Promise<string> {
    const run = this.get(runId);
    if (run.status === 'done' || run.status === 'cancelled') return 'This run is over. Stop here.';
    if (run.status !== 'begun') return 'Call begin first.';
    const out = stepFirstClick(run, this.sessions.get(runId)!, turn);
    if ((run.status as string) === 'done') {
      await mkdir(this.recordDir, { recursive: true });
      await writeFile(join(this.recordDir, `${run.id}.json`), JSON.stringify(run, null, 2));
    }
    return out;
  }

  async auditUrl(url: string, abilityId: string, keySelectors: string[], archetypePath?: string): Promise<AuditResult> {
    const ability = await loadAbility(abilityId);
    const archetype = archetypePath ? await loadArchetype(archetypePath) : NEUTRAL_ARCHETYPE;
    const context = await contextFor(await this.browse(), ability);
    try {
      const tab = await context.newPage();
      await openSettled(tab, await this.resolve(url));
      const extract = await extractPage(tab);
      const keys = await resolveSelectors(tab, extract, keySelectors);
      return audit({ page: extract, ability, archetype, jargon: [], keySelectors: keys, seed: `audit/${url}/${abilityId}` });
    } finally { await context.close(); }
  }

  async whatIf(url: string, abilityId: string, selector: string): Promise<WhatIfResult> {
    return whatIf({ browser: await this.browse(), url: await this.resolve(url), ability: await loadAbility(abilityId), archetype: NEUTRAL_ARCHETYPE,
      jargon: [], selector, seed: `whatif/${url}/${abilityId}` });
  }

  async screenshot(url: string, viewport = { width: 1280, height: 800 }): Promise<Buffer> {
    const context = await (await this.browse()).newContext({ viewport });
    try {
      const tab = await context.newPage();
      await openSettled(tab, await this.resolve(url));
      return await tab.screenshot();
    } finally { await context.close(); }
  }

  async close(): Promise<void> {
    await this.browser?.close();
    await this.server?.close();
  }
}
