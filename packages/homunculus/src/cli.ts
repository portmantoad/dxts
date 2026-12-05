import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { parse } from 'yaml';
import { loadAbility, REPO, RUNS } from '@dxts/core/personas.ts';
import type { Importance, Task } from '@dxts/core/types.ts';
import { BACKSTOP } from '@dxts/core/clock.ts';
import { readTriage } from '@dxts/core/triage.ts';
import { defaultComplete, envLocal, THINK_MODEL } from '@dxts/core/runners/choose.ts';
import { budgeted } from '@dxts/core/runners/budget.ts';
import { openRouterDecide } from '@dxts/core/runners/decision-api.ts';
import { FIXTURES_DIR } from '@dxts/core/fixtures.ts';
import { launchBrowser } from '@dxts/perceive/browser/session.ts';
import { serve } from '@dxts/perceive/browser/serve.ts';
import { ATTENTION } from '@dxts/perceive/attention/glance.ts';
import { MODELS, SCENT_MODEL } from '@dxts/perceive/scent/embed.ts';
import { EXPECT_MATCH } from '@dxts/perceive/perceive/perceive.ts';
import { init, LARKSPUR_EXCLUDE } from './init/init.ts';
import { writePlaytest } from './init/playtest.ts';
import { doneRuns, failedPairs, loadProjectGoals, loadResults, runGoals, runKey, smokeGoals, STOPPED_EXIT, stopsTheBatch, type GoalRow } from './goals-run.ts';
import { coverageMarkdown, emphasis, loadFeatures, walkFeature, type CoverageRow } from './coverage.ts';
import { RunStore, type PersonaRunRecord } from './runners/runs.ts';
import { buildFindings, reviewQueue, successFlags, type Finding } from './report/findings.ts';
import { buildBrief, readSource } from './report/brief.ts';
import { estimateBatch } from './report/estimate.ts';
import { exportHandoff } from './report/export.ts';
import { goalsMarkdown, listGoals } from './report/goals-list.ts';
import { listRuns, runsMarkdown } from './report/runs-list.ts';
import { recheck } from './report/recheck.ts';
import { forImprovement, improvementsMarkdown, suggestFor, type Suggestion } from './report/suggest.ts';
import { help } from './help.ts';
import { printPlainErrors } from '@dxts/core/plain-error.ts';

printPlainErrors();

function provenance(): Record<string, unknown> {
  const git = (args: string) => { try { return execSync(`git ${args}`, { cwd: REPO, encoding: 'utf8' }).trim(); } catch { return ''; } };
  return { commit: git('rev-parse --short HEAD'), srcChanged: git('status --porcelain') !== '', model: (process.env.DXTS_MODEL ?? process.env.HOMUNCULUS_MODEL) ?? 'claude-opus-5-5',
    effort: (process.env.DXTS_EFFORT ?? process.env.HOMUNCULUS_EFFORT) ?? 'medium', attention: createHash('sha256').update(JSON.stringify({ ...ATTENTION, scentModel: MODELS[SCENT_MODEL]!.revision, ...(EXPECT_MATCH !== 'words' ? { expectMatch: EXPECT_MATCH } : {}) })).digest('hex').slice(0, 12),
    ...((process.env.DXTS_BATCH ?? process.env.HOMUNCULUS_BATCH) ? { batch: (process.env.DXTS_BATCH ?? process.env.HOMUNCULUS_BATCH) } : {}),
    browser: (process.env.DXTS_BROWSER_CHANNEL ?? process.env.HOMUNCULUS_BROWSER_CHANNEL) ?? 'chromium',
    ...((process.env.DXTS_RUNNER ?? process.env.HOMUNCULUS_RUNNER) === 'decision' ? { runner: 'decision', model: process.env.HOMUNCULUS_DECISION_MODEL ?? 'microsoft/microsoft-decision-1' } : {}),
    ...((process.env.DXTS_RUNNER ?? process.env.HOMUNCULUS_RUNNER) === 'hybrid' ? { runner: 'hybrid', model: process.env.HOMUNCULUS_THINK_MODEL ?? THINK_MODEL, decisionModel: process.env.HOMUNCULUS_DECISION_MODEL ?? 'microsoft/microsoft-decision-1' } : {}) };
}

