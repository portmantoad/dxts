// Behaviour runs on a project's own goals, against the running app: every confirmed goal of every confirmed archetype,
// for each ability and seed.
// Seeds are the outer loop, so a run stopped early by its call budget still covers every goal and ability once.
import { nativeTarget } from './device/device.ts';
import { execSync } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { parse } from 'yaml';
import { fenceLocal, seedStorage, MICROPHONE_GRANT } from '@dxts/perceive/browser/session.ts';
import { checkSuccess, successProblem } from './director/success.ts';
import { logRequests } from './director/requests.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { drivePersona } from './runners/direct.ts';
import type { PersonaRunRecord, RunStore } from './runners/runs.ts';

export function keyReadBeforeUse(run: PersonaRunRecord): boolean | undefined {
  const key = run.task.keyElements?.[0];
  if (!key || !run.personaTurns) return undefined;
  let element: string | undefined, read = false;
  for (const t of run.personaTurns) {
    for (const k of t.keys ?? []) if (k.selector === key) { element = k.element; if (k.zone === 'legible' || (k.legible > 0 && k.legible * 2 >= Math.max(1, k.words))) read = true; }
    if (element && t.target === element && ['click', 'type', 'select', 'focus'].includes(t.turn.action.type)) return read;
  }
  return read;
}
import { extractPage } from '@dxts/perceive/perceive/extract.ts';
import { resolveSelectors } from '@dxts/perceive/audit/resolve.ts';
import { GoalScent, scentText } from '@dxts/perceive/scent/scent.ts';
import { scentLines, scentLint } from '@dxts/perceive/scent/lint.ts';
import { NECESSITY, type Archetype, type Task } from '@dxts/core/types.ts';
import { checkArchetype } from '@dxts/core/personas.ts';

export interface GoalRow {
  goal: string;
  archetype: string;
  ability: string;
  seed: number;
  run: string;
  outcome: string;
  pictures?: true;                 // the goal's looks showed the model a picture: compare with like only
  steps?: { reached: number; of: number; stuckAt?: string };
  reached?: true;
  actions: number;
  target: number;                  // a target, not a stop
  overTarget: number;              // actions ÷ target
  seconds: number;
  patienceLeft: number;
  patienceMax: number;
  looks: number;
  frictionPoints: number;
  successTurn: number | null;
  wallSeconds: number;             // real time, renders and model calls included
  keyRead?: boolean;
  longOps?: number;
  models: string[];
  error?: string;
}

// ${NAME} is the environment's NAME. Upper case only, so a check's template literal is left alone; an unset name
// throws.
export function expandEnv<T>(value: T, where: string, env: NodeJS.ProcessEnv = process.env): T {
  const visit = (v: unknown): unknown => {
    if (typeof v === 'string') return v.replace(/\$\{([A-Z_][A-Z0-9_]*)\}/g, (_, name: string) => {
      const got = env[name];
      if (got === undefined) throw new Error(`${where}: \${${name}} is not set (the playtest's env.sh or .env.local sets it)`);
      return got;
    });
    if (Array.isArray(v)) return v.map(visit);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, visit(x)]));
    return v;
  };
  return visit(value) as T;
}

export async function loadProjectGoals(dir: string): Promise<{ archetype: Archetype; file: string; goals: Task[] }[]> {
  const read = async (sub: string) => Promise.all((await readdir(join(dir, sub))).filter((f) => f.endsWith('.yaml')).sort()
    .map(async (f) => ({ file: join(dir, sub, f), value: expandEnv(parse(await readFile(join(dir, sub, f), 'utf8')), join(sub, f)) })));
  const goals = new Map((await read('goals')).map((g) => [g.value.id as string, g.value as Task]));
  // A bad necessity makes Patience NaN and ends runs early.
  for (const [id, g] of goals) if (g.necessity !== undefined && !(g.necessity in NECESSITY))
    throw new Error(`goal ${id}: necessity "${g.necessity}" is not one of ${Object.keys(NECESSITY).join(', ')}`);
  for (const [id, g] of goals) { const p = !g.unconfirmed && !g.unsupported && g.success ? successProblem(g.success) : undefined; if (p) throw new Error(`goal ${id}: ${p}`); }
  return (await read('archetypes')).filter((a) => !a.value.unconfirmed).map((a) => ({
    archetype: checkArchetype(a.value, a.file), file: a.file,
    // A goal from the pitch has no start URL yet.
    goals: (a.value.goals as string[]).map((id) => goals.get(id)).filter((g): g is Task => !!g && !g.unconfirmed && !g.unsupported && !!g.startUrl),
  }));
}

// The last row for a pair wins, so a resumed batch reads right.
export function failedPairs(rows: (Pick<GoalRow, 'goal' | 'ability' | 'outcome'> & Partial<Pick<GoalRow, 'reached'>>)[]): Set<string> {
  const last = new Map<string, boolean>();
  for (const r of rows) if (r.outcome !== 'error') last.set(`${r.goal}/${r.ability}`, r.outcome === 'success' || !!r.reached);
  return new Set([...last].filter(([, ok]) => !ok).map(([k]) => k));
}

