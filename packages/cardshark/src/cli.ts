import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { execSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { parse } from 'yaml';
import { checkArchetype, loadAbility, loadArchetypes, REPO, RUNS } from '@dxts/core/personas.ts';
import type { Archetype, Task } from '@dxts/core/types.ts';
import { defaultComplete, envLocal } from '@dxts/core/runners/choose.ts';
import { budgeted } from '@dxts/core/runners/budget.ts';
import { openRouterRate } from '@dxts/core/runners/decision-api.ts';
import { parseFailOn, shouldFail } from '@dxts/core/ci.ts';
import { acrossSets, capsFor, cardsMarkdown, lintTemplate, loadCards, readSet, sectionsOf, sortCards, sortKey, type CardSet, type CardTemplate, type Sort } from './cardsort.ts';
import { lintIa, loadIa, treeTest, type TreeTestRun } from './ia.ts';
import { lintFlows, loadFlows, mapFor, shortest, walkthrough, type WalkRun } from './flows.ts';
import { loadPaperTasks, paperMarkdown, paperRun, type PaperFile, type PaperRun } from './paper.ts';
import { decisionsMarkdown, loadCache, loadDecisions, runDecision, saveCache, type DecisionResult } from './decide.ts';
import { initFromPitch } from './pitch.ts';
import { loadFeatureList, MATTERS_LEVELS, rateImportance, USE_LEVELS } from './importance.ts';
import { help } from './help.ts';

function defaultGoalsDir(): string {
  if (existsSync('dxts/archetypes')) return 'dxts';
  if (existsSync('homunculus/archetypes')) return 'homunculus';
  return 'dxts';
}

async function resolveArchetypes(goalsDir: string | undefined, inline?: Archetype[], optional = false): Promise<Archetype[]> {
  if (inline?.length) return inline.map((a, i) => checkArchetype(a, `inline archetype #${i + 1}`));
  const dir = join(goalsDir ?? defaultGoalsDir(), 'archetypes');
  if (optional && !existsSync(dir)) return [];
  return loadArchetypes(dir);
}

async function resolveGoals(goalsDir: string | undefined): Promise<Task[]> {
  const dir = goalsDir ?? defaultGoalsDir();
  const sub = join(dir, 'goals');
  if (!existsSync(sub)) return [];
  return Promise.all((await readdir(sub)).filter((f) => f.endsWith('.yaml')).map(async (f) => parse(await readFile(join(sub, f), 'utf8')) as Task));
}

function provenance() {
  const git = (args: string) => { try { return execSync(`git ${args}`, { cwd: REPO, encoding: 'utf8' }).trim(); } catch { return ''; } };
  return { commit: git('rev-parse --short HEAD'), srcChanged: git('status --porcelain') !== '',
    model: (process.env.DXTS_MODEL ?? process.env.HOMUNCULUS_MODEL) ?? 'claude-opus-5-5', effort: (process.env.DXTS_EFFORT ?? process.env.HOMUNCULUS_EFFORT) ?? 'medium' };
}

async function pitchCommand(file: string, out: string): Promise<void> {
  const d = await initFromPitch({ pitch: await readFile(file, 'utf8'), out, complete: defaultComplete() });
  console.log(`Drafted from the pitch (${d.models[0]}):`);
  for (const a of d.archetypes) {
    console.log(`  ${a.id}`);
    for (const g of d.goals.filter((x) => x.archetype === a.id)) console.log(`    ${g.id}: "${g.prompt}"`);
  }
  if (d.unserved.length) console.log(`What a newcomer might come for that no drafted goal serves:\n${d.unserved.map((u) => `  ${u.id} (${u.who}): "${u.prompt}"`).join('\n')}`);
  if (d.identity.length) console.log(`Identity lint: ${d.identity.join('; ')}`);
  console.log(`Wrote ${out}. Everything is unconfirmed: prune, edit, and remove the flag from what you keep.`);
}

async function importanceCommand(file: string, goalsDir: string | undefined, runner?: string): Promise<void> {
  const f = await loadFeatureList(file);
  const archetypes = (await resolveArchetypes(goalsDir)).map((a) => ({
    id: a.id, context: a.context, habits: a.knowledge.habits.map((h) => h.text), familiar: a.knowledge.familiar,
  }));
  const apiKey = runner === 'decision' ? (envLocal().DXTS_OPENROUTER_API_KEY ?? envLocal().HOMUNCULUS_OPENROUTER_API_KEY) : undefined;
  if (runner === 'decision' && !apiKey) throw new Error('--runner decision needs HOMUNCULUS_OPENROUTER_API_KEY in .env.local');
  const { rows, cost, calls } = await rateImportance({
    features: f.features, archetypes, app: f.app,
    ...(apiKey ? { rate: openRouterRate({ apiKey }) } : { complete: defaultComplete() }),
  });
  await mkdir(RUNS, { recursive: true });
  const out = join(RUNS, `importance-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  await writeFile(`${out}.json`, JSON.stringify({ file, archetypes: archetypes.map((a) => a.id), rows }, null, 2));
  const pc = (x: number) => `${(x * 100).toFixed(0)} %`;
  const L = [`# Importance: ${f.app}`, '', `Per archetype, two ratings: how much it matters (${MATTERS_LEVELS.join(' / ')}) and how often they'd use it (${USE_LEVELS.join(' / ')}), each as a share of the top level. Synthetic; the owner's ranking overrides it.`, '',
    `| Feature | Matters | Used | ${archetypes.map((a) => `${a.id} (matters, used)`).join(' | ')} |`, `|---|---|---|${archetypes.map(() => '---').join('|')}|`,
    ...[...rows].sort((a, b) => b.importance - a.importance).map((r) => `| ${r.feature} | ${pc(r.importance)} | ${pc(r.use)} | ${archetypes.map((a) => r.byArchetype[a.id] ? `${pc(r.byArchetype[a.id]!.matters)}, ${pc(r.byArchetype[a.id]!.use)}` : '').join(' | ')} |`)];
  await writeFile(`${out}.md`, L.join('\n') + '\n');
  console.log(`${rows.length} features × ${archetypes.length} archetypes (${calls} calls${cost ? `, $${cost.toFixed(5)}` : ''}).\nWrote ${out}.json and ${out}.md`);
}

async function cardsortCommand(file: string, goalsDir: string | undefined, opts: { seeds: number; maxCalls: number; kinds: ('open' | 'closed')[]; archetypes?: string; only?: string; caps: boolean }): Promise<void> {
  const cards = await loadCards(file);
  const archetypes = (await resolveArchetypes(goalsDir, cards.archetypes))
    .filter((a) => !opts.archetypes || opts.archetypes.split(',').includes(a.id));
  if (!archetypes.length) throw new Error(`no archetypes${opts.archetypes ? ` named ${opts.archetypes}` : ''}`);
  const sets = cards.sets.filter((s) => !opts.only || opts.only.split(',').includes(s.id));
  const sortsFile = file.replace(/\.ya?ml$/, '-sorts.json');
  const kept: Sort[] = JSON.parse(await readFile(sortsFile, 'utf8').catch(() => '[]'));
  const cache = new Map(kept.map((s) => [sortKey(s), s]));
  const complete = budgeted(defaultComplete(), opts.maxCalls);
  const sorts: Sort[] = [];
  let skipped = 0;
  const one = async (set: CardSet, a: Archetype, seed: number, kind: 'open' | 'closed', cap?: number) => {
    const before = complete.used();
    const s = await sortCards({ file: cards, set, archetype: a, seed, kind, complete, cache, model: (process.env.DXTS_MODEL ?? process.env.HOMUNCULUS_MODEL), sameCards: kind === 'open' && !cap, ...(cap ? { cap } : {}) }).catch((e: Error) => {
      if (/call budget/.test(e.message)) throw e;
      console.log(`${set.id} ${kind} (${a.id}) seed ${seed}: skipped, ${e.message.slice(0, 160)}  [${complete.used()} calls]`);
      skipped++;
      return undefined;
    });
    if (!s) return;
    sorts.push(s);
    cache.set(sortKey(s), s);
    await writeFile(sortsFile, JSON.stringify([...cache.values()], null, 2));
    console.log(`${set.id} ${kind} (${a.id}) seed ${seed}${cap ? `, at most ${cap}` : ''}: ${s.groups.length} groups${s.unplaced.length ? `, ${s.unplaced.length} unplaced` : ''}${complete.used() === before ? ' (kept)' : ''}  [${complete.used()} calls]`);
  };
  try {
    for (let seed = 0; seed < opts.seeds; seed++) for (const set of sets) for (const a of archetypes) for (const kind of opts.kinds) {
      if (kind === 'closed' && sectionsOf(cards, set).length < 2) continue;
      await one(set, a, seed, kind);
    }
    if (opts.caps && opts.kinds.includes('open')) for (const set of sets) {
      const p = sorts.filter((s) => s.set === set.id && s.kind === 'open' && !s.cap), cs = capsFor(p);
      console.log(`${set.id}: ${p.length} uncapped sorts, ${(p.reduce((n, s) => n + s.groups.length, 0) / Math.max(1, p.length)).toFixed(1)} groups each; caps ${cs.join(', ') || 'none'}`);
      if (cs.length) for (let seed = 0; seed < opts.seeds; seed++) for (const [ai, a] of archetypes.entries()) await one(set, a, seed, 'open', cs[(seed * archetypes.length + ai) % cs.length]);
    }
  } catch (e) { console.log(`Stopped: ${(e as Error).message}`); }
  const empty = sets.filter((s) => !sorts.some((x) => x.set === s.id));
  if (empty.length) throw new Error(`no sorts for ${empty.map((s) => s.id).join(', ')}${skipped ? `: ${skipped} skipped, see above` : ''}; no report written`);
  const readings = sets.map((s) => readSet(cards, s, sorts));
  for (const r of readings) console.log(`${r.set}: agreement ${Math.round(r.agreement.observed * 100)} % (chance ${Math.round(r.agreement.chance * 100)} %), ${r.groups.length} groups; buried ${r.cards.filter((c) => c.buried).length}, misgrouped ${r.cards.filter((c) => c.misgrouped).length}, ambiguous ${r.cards.filter((c) => c.ambiguous).length}`);
  const across = acrossSets({ ...cards, sets });
  const out = file.replace(/\.ya?ml$/, '-report.md');
  await writeFile(out, cardsMarkdown(cards, readings, across, sorts, `From \`${basename(file)}\`, ${new Date().toISOString().slice(0, 10)}, ${complete.used()} model calls${skipped ? `, ${skipped} sorts skipped` : ''}`));
  await writeFile(file.replace(/\.ya?ml$/, '-report.json'), JSON.stringify({ readings, across }, null, 2));
  console.log(`Wrote ${out}`);
}

async function cardlintCommand(files: string[], templateFile: string, ci: { json: boolean; failOn?: string }): Promise<void> {
  const level = parseFailOn(ci.failOn, 'firm');
  const sets = (await Promise.all(files.map((f) => loadCards(f)))).flatMap((c) => c.sets);
  const first = await loadCards(files[0]!);
  const t = parse(await readFile(templateFile, 'utf8')) as CardTemplate;
  const found = lintTemplate({ ...first, sets }, t);
  const fail = shouldFail({ firm: found.length }, level);
  if (fail) process.exitCode = 1;
  if (ci.json) {
    console.log(JSON.stringify({ ok: !fail, sets: sets.length, template: basename(templateFile), firm: found.length, findings: found }, null, 2));
    return;
  }
  const kinds = [...new Set(found.map((f) => f.kind))];
  console.log(`${sets.length} sets against ${basename(templateFile)}: ${found.length} findings${kinds.length ? ` (${kinds.map((k) => `${found.filter((f) => f.kind === k).length} ${k}`).join(', ')})` : ''}.`);
  for (const k of kinds) { console.log(`\n${k}:`); for (const f of found.filter((x) => x.kind === k)) console.log(`- ${f.detail}`); }
}

async function iaCommand(file: string, goalsDir: string | undefined, opts: { treeTest: boolean; seeds: number; maxCalls: number; only?: string; json: boolean; failOn?: string }): Promise<void> {
  const level = parseFailOn(opts.failOn, opts.failOn ? 'firm' : 'none');
  const log = (...a: unknown[]) => { if (!opts.json) console.log(...a); };
  const ia = await loadIa(file);
  const archetypes = await resolveArchetypes(goalsDir, undefined, !opts.treeTest);
  const goals = await resolveGoals(goalsDir);
  const lint = lintIa(ia, archetypes, goals);
  const L: string[] = [`# ${ia.app}: IA report`, '', `From \`${basename(file)}\`, ${new Date().toISOString().slice(0, 10)}. Synthetic findings under stated limits.`, '', '## Lint (no model)', ''];
  for (const kind of [...new Set(lint.map((f) => f.kind))]) {
    L.push(`**${kind}**`, '');
    for (const f of lint.filter((x) => x.kind === kind)) L.push(`- ${f.tree}: ${f.detail}${f.strength === 'soft' ? ' *(to judge)*' : ''}`);
    L.push('');
  }
  const firmCount = lint.filter((f) => f.strength === 'firm').length;
  const softCount = lint.length - firmCount;
  log(`Lint: ${lint.length} findings (${firmCount} firm).`);
  const runs: TreeTestRun[] = [];
  if (opts.treeTest) {
    const complete = budgeted(defaultComplete(), opts.maxCalls);
    try {
      for (let seed = 0; seed < opts.seeds; seed++) for (const a of archetypes) for (const gid of a.goals) {
        if (opts.only && !opts.only.split(',').includes(gid)) continue;
        const goal = goals.find((g) => g.id === gid);
        if (!goal || !ia.audiences[a.id]) continue;
        const r = await treeTest({ ia, archetype: a, goal, complete, seed });
        runs.push(r);
        log(`${gid} (${a.id}) seed ${seed}: ${r.found ? 'found' : r.gaveUp ? 'gave up' : 'missed'}${r.direct ? ', direct' : ''}, ended at ${r.endedAt ?? '—'}  [${complete.used()} calls]`);
      }
    } catch (e) { log(`Stopped: ${(e as Error).message}`); }
    L.push('## Tree test', '', 'Personas saw one level of labels at a time and chose where they would go for their goal.', '',
      '| Goal | Who | Found | Direct | First choice right | Where they ended |', '|---|---|---|---|---|---|');
    const byGoal = [...new Set(runs.map((r) => `${r.goal}|${r.archetype}`))];
    const rows = byGoal.map((k) => { const rs = runs.filter((r) => `${r.goal}|${r.archetype}` === k); return { k, rs, found: rs.filter((r) => r.found).length }; }).sort((a, b) => a.found / a.rs.length - b.found / b.rs.length);
    for (const { k, rs, found } of rows) {
      const [goal, who] = k.split('|');
      const ends = Object.entries(rs.reduce<Record<string, number>>((m, r) => ({ ...m, [r.gaveUp ? 'gave up' : r.endedAt ?? '—']: (m[r.gaveUp ? 'gave up' : r.endedAt ?? '—'] ?? 0) + 1 }), {})).map(([e, n]) => `${e}${n > 1 ? ` ×${n}` : ''}`).join('; ');
      L.push(`| ${goal} | ${who} | ${found}/${rs.length} | ${rs.filter((r) => r.direct).length}/${rs.length} | ${rs.filter((r) => r.firstRight).length}/${rs.length} | ${ends} |`);
    }
    const misses = runs.filter((r) => !r.found);
    if (misses.length) {
      L.push('', '## What they thought when they missed', '');
      for (const r of misses.slice(0, 20)) L.push(`- **${r.goal}** (${r.archetype}, seed ${r.seed}), ended at ${r.gaveUp ? 'giving up' : r.endedAt ?? '—'}: "${r.thoughts.at(-1)}"`);
    }
    L.push('', `${runs.length} tree tests, ${complete.used()} model calls.`);
  }
  const missedRuns = runs.filter((r) => !r.found).length;
  const fail = shouldFail({ firm: firmCount + missedRuns, soft: softCount }, level);
  if (fail) process.exitCode = 1;
  if (opts.json) {
    console.log(JSON.stringify({ ok: !fail, firm: firmCount, soft: softCount, missedRuns, lint, runs }, null, 2));
    return;
  }
  const out = file.replace(/\.ya?ml$/, '-report.md');
  await writeFile(out, L.join('\n'));
  await writeFile(file.replace(/\.ya?ml$/, '-report.json'), JSON.stringify({ lint, runs }, null, 2));
  console.log(`Wrote ${out}`);
}

async function flowsCommand(file: string, goalsDir: string | undefined, opts: { walk: boolean; seeds: number; maxCalls: number; only?: string; json: boolean; failOn?: string }): Promise<void> {
  const level = parseFailOn(opts.failOn, opts.failOn ? 'firm' : 'none');
  const log = (...a: unknown[]) => { if (!opts.json) console.log(...a); };
  const flows = await loadFlows(file);
  const archetypes = await resolveArchetypes(goalsDir, undefined, !opts.walk);
  const goals = await resolveGoals(goalsDir);
  const lint = lintFlows(flows, archetypes);
  const L: string[] = [`# ${flows.app}: flows report`, '', `From \`${basename(file)}\`, ${new Date().toISOString().slice(0, 10)}. Synthetic findings under stated limits.`, '', '## Lint (no model)', ''];
  for (const kind of [...new Set(lint.map((f) => f.kind))]) {
    L.push(`**${kind}**`, '');
    for (const f of lint.filter((x) => x.kind === kind)) L.push(`- ${f.map}: ${f.detail}${f.strength === 'soft' ? ' *(to judge)*' : ''}`);
    L.push('');
  }
  if (!lint.length) L.push('Nothing found.', '');
  L.push('**Steps at the least, per goal:** ' + Object.entries(flows.goals).map(([g, x]) => { const a = archetypes.find((y) => y.goals.includes(g)); const m = a && flows.maps[mapFor(flows, a.id, g)!]; return `${g} ${m ? shortest(m, x.start, x.ends) ?? '—' : '—'}`; }).join(', ') + '.', '');
  const firmCount = lint.filter((f) => f.strength === 'firm').length;
  const softCount = lint.length - firmCount;
  log(`Lint: ${lint.length} findings (${firmCount} firm).`);
  const runs: WalkRun[] = [];
  if (opts.walk) {
    const complete = budgeted(defaultComplete(), opts.maxCalls);
    try {
      for (let seed = 0; seed < opts.seeds; seed++) for (const a of archetypes) for (const gid of a.goals) {
        if (opts.only && !opts.only.split(',').includes(gid)) continue;
        const goal = goals.find((g) => g.id === gid);
        if (!goal || !flows.goals[gid] || !flows.audiences[a.id]) continue;
        const r = await walkthrough({ flows, archetype: a, goal, complete, seed });
        runs.push(r);
        log(`${gid} (${a.id}) seed ${seed}: ${r.found ? 'found' : r.gaveUp ? 'gave up' : r.saidDoneWrongly ? 'said done too soon' : 'ran out'}${r.reachedWithoutNoticing ? ', passed the end without noticing' : ''}, ${r.steps} steps (least ${r.leastSteps})  [${complete.used()} calls]`);
      }
    } catch (e) { log(`Stopped: ${(e as Error).message}`); }
    L.push('## Walkthrough', '', 'Personas saw each screen as words (title, copy, actions) and acted, one screen at a time. Seeds vary the order actions are listed in.', '',
      '| Goal | Who | Found | Passed the end without noticing | Said done too soon | Steps (least) |', '|---|---|---|---|---|---|');
    const keys = [...new Set(runs.map((r) => `${r.goal}|${r.archetype}`))];
    const rows = keys.map((k) => { const rs = runs.filter((r) => `${r.goal}|${r.archetype}` === k); return { k, rs, found: rs.filter((r) => r.found).length }; }).sort((a, b) => a.found / a.rs.length - b.found / b.rs.length);
    for (const { k, rs, found } of rows) {
      const [goal, who] = k.split('|');
      L.push(`| ${goal} | ${who} | ${found}/${rs.length} | ${rs.filter((r) => r.reachedWithoutNoticing && !r.found).length} | ${rs.filter((r) => r.saidDoneWrongly).length} | ${rs.map((r) => r.steps).join(', ')} (${rs[0]!.leastSteps ?? '—'}) |`);
    }
    const misses = runs.filter((r) => !r.found);
    if (misses.length) {
      L.push('', '## What they thought when they missed', '');
      for (const r of misses.slice(0, 24)) L.push(`- **${r.goal}** (${r.archetype}, seed ${r.seed}), ${r.gaveUp ? 'gave up' : r.saidDoneWrongly ? 'said done too soon' : 'ran out'} at ${r.path.at(-1)}: "${r.thoughts.at(-1)}"`);
    }
    L.push('', `${runs.length} walkthroughs, ${complete.used()} model calls.`);
  }
  const missedRuns = runs.filter((r) => !r.found).length;
  const fail = shouldFail({ firm: firmCount + missedRuns, soft: softCount }, level);
  if (fail) process.exitCode = 1;
  if (opts.json) {
    console.log(JSON.stringify({ ok: !fail, firm: firmCount, soft: softCount, missedRuns, lint, runs }, null, 2));
    return;
  }
  const out = file.replace(/\.ya?ml$/, '-report.md');
  await writeFile(out, L.join('\n'));
  await writeFile(file.replace(/\.ya?ml$/, '-report.json'), JSON.stringify({ lint, runs }, null, 2));
  console.log(`Wrote ${out}`);
}

async function paperCommand(files: string[], opts: { tasks: string; goalsDir?: string; ability: string; seeds: number; firstSeed: number; maxCalls: number; archetypes?: string; out?: string }): Promise<void> {
  const variations = await Promise.all(files.map(async (f) => ({ name: basename(f).replace(/\.ya?ml$/, ''), file: await loadCards(f) as unknown as PaperFile })));
  const { tasks } = await loadPaperTasks(opts.tasks);
  const ability = await loadAbility(opts.ability);
  const archetypes = (await resolveArchetypes(opts.goalsDir))
    .filter((a) => !opts.archetypes || opts.archetypes.split(',').includes(a.id));
  if (!archetypes.length) throw new Error(`no archetypes${opts.archetypes ? ` named ${opts.archetypes}` : ''}`);
  const complete = budgeted(defaultComplete(), opts.maxCalls);
  await mkdir(RUNS, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const out = opts.out ?? join(RUNS, `paper-${stamp}`);
  const made = provenance();
  const runs: PaperRun[] = [];
  try {
    for (let seed = opts.firstSeed; seed < opts.firstSeed + opts.seeds; seed++) for (const task of tasks) for (const a of archetypes) {
      if (task.archetypes && !task.archetypes.includes(a.id)) continue;
      for (const v of variations) {
        if (!v.file.sets.some((x) => x.id === task.set)) continue;
        const r = await paperRun({ variation: v.name, file: v.file, task, archetype: a, ability, seed, complete }).catch((e: Error) => {
          if (/call budget/.test(e.message)) throw e;
          console.log(`${v.name} ${task.id} (${a.id}) seed ${seed}: skipped, ${e.message.slice(0, 160)}`);
          return undefined;
        });
        if (!r) continue;
        runs.push(r);
        await writeFile(`${out}.json`, JSON.stringify({ made, ability: opts.ability, variations: variations.map((x) => x.name), runs }, null, 2));
        console.log(`${v.name} ${task.id} (${a.id}) seed ${seed}: ${r.found ? 'found' : r.gaveUp ? 'gave up' : r.ranOut ? 'ran out of Patience' : 'stopped'}, ${r.seconds.toFixed(1)} s, ${r.scrolls} scrolls, ${r.wrongOpens} wrong opens, ${r.wrongSets} wrong sets  [${complete.used()} calls]`);
      }
    }
  } catch (e) { console.log(`Stopped: ${(e as Error).message}`); }
  const names = variations.map((x) => x.name);
  await writeFile(`${out}.md`, paperMarkdown(files.map((f) => basename(f)).join(' against '), names, runs,
    `${new Date().toISOString().slice(0, 10)}; ${opts.ability}; ${archetypes.map((a) => a.id).join(', ')}; seeds ${opts.firstSeed} to ${opts.firstSeed + opts.seeds - 1}; ${complete.used()} model calls; commit ${made.commit}${made.srcChanged ? ' (src changed)' : ''}, ${made.model} at ${made.effort} effort.`));
  console.log(`Wrote ${out}.md and .json`);
}

async function decideCommand(file: string, opts: { run: boolean; seeds: number; maxCalls: number; only?: string; out?: string }): Promise<void> {
  const { file: f, base, archetypes, goals } = await loadDecisions(file);
  await mkdir(RUNS, { recursive: true });
  const cacheFile = join(RUNS, 'decide-cache.json');
  const cache = await loadCache(cacheFile);
  const complete = opts.run ? budgeted(defaultComplete(), opts.maxCalls) : undefined;
  const results: DecisionResult[] = [];
  const only = opts.only?.split(',');
  for (const [n, d] of f.decisions.entries()) {
    const chosen = !only || only.includes(d.id) || only.includes(String(n + 1));
    const r = await runDecision({ d, base, archetypes, goals, seeds: opts.seeds, cache, ...(complete && chosen ? { complete } : {}), log: (s) => console.log(`${s}  [${complete?.used() ?? 0} calls]`) });
    results.push(r);
    await saveCache(cacheFile, cache);
    console.log(`${n + 1}. ${d.id}: ${r.goals.length} goals${r.stopped ? `; stopped: ${r.stopped}` : ''}`);
    if (r.stopped) break;
  }
  const out = opts.out ?? file.replace(/\.ya?ml$/, '-report.md');
  await writeFile(out, decisionsMarkdown(f, results, new Date().toISOString().slice(0, 10)));
  console.log(`Wrote ${out}${complete ? ` (${complete.used()} model calls)` : ''}.`);
}

const parsed = (() => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' },
        goals: { type: 'string' },
        seeds: { type: 'string' },
        'first-seed': { type: 'string', default: '0' },
        'max-calls': { type: 'string' },
        sorts: { type: 'string' },
        sets: { type: 'string' },
        caps: { type: 'string' },
        archetypes: { type: 'string' },
        template: { type: 'string' },
        'tree-test': { type: 'boolean', default: false },
        walk: { type: 'boolean', default: false },
        run: { type: 'boolean', default: false },
        goal: { type: 'string' },
        tasks: { type: 'string' },
        ability: { type: 'string', default: 'typical' },
        runner: { type: 'string' },
        provider: { type: 'string' },
        model: { type: 'string' },
        effort: { type: 'string' },
        json: { type: 'boolean', default: false },
        'fail-on': { type: 'string' },
        out: { type: 'string' },
      },
    });
  } catch (e) {
    const cmd = process.argv[2] && !process.argv[2].startsWith('-') ? `cardshark help ${process.argv[2]}` : 'cardshark help';
    console.error(`cardshark: ${(e as Error).message.split('\n')[0]}. ${cmd} lists the options.`);
    process.exit(2);
  }
})();