async function initCommand(target: string, opts: { baseUrl?: string; landing?: string; out?: string; again: boolean; only?: string; budget?: string; notes?: string; setup?: string }): Promise<void> {
  const larkspur = target === 'fixtures';
  const server = larkspur ? await serve(REPO) : null;
  const baseUrl = server?.url ?? opts.baseUrl;
  if (!baseUrl) throw new Error('init needs the running app: --base-url http://localhost:...');
  const browser = await launchBrowser({ url: baseUrl });
  const defaultOut = existsSync(join(target, 'homunculus')) && !existsSync(join(target, 'dxts')) ? join(target, 'homunculus') : join(target, 'dxts');
  const out = opts.out ?? (larkspur ? join(RUNS, 'init-larkspur') : defaultOut);
  try {
    const d = await init({ dir: larkspur ? FIXTURES_DIR : target, out, landingUrl: opts.landing ?? (larkspur ? '/fixtures/shared/home.html' : '/'), baseUrl, browser,
      complete: defaultComplete(),
      ...(larkspur ? { exclude: LARKSPUR_EXCLUDE, urlPrefix: '/fixtures/' } : {}), again: opts.again,
      ...(opts.only ? { only: opts.only.split(',') } : {}), ...(opts.budget ? { budget: Number(opts.budget) } : {}),
      ...(opts.notes ? { notes: await readFile(opts.notes, 'utf8') } : {}), ...(opts.setup ? { setup: parse(await readFile(opts.setup, 'utf8')) } : {}) });
    console.log(`Drafted from the code (${d.models[0]}):`);
    for (const a of d.archetypes) {
      console.log(`  ${a.id}: ${a.context}`);
      for (const g of d.goals.filter((x) => x.archetype === a.id)) console.log(`    ${g.id}: "${g.prompt}"${g.unsupported ? '  [no check]' : ''}`);
    }
    console.log(`Wrote ${out}. Everything is unconfirmed: prune, edit, and remove the flag from what you keep.`);
    if (!larkspur) {
      const pt = await writePlaytest({ out, projectDir: target, baseUrl });
      console.log(`The playtest folder: ${pt.written.join(', ') || 'nothing new'}. Fill in reset.sh; then ./serve.sh and ./smoke.sh.`);
    }
  } finally { await browser.close(); await server?.close(); }
}