// An error is not a result, so those runs are played again.
export type DoneRow = Pick<GoalRow, 'archetype' | 'goal' | 'ability' | 'seed' | 'outcome'>;
export const runKey = (r: Pick<GoalRow, 'archetype' | 'goal' | 'ability' | 'seed'>) => `${r.archetype}/${r.goal}/${r.ability}/${r.seed}`;
export function doneRuns(rows: DoneRow[]): Set<string> {
  return new Set(rows.filter((r) => r.outcome !== 'error').map(runKey));
}

// With a batch, only that batch's files (HOMUNCULUS_BATCH): a project's runs/ holds every earlier batch too.
export async function loadResults(path: string, batch?: string): Promise<{ rows: GoalRow[]; made: Record<string, unknown>[] }> {
  const files = (await stat(path)).isDirectory()
    ? (await readdir(path)).filter((f) => /^goals-.*\.json$/.test(f)).sort().map((f) => join(path, f)) : [path];
  const all = (await Promise.all(files.map(async (f) => JSON.parse(await readFile(f, 'utf8')) as { rows?: GoalRow[]; made?: Record<string, unknown> })))
    .filter((r) => !batch || r.made?.batch === batch);
  return { rows: all.flatMap((r) => r.rows ?? []), made: all.flatMap((r) => (r.made ? [r.made] : [])) };
}

// A runner error every later run would hit too: the plan's usage limit, or a sign-out. A batch stops on these with
// STOPPED_EXIT; other errors stop only the goal's own run.
export const STOPPED_EXIT = 75;                                       // EX_TEMPFAIL: try again later
export function stopsTheBatch(error: string): boolean {
  return /\b(session|usage|weekly|daily|rate) limit|limit (reached|exceeded)|not signed in/i.test(error);
}

export function stepsOf(cps: { label: string; turn: number | null }[] | undefined): Pick<GoalRow, 'steps'> {
  if (!cps?.length) return {};
  const miss = cps.find((c) => c.turn === null);
  return { steps: { reached: cps.filter((c) => c.turn !== null).length, of: cps.length, ...(miss ? { stuckAt: miss.label } : {}) } };
}

export async function runGoals(opts: {
  store: RunStore; complete: Complete; dir: string; baseUrl: string; abilities: string[]; seeds: number; firstSeed?: number;
  only?: string; pairs?: Set<string>; skip?: Set<string>; beforeEach?: string; onRow?: (row: GoalRow) => void;
}): Promise<{ rows: GoalRow[]; stopped?: string }> {
  const project = await loadProjectGoals(opts.dir);
  const rows: GoalRow[] = [];
  const first = opts.firstSeed ?? 0;
  for (let s = first; s < first + opts.seeds; s++) for (const { archetype, file, goals } of project) for (const goal of goals) for (const ability of opts.abilities) {
    if (opts.only && !opts.only.split(",").includes(goal.id)) continue;
    if (opts.pairs && !opts.pairs.has(`${goal.id}/${ability}`)) continue;
    if (opts.skip?.has(runKey({ archetype: archetype.id, goal: goal.id, ability, seed: s }))) continue;
    // The system's sh: zsh isn't on every machine; a script's own #! line picks its shell.
    if (opts.beforeEach) execSync(opts.beforeEach, { stdio: 'inherit', shell: '/bin/sh' });
    // A native app's goal starts at ios-app:// or android-app://, without the base URL.
    const startUrl = /^(https?|ios-app|android-app):/.test(goal.startUrl) ? goal.startUrl : `${opts.baseUrl}${goal.startUrl}`;
    const t0 = Date.now();
    let run: { id: string };
    try { run = await opts.store.startPersonaRun({ task: { ...goal, startUrl }, ability, archetype: file, seed: `goals/${goal.id}/${ability}/${s}` }); }
    catch (e) {
      // A run that can't start is that run's error, not the batch's: record it and go on.
      const row: GoalRow = { goal: goal.id, archetype: archetype.id, ability, seed: s, run: '', outcome: 'error', actions: 0, target: goal.maxActions, overTarget: 0, seconds: 0, patienceLeft: 0, patienceMax: 0,
        looks: 0, frictionPoints: 0, successTurn: null, wallSeconds: Math.round((Date.now() - t0) / 1000), longOps: 0, models: [], error: `couldn't start: ${(e as Error).message.split('\n')[0]}` };
      rows.push(row);
      opts.onRow?.(row);
      continue;
    }
    let error: string | undefined, models: string[] = [];
    try { models = await drivePersona(opts.store, run.id, opts.complete); } catch (e) { error = (e as Error).message; await opts.store.cancel(run.id); }
    const r = opts.store.get(run.id) as PersonaRunRecord;
    const sum = r.summary;
    const row: GoalRow = { goal: goal.id, archetype: archetype.id, ability, seed: s, run: run.id, ...(goal.seesPictures ? { pictures: true as const } : {}), outcome: error ? 'error' : sum?.outcome ?? 'unfinished',
      actions: sum?.actions ?? 0, target: goal.maxActions, overTarget: Number(((sum?.actions ?? 0) / goal.maxActions).toFixed(2)), seconds: sum?.seconds ?? 0, patienceLeft: sum?.patienceLeft ?? 0, patienceMax: sum?.patienceMax ?? 0,
      looks: sum?.looks ?? 0, frictionPoints: sum?.frictionPoints ?? 0, successTurn: sum?.successTurn ?? null, wallSeconds: Math.round((Date.now() - t0) / 1000),
      ...(error ? {} : { keyRead: keyReadBeforeUse(r) ?? true }), longOps: (r.personaTurns ?? []).filter((t) => t.longOp).length,
      ...stepsOf(sum?.checkpoints), ...(goal.openEnded && !error && (sum?.outcome === 'success' || sum?.successTurn != null) ? { reached: true as const } : {}), models: [...new Set(models)], ...(error ? { error } : {}) };
    rows.push(row);
    opts.onRow?.(row);
    if (error) return { rows, stopped: error };
  }
  return { rows };
}