const { positionals, values } = parsed;
if (values.runner && values.runner !== 'decision') { process.env.DXTS_RUNNER = values.runner; process.env.HOMUNCULUS_RUNNER = values.runner; }
if (values.provider) process.env.DXTS_PROVIDER = values.provider;
if (values.model) { process.env.DXTS_MODEL = values.model; process.env.HOMUNCULUS_MODEL = values.model; }
if (values.effort) { process.env.DXTS_EFFORT = values.effort; process.env.HOMUNCULUS_EFFORT = values.effort; }

const [rawCommand, target] = positionals;
const aliases: Record<string, string> = { cardsort: 'sort', cardlint: 'lint' };
const command = rawCommand ? (aliases[rawCommand] ?? rawCommand) : undefined;

if (!command || command === 'help' || values.help) console.log(help(command === 'help' ? target : command));
else if (command === 'pitch' && target) await pitchCommand(target, values.out ?? join(dirname(target), 'dxts'));
else if (command === 'importance' && target) await importanceCommand(target, values.goals, values.runner);
else if (command === 'sort' && target) await cardsortCommand(target, values.goals, {
  seeds: Number(values.seeds ?? 3), maxCalls: Number(values['max-calls'] ?? 120),
  kinds: (values.sorts ?? 'open,closed').split(',') as ('open' | 'closed')[],
  ...(values.archetypes ? { archetypes: values.archetypes } : {}),
  ...(values.sets ? { only: values.sets } : {}),
  caps: values.caps !== 'off',
});
else if (command === 'lint' && target && values.template) await cardlintCommand(target.split(','), values.template, { json: !!values.json, ...(values['fail-on'] ? { failOn: values['fail-on'] } : {}) });
else if (command === 'ia' && target) await iaCommand(target, values.goals, {
  treeTest: !!values['tree-test'], seeds: Number(values.seeds ?? 3), maxCalls: Number(values['max-calls'] ?? 120),
  ...(values.goal ? { only: values.goal } : {}), json: !!values.json, ...(values['fail-on'] ? { failOn: values['fail-on'] } : {}),
});
else if (command === 'flows' && target) await flowsCommand(target, values.goals, {
  walk: !!values.walk, seeds: Number(values.seeds ?? 3), maxCalls: Number(values['max-calls'] ?? 120),
  ...(values.goal ? { only: values.goal } : {}), json: !!values.json, ...(values['fail-on'] ? { failOn: values['fail-on'] } : {}),
});
else if (command === 'paper' && target && values.tasks) await paperCommand(target.split(','), {
  tasks: values.tasks, ...(values.goals ? { goalsDir: values.goals } : {}), ability: values.ability!,
  seeds: Number(values.seeds ?? 3), firstSeed: Number(values['first-seed'] ?? 0), maxCalls: Number(values['max-calls'] ?? 120),
  ...(values.archetypes ? { archetypes: values.archetypes } : {}), ...(values.out ? { out: values.out } : {}),
});
else if (command === 'decide' && target) await decideCommand(target, {
  run: !!values.run, seeds: Number(values.seeds ?? 3), maxCalls: Number(values['max-calls'] ?? 120),
  ...(values.goal ? { only: values.goal } : {}), ...(values.out ? { out: values.out } : {}),
});
else {
  console.error(help(rawCommand));
  process.exitCode = 2;
}