async function smokeCommand(dir: string, opts: { baseUrl?: string; beforeEach?: string; only?: string }): Promise<void> {
  if (!opts.baseUrl) throw new Error('smoke needs the running app: --base-url http://localhost:...');
  const browser = await launchBrowser();
  try {
    const rows = await smokeGoals({ dir, baseUrl: opts.baseUrl, browser, ...(opts.beforeEach ? { beforeEach: opts.beforeEach } : {}), ...(opts.only ? { only: opts.only } : {}) });
    for (const r of rows) {
      console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.goal}${r.problems.length ? `: ${r.problems.join('; ')}` : ''}`);
      for (const s of r.scent ?? []) console.log(`       ${s}`);
    }
    console.log(`${rows.filter((r) => r.ok).length} of ${rows.length} goals ready.`);
    if (rows.some((r) => !r.ok)) process.exitCode = 1;
  } finally { await browser.close(); }
}

async function loadRuns(summary: string | undefined): Promise<PersonaRunRecord[]> {
  const ids = summary ? (JSON.parse(await readFile(summary, 'utf8')) as { rows: { run: string }[] }).rows.map((r) => r.run)
    : (await readdir(RUNS)).filter((f) => /^persona-.*\.json$/.test(f)).map((f) => f.replace(/\.json$/, ''));
  const runs: PersonaRunRecord[] = [];
  for (const id of ids) {
    const r = JSON.parse(await readFile(join(RUNS, `${id}.json`), 'utf8').catch(() => 'null')) as PersonaRunRecord | null;
    if (r?.kind === 'persona' && r.summary) runs.push({ ...r, dir: r.dir.startsWith(RUNS) ? r.dir : join(RUNS, basename(r.dir)) });
  }
  return runs;
}

async function auditFindings(findings: Finding[]): Promise<void> {
  const store = new RunStore(REPO);
  const local = (u: string) => { try { const x = new URL(u); return /^(127\.0\.0\.1|localhost)$/.test(x.hostname) && x.pathname.startsWith('/fixtures/') ? x.pathname + x.search : u; } catch { return u; } };
  try {
    for (const f of findings) {
      if (!f.measured || f.selector.startsWith('page ')) continue;
      if ((await loadAbility(f.ability)).senses.vision === 'screenReader') continue;
      const r = await store.auditUrl(local(f.url), f.ability, [f.selector], f.rerun.archetype.endsWith('.yaml') ? f.rerun.archetype : undefined).catch(() => null);
      const k = r?.keys[0];
      if (k?.found) f.measured.audit = { noticedFirstGlance: k.noticedFirstGlance, noticedWithin3s: k.noticedWithin3s, readWithin3s: k.readWithin3s, draws: k.draws, on: `a fresh load of ${local(f.url)}` };
    }
  } finally { await store.close(); }
}

async function findingsCommand(summary: string | undefined, doAudit: boolean): Promise<void> {
  const runs = await loadRuns(summary);
  const findings = buildFindings(runs);
  if (doAudit) await auditFindings(findings);
  console.log('Synthetic browser findings under stated limits; not user statements or population estimates.\n');
  for (const f of findings) {
    console.log(`${f.id}  ${f.severity.toUpperCase()}  ${f.tag}  ${f.frequency.affected} of ${f.frequency.of}  ${f.goal.id} · ${f.ability} · ${f.selector}`);
    for (const e of f.evidence) console.log(`    ${e.why} (${e.replay})`);
    console.log(`    direction: ${f.direction}`);
  }
  const out = join(RUNS, 'findings.json');
  await writeFile(out, JSON.stringify(findings, null, 2));
  const flags = successFlags(runs);
  await writeFile(join(RUNS, 'success-flags.json'), JSON.stringify(flags, null, 2));
  const triaged = new Set((await readTriage(join(RUNS, 'triage.jsonl'))).keys());
  const queue = reviewQueue(flags, triaged);
  console.log(`\n${findings.length} findings from ${runs.length} runs. Wrote ${out}`);
  if (queue.length) for (const q of queue) console.log(`  review: ${q.run}  ${q.goal} · ${q.ability}: ${q.why}`);
}

async function briefCommand(summary: string | undefined, opts: { code?: string; goals?: string; project?: string; rerun?: string; out?: string }): Promise<void> {
  const runs = await loadRuns(summary);
  const current = opts.goals ? await readdir(join(opts.goals, 'goals')).then((fs) => Promise.all(fs.filter((f) => f.endsWith('.yaml'))
    .map(async (f) => parse(await readFile(join(opts.goals!, 'goals', f), 'utf8')) as Task))).catch(() => [] as Task[]) : [];
  const unsupported = current.filter((g) => g.unsupported).map((g) => ({ id: g.id, prompt: g.prompt }));
  const open = new Set(current.filter((g) => g.openEnded).map((g) => g.id));
  if (open.size) for (const r of runs) if (open.has(r.task.id)) r.task = { ...r.task, openEnded: true };
  const findings = buildFindings(runs);
  const saved = JSON.parse(await readFile(join(RUNS, 'findings.json'), 'utf8').catch(() => '[]')) as Finding[];
  const extra = new Map(saved.map((f) => [f.id, f]));
  const merged = findings.map((f) => { const x = extra.get(f.id); return x ? { ...f, ...(x.measured ? { measured: x.measured } : {}), ...((x as { suggestions?: unknown }).suggestions ? { suggestions: (x as { suggestions?: unknown }).suggestions } : {}) } : f; });
  const text = buildBrief({ project: opts.project ?? (opts.code ? basename(opts.code.replace(/\/(app\/)?src\/?$/, '')) : 'the app'), runs, findings: merged, flags: successFlags(runs),
    ...(unsupported.length ? { unsupported } : {}), ...(opts.code ? { code: { dir: opts.code, files: await readSource(opts.code) } } : {}), ...(opts.rerun ? { rerun: opts.rerun } : {}) });
  const out = opts.out ?? join(RUNS, `handoff-${summary ? basename(summary).replace(/\.json$/, '') : new Date().toISOString().replace(/[:.]/g, '-')}.md`);
  await writeFile(out, text);
  console.log(`\nWrote the handoff: ${out}${opts.code ? '' : ' (no --code: it says nothing about where things are in the source)'}`);
}

async function goalsCommand(dir: string, opts: { baseUrl?: string; abilities?: string; seeds?: number; firstSeed: number; only?: string; failedFrom?: string; resume?: string; beforeEach?: string; maxCalls?: number; code?: string; project?: string }): Promise<void> {
  const nativeOnly = (await loadProjectGoals(dir)).flatMap((a) => a.goals).every((g) => /^(ios|android)-app:/.test(g.startUrl));
  if (!opts.baseUrl && !nativeOnly) throw new Error('goals needs the running app: --base-url http://localhost:...');
  const earlier = opts.failedFrom ? (JSON.parse(await readFile(opts.failedFrom, 'utf8')) as { rows: GoalRow[] }).rows : undefined;
  const abilities = (opts.abilities ?? (earlier?.length ? [...new Set(earlier.map((r) => r.ability))].join(',') : 'typical')).split(',');
  const seeds = opts.seeds ?? (earlier?.length ? new Set(earlier.map((r) => r.seed)).size : 2);
  const planned = (await loadProjectGoals(dir)).flatMap((a) => a.goals).filter((g) => !opts.only || opts.only.split(',').includes(g.id));
  const maxCalls = opts.maxCalls ?? Math.max(120, planned.reduce((n, g) => n + g.maxActions * BACKSTOP, 0) * abilities.length * seeds);
  const store = new RunStore(REPO);
  const complete = budgeted(defaultComplete(), maxCalls);
  console.log(`Profiles ${abilities.join(', ')}, ${seeds} seed${seeds === 1 ? '' : 's'}; at most ${maxCalls} model calls.`);
  const out = join(RUNS, `goals-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  let result: Awaited<ReturnType<typeof runGoals>> = { rows: [] };
  const done: GoalRow[] = [];
  const made = provenance();
  const pairs = earlier ? failedPairs(earlier) : undefined;
  let skip: Set<string> | undefined;
  if (opts.resume) {
    const before = await loadResults(opts.resume, (process.env.DXTS_BATCH ?? process.env.HOMUNCULUS_BATCH));
    skip = doneRuns(before.rows);
  }
  try {
    result = await runGoals({ store, complete, dir, baseUrl: opts.baseUrl ?? '', abilities, seeds, firstSeed: opts.firstSeed,
      ...(opts.only ? { only: opts.only } : {}), ...(pairs ? { pairs } : {}), ...(skip ? { skip } : {}), ...(opts.beforeEach ? { beforeEach: opts.beforeEach } : {}),
      onRow: (r) => {
        console.log(`${r.goal} ${r.ability} seed ${r.seed}: ${r.outcome}, ${r.actions} actions (${r.overTarget}× target ${r.target}), ${r.seconds} s  [${r.run}; ${complete.used()} calls]`);
        done.push(r);
        void writeFile(out, JSON.stringify({ made, rows: done, calls: complete.used() }, null, 2));
      } });
  } finally { await store.close(); }
  await writeFile(out, JSON.stringify({ made, ...result, calls: complete.used() }, null, 2));
  console.log(`Model calls: ${complete.used()}\nWrote ${out}`);
  if (result.stopped && stopsTheBatch(result.stopped)) process.exitCode = STOPPED_EXIT;
  if (!result.rows.some((r) => r.outcome !== 'error')) return;
  await findingsCommand(out, true);
  const again = ['homunc goals', dir, ...(opts.baseUrl ? ['--base-url', opts.baseUrl] : []), '--goal {goal}', '--abilities', abilities.join(','), '--seeds', String(seeds),
    ...(opts.beforeEach ? ['--before-each', JSON.stringify(opts.beforeEach)] : [])].join(' ');
  await briefCommand(out, { goals: dir, rerun: again, ...(opts.code ? { code: opts.code } : {}), ...(opts.project ? { project: opts.project } : {}) });
}

type GoalsOpts = Parameters<typeof goalsCommand>[1];
const estimateFor = (dir: string, opts: GoalsOpts) => estimateBatch(dir, { ...(opts.only ? { only: opts.only.split(',') } : {}), ...(opts.abilities ? { abilities: opts.abilities.split(',') } : {}),
  ...(opts.seeds ? { seeds: opts.seeds } : {}), runs: RUNS });

async function playtestCommand(dir: string, opts: GoalsOpts): Promise<void> {
  const list = await listGoals(dir);
  const ready = list.goals.filter((g) => g.ready && (!opts.only || opts.only.split(',').includes(g.id)));
  if (!ready.length) { console.log(goalsMarkdown(list, dir)); process.exitCode = 1; return; }
  console.log(`${ready.length} goal${ready.length === 1 ? '' : 's'} ready: ${ready.map((g) => g.id).join(', ')}.`);
  console.log(`${await estimateFor(dir, opts)}\n`);
  await smokeCommand(dir, { ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}), ...(opts.beforeEach ? { beforeEach: opts.beforeEach } : {}), ...(opts.only ? { only: opts.only } : {}) });
  if (process.exitCode) { console.log('\nStopped before the runs: fix what the smoke test found.'); return; }
  console.log('');
  await goalsCommand(dir, opts);
}