// Neither the success check nor any checkpoint may already hold: that would count every run a success. Only the first
// key element: the rest are on later pages.
export interface SmokeRow { goal: string; ok: boolean; problems: string[]; scent?: string[] }
export async function smokeGoals(o: { dir: string; baseUrl: string; browser: Browser; beforeEach?: string; only?: string; settleMs?: number }): Promise<SmokeRow[]> {
  const seen = new Set<string>(), rows: SmokeRow[] = [];
  for (const { goals } of await loadProjectGoals(o.dir)) for (const goal of goals) {
    if (seen.has(goal.id) || (o.only && !o.only.split(',').includes(goal.id))) continue;
    seen.add(goal.id);
    if (nativeTarget(goal.startUrl)) { rows.push({ goal: goal.id, ok: true, problems: ['a native app: smoke checks web goals only, so far'] }); continue; }
    if (o.beforeEach) execSync(o.beforeEach, { stdio: 'inherit', shell: '/bin/sh' });
    const url = /^https?:/.test(goal.startUrl) ? goal.startUrl : `${o.baseUrl}${goal.startUrl}`;
    const context = await o.browser.newContext({ viewport: goal.setup?.window ?? { width: 1280, height: 800 } });
    const problems: string[] = [];
    let scent: string[] | undefined;
    try {
      await fenceLocal(context, url, goal.setup?.paths, goal.setup?.block);
      if (goal.setup?.localStorage) await seedStorage(context, goal.setup.localStorage);
      if (goal.setup?.sessionStorage) await seedStorage(context, goal.setup.sessionStorage, 'session');
      if (goal.setup?.microphone) await context.grantPermissions(MICROPHONE_GRANT, { origin: new URL(url).origin });
      logRequests(context);
      const page = await context.newPage();
      // Signed in first: a goal behind a sign-in link otherwise lands on the sign-in page.
      if (goal.setup?.loginUrl) {
        await page.goto(new URL(goal.setup.loginUrl, url).href).catch((e: Error) => problems.push(`the sign-in link didn't load: ${e.message.split('\n')[0]}`));
        await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
      }
      const res = await page.goto(url).catch((e: Error) => { problems.push(`the start page didn't load: ${e.message.split('\n')[0]}`); return null; });
      if (res && !res.ok()) problems.push(`the start page answered ${res.status()}`);
      if (res) {
        await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
        await page.waitForTimeout(o.settleMs ?? 1500);
        const first = goal.keyElements?.[0];
        if (first && !await page.locator(first).count().catch(() => 0))
          problems.push(`the first key element, ${first}, isn't on the start page (the rest are the path after it, so they aren't checked here)`);
        const malformed = goal.success ? successProblem(goal.success) : undefined;
        if (malformed) problems.push(malformed);
        else if (goal.success && await checkSuccess(page, goal.success).catch(() => false)) problems.push('its success check already holds at the start');
        for (const c of goal.checkpoints ?? []) if (await checkSuccess(page, c.check).catch(() => false)) problems.push(`checkpoint "${c.label}" already holds at the start`);
        // A note, not a problem: it doesn't stop a batch.
        if (!first || !problems.some((p) => p.includes(first))) {
          const extract = await extractPage(page);
          const [key] = first ? await resolveSelectors(page, extract, [first]) : [];
          scent = scentLines(await scentLint(extract, new GoalScent(scentText(goal)), key));
        }
      }
    } finally { await context.close(); }
    rows.push({ goal: goal.id, ok: !problems.length, problems, ...(scent?.length ? { scent } : {}) });
  }
  return rows;
}