async function coverageCommand(file: string, opts: { baseUrl?: string; archetype?: string; abilities?: string; needs?: string; seeds: number; runner?: string; importance?: string; only?: string; maxCalls: number; tries?: number; lookBudget?: number }): Promise<void> {
  if (!opts.baseUrl) throw new Error('coverage needs --base-url http://localhost:...');
  if (!opts.archetype) throw new Error('coverage needs --archetype <file>');
  const f = await loadFeatures(file);
  const needs = (opts.needs ?? 'here').split(','), abilities = (opts.abilities ?? 'typical').split(',');
  const features = f.features.filter((x) => needs.includes(x.needs) && (!opts.only || opts.only.split(',').includes(x.id)));
  const apiKey = opts.runner === 'decision' ? (envLocal().DXTS_OPENROUTER_API_KEY ?? envLocal().HOMUNCULUS_OPENROUTER_API_KEY) : undefined;
  if (opts.runner === 'decision' && !apiKey) throw new Error('--runner decision needs HOMUNCULUS_OPENROUTER_API_KEY in .env.local');
  const decide = apiKey ? openRouterDecide({ apiKey }) : undefined;
  const complete = budgeted(defaultComplete(), opts.maxCalls);
  const store = new RunStore(REPO), browser = await launchBrowser({ url: opts.baseUrl });
  const rows: CoverageRow[] = [];
  const out = join(RUNS, `coverage-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  try {
    for (const feature of features) for (const ability of abilities) {
      const row = await walkFeature({ browser, store, baseUrl: opts.baseUrl, file: f, feature, ability, archetype: opts.archetype, seeds: opts.seeds,
        ...(opts.tries ? { tries: opts.tries } : {}), ...(opts.lookBudget ? { lookBudgetSec: opts.lookBudget } : {}),
        ...(decide ? { decide } : { complete }), log: (x) => console.log(x) });
      rows.push(row);
      await writeFile(`${out}.json`, JSON.stringify({ file, rows }, null, 2));
    }
  } finally { await browser.close(); await store.close(); }
  const L = [`# Coverage: ${f.app}`, '', coverageMarkdown(rows, abilities)];
  if (opts.importance) {
    const imp = JSON.parse(await readFile(opts.importance, 'utf8')) as { rows: Importance[] };
    const e = emphasis(rows, imp.rows);
    const line = (x: { feature: string; importance: number; use: number; found: number }) => `- ${x.feature}: matters ${(x.importance * 100).toFixed(0)} %, used ${(x.use * 100).toFixed(0)} %, found ${(x.found * 100).toFixed(0)} %`;
    L.push('', '## Underemphasised', '', ...(e.under.length ? e.under.map(line) : ['None.']), '', '## Overemphasised', '', ...(e.over.length ? e.over.map(line) : ['None.']));
  }
  await writeFile(`${out}.md`, L.join('\n') + '\n');
  console.log(`Wrote ${out}.json and ${out}.md`);
}

async function improvementsCommand(wordingCalls: boolean, maxCalls: number): Promise<void> {
  const findings = JSON.parse(await readFile(join(RUNS, 'findings.json'), 'utf8')) as (Finding & { suggestions?: Suggestion[] })[];
  const store = new RunStore(REPO);
  const complete = wordingCalls ? budgeted(defaultComplete(), maxCalls) : undefined;
  const local = (u: string) => { try { const x = new URL(u); return /^(127\.0\.0\.1|localhost)$/.test(x.hostname) && x.pathname.startsWith('/fixtures/') ? x.pathname + x.search : u; } catch { return u; } };
  const loadRun = async (id: string) => JSON.parse(await readFile(join(RUNS, `${id}.json`), 'utf8').catch(() => 'null')) as PersonaRunRecord | null;
  try {
    for (const f of findings.filter(forImprovement)) f.suggestions = await suggestFor(f, store, { ...(complete ? { complete } : {}), localUrl: local, loadRun });
  } finally { await store.close(); }
  await writeFile(join(RUNS, 'findings.json'), JSON.stringify(findings, null, 2));
  await writeFile(join(RUNS, 'improvements.md'), improvementsMarkdown(findings));
  console.log(`Wrote ${join(RUNS, 'improvements.md')}`);
}

async function recheckCommand(id: string, opts: { findings?: string; url?: string; maxCalls: number }): Promise<void> {
  const findings = JSON.parse(await readFile(opts.findings ?? join(RUNS, 'findings.json'), 'utf8')) as Finding[];
  const finding = findings.find((f) => f.id === id);
  if (!finding) throw new Error(`no finding ${id}`);
  const store = new RunStore(REPO);
  const complete = budgeted(defaultComplete(), opts.maxCalls);
  try {
    const r = await recheck({ finding, store, complete, ...(opts.url ? { startUrl: opts.url } : {}) });
    console.log(`${id} (${finding.tag}, ${finding.selector}): ${r.verdict.toUpperCase()}, ${r.line}`);
    for (const x of r.runs) console.log(`  ${x.seed}: ${x.outcome} [${x.run}]`);
  } finally { await store.close(); }
}

async function changesCommand(file: string, opts: { out?: string; shots?: boolean; only?: string; branch?: string }): Promise<void> {
  const { loadChanges } = await import('./changes/spec.ts');
  const { captureShots } = await import('./changes/shots.ts');
  const { changesPage } = await import('./changes/page.ts');
  const { buildBranch, prBody } = await import('./changes/pr.ts');
  const spec = loadChanges(file);
  const out = opts.out ?? join(spec.dir, 'changes');
  mkdirSync(out, { recursive: true });
  const only = opts.only?.split(',');
  const missing = (spec.shots ?? []).filter((s) => !existsSync(join(out, 'img', `${s.id}.png`))).map((s) => s.id);
  const take = opts.shots ? only ?? (spec.shots ?? []).map((s) => s.id) : missing;
  if (take.length) {
    const taken = await captureShots(spec, out, take);
    if (taken.some((r) => !r.ok)) process.exitCode = 1;
  }
  const shotsFile = join(out, 'shots.json');
  const shots = existsSync(shotsFile) ? JSON.parse(readFileSync(shotsFile, 'utf8')) : {};
  writeFileSync(join(out, 'index.html'), changesPage(spec, shots));
  let checks;
  if (opts.branch) {
    const b = buildBranch(spec, opts.branch);
    if (b.failed.length || b.checks.some((c) => !c.ok)) process.exitCode = 1;
    checks = b.checks;
  }
  writeFileSync(join(out, 'pr.md'), prBody(spec, { ...(checks ? { checks } : {}) }));
  console.log(`Wrote ${join(out, 'index.html')} and ${join(out, 'pr.md')}.`);
}

const parsed = (() => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' },
        seeds: { type: 'string' },
        'first-seed': { type: 'string', default: '0' },
        abilities: { type: 'string' },
        'max-calls': { type: 'string' },
        resume: { type: 'string' },
        archetype: { type: 'string' },
        runner: { type: 'string' },
        'look-budget': { type: 'string' },
        tries: { type: 'string' },
        importance: { type: 'string' },
        needs: { type: 'string' },
        findings: { type: 'string' },
        url: { type: 'string' },
        'base-url': { type: 'string' },
        landing: { type: 'string' },
        out: { type: 'string' },
        again: { type: 'boolean', default: false },
        only: { type: 'string' },
        budget: { type: 'string' },
        notes: { type: 'string' },
        setup: { type: 'string' },
        'before-each': { type: 'string' },
        'failed-from': { type: 'string' },
        list: { type: 'boolean', default: false },
        estimate: { type: 'boolean', default: false },
        all: { type: 'boolean', default: false },
        code: { type: 'string' },
        project: { type: 'string' },
        goals: { type: 'string' },
        'no-audit': { type: 'boolean', default: false },
        goal: { type: 'string' },
        wording: { type: 'boolean', default: false },
        shots: { type: 'boolean', default: false },
        branch: { type: 'string' },
        provider: { type: 'string' },
        model: { type: 'string' },
        effort: { type: 'string' },
      },
    });
  } catch (e) {
    const cmd = process.argv[2] && !process.argv[2].startsWith('-') ? `homunc help ${process.argv[2]}` : 'homunc help';
    console.error(`homunc: ${(e as Error).message.split('\n')[0]}. ${cmd} lists the options.`);
    process.exit(2);
  }
})();

const { positionals, values } = parsed;
const [command, target] = positionals;
if (values.runner) { process.env.DXTS_RUNNER = values.runner; process.env.HOMUNCULUS_RUNNER = values.runner; }
if (values.provider) { process.env.DXTS_PROVIDER = values.provider; }
if (values.model) { process.env.DXTS_MODEL = values.model; process.env.HOMUNCULUS_MODEL = values.model; }
if (values.effort) { process.env.DXTS_EFFORT = values.effort; process.env.HOMUNCULUS_EFFORT = values.effort; }
if (command && !['help', 'mcp'].includes(command) && !values.help) await mkdir(RUNS, { recursive: true });

if (!command || command === 'help' || values.help) console.log(help(command === 'help' ? target : command));
else if (command === 'mcp') await import('./mcp/main.ts');
else if (command === 'init' && target) await initCommand(target, { ...(values['base-url'] ? { baseUrl: values['base-url'] } : {}), ...(values.landing ? { landing: values.landing } : {}), ...(values.out ? { out: values.out } : {}), again: values.again!, ...(values.only ? { only: values.only } : {}), ...(values.budget ? { budget: values.budget } : {}), ...(values.notes ? { notes: values.notes } : {}), ...(values.setup ? { setup: values.setup } : {}) });
else if (command === 'smoke' && target) await smokeCommand(target, { ...(values['base-url'] ? { baseUrl: values['base-url'] } : {}), ...(values['before-each'] ? { beforeEach: values['before-each'] } : {}), ...(values.goal ? { only: values.goal } : {}) });
else if ((command === 'goals' || command === 'playtest') && target) {
  const opts = { ...(values['base-url'] ? { baseUrl: values['base-url'] } : {}), ...(values.abilities ? { abilities: values.abilities } : {}),
    ...(values.seeds ? { seeds: Number(values.seeds) } : {}), firstSeed: Number(values['first-seed']), ...(values.goal ? { only: values.goal } : {}), ...(values['failed-from'] ? { failedFrom: values['failed-from'] } : {}),
    ...(values.resume ? { resume: values.resume } : {}), ...(values['before-each'] ? { beforeEach: values['before-each'] } : {}), ...(values['max-calls'] ? { maxCalls: Number(values['max-calls']) } : {}),
    ...(values.code ? { code: values.code } : {}), ...(values.project ? { project: values.project } : {}) };
  if (values.list) console.log(goalsMarkdown(await listGoals(target), target));
  else if (values.estimate) console.log(await estimateFor(target, opts));
  else if (command === 'playtest') await playtestCommand(target, opts);
  else await goalsCommand(target, opts);
}
else if (command === 'coverage' && target) await coverageCommand(target, { ...(values['base-url'] ? { baseUrl: values['base-url'] } : {}), ...(values.archetype ? { archetype: values.archetype } : {}), ...(values.abilities ? { abilities: values.abilities } : {}), ...(values.needs ? { needs: values.needs } : {}), seeds: Number(values.seeds ?? 3), ...(values.runner ? { runner: values.runner } : {}), ...(values.importance ? { importance: values.importance } : {}), ...(values.only ? { only: values.only } : {}), maxCalls: Number(values['max-calls'] ?? 400), ...(values.tries ? { tries: Number(values.tries) } : {}), ...(values['look-budget'] ? { lookBudget: Number(values['look-budget']) } : {}) });
else if (command === 'runs') { const all = await listRuns(RUNS); console.log(runsMarkdown(values.all ? all : all.slice(0, 20), RUNS, all.length)); }
else if (command === 'findings') await findingsCommand(target, !values['no-audit']);
else if (command === 'handoff') await briefCommand(target, { ...(values.code ? { code: values.code } : {}), ...(values.goals ? { goals: values.goals } : {}), ...(values.project ? { project: values.project } : {}), ...(values.out ? { out: values.out } : {}) });
else if (command === 'export') console.log(`Wrote ${await exportHandoff(RUNS, target, values.out)}`);
else if (command === 'improvements') await improvementsCommand(!!values.wording, Number(values['max-calls'] ?? 120));
else if (command === 'recheck' && target) await recheckCommand(target, { ...(values.findings ? { findings: values.findings } : {}), ...(values.url ? { url: values.url } : {}), maxCalls: Number(values['max-calls'] ?? 120) });
else if (command === 'changes' && target) await changesCommand(target, { shots: !!values.shots, ...(values.out ? { out: values.out } : {}), ...(values.only ? { only: values.only } : {}), ...(values.branch ? { branch: values.branch } : {}) });
else {
  console.error(help(command));
  process.exitCode = 2;
}

if (command !== 'mcp') {
  setTimeout(() => { process.exit(process.exitCode ?? 0); }, 10_000).unref();
}
