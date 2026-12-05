// Decision trials: each option is a patch to the IA or the flows, and the lint, fewest steps and tree test or
// walkthrough run on every option.
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { sharedContentWords } from '@dxts/core/text-lint.ts';
import type { Archetype, Task } from '@dxts/core/types.ts';
import { loadArchetypes } from '@dxts/core/personas.ts';
import { lintFlows, mapFor, shortest, walkthrough, type FlowFile, type FlowScreen, type WalkRun } from './flows.ts';
import { lintIa, places, treeTest, type Ia, type IaNode, type TreeTestRun } from './ia.ts';

// Applied in this order: remove, screens, replace, goals.
export interface FlowPatch {
  remove?: string[];
  screens?: (Partial<FlowScreen> & { id: string; maps?: string[] })[];
  replace?: { from: string; to: string; maps?: string[] }[];
  goals?: Record<string, Partial<FlowFile['goals'][string]>>;
}
// Paths start with the tree's name: "client › Your projects › Payments". Applied in this order: replace (whole labels),
// remove, add, holds; later paths use the new labels.
export interface IaPatch {
  replace?: { from: string; to: string; trees?: string[] }[];
  remove?: string[];
  add?: { under: string; node: IaNode; at?: number }[];
  holds?: Record<string, string[]>;
}
export interface DecisionOption { label: string; flows?: FlowPatch; ia?: IaPatch }
export interface Probe { id: string; archetype: string; prompt: string }
export interface Decision {
  id: string;
  question: string;
  options: Record<string, DecisionOption>;
  current?: string;                                     // default: the first
  goals?: string[];                                     // default: the goals the patches touch
  probes?: Probe[];
  cannot?: string;
  pick?: string; why?: string;
  owner?: string;
}
export interface DecisionsFile { app: string; goals: string; ia?: string; flows?: string; decisions: Decision[] }

export async function loadDecisions(file: string): Promise<{ file: DecisionsFile; base: { ia?: Ia; flows?: FlowFile }; archetypes: Archetype[]; goals: Task[] }> {
  const f = parse(await readFile(file, 'utf8')) as DecisionsFile;
  if (!f?.decisions?.length || !f.goals) throw new Error(`${file}: a decisions file needs goals and decisions`);
  const at = (p: string) => resolve(dirname(file), p);
  const read = async (sub: string) => Promise.all((await readdir(join(at(f.goals), sub))).filter((x) => x.endsWith('.yaml')).map(async (x) => parse(await readFile(join(at(f.goals), sub, x), 'utf8'))));
  const base: { ia?: Ia; flows?: FlowFile } = {};
  if (f.ia) base.ia = parse(await readFile(at(f.ia), 'utf8')) as Ia;
  if (f.flows) base.flows = parse(await readFile(at(f.flows), 'utf8')) as FlowFile;
  return { file: f, base, archetypes: await loadArchetypes(join(at(f.goals), 'archetypes')), goals: (await read('goals')) as Task[] };
}

const clone = <T>(x: T): T => structuredClone(x);

export function applyFlowPatch(base: FlowFile, p: FlowPatch | undefined): FlowFile {
  const f = clone(base);
  if (!p) return f;
  for (const id of p.remove ?? []) for (const [name, map] of Object.entries(f.maps)) {
    f.maps[name] = map.filter((s) => s.id !== id).map((s) => s.actions ? { ...s, actions: s.actions.filter((a) => a.to !== id) } : s);
  }
  for (const { maps, ...s } of p.screens ?? []) {
    const targets = maps ?? Object.keys(f.maps).filter((m) => f.maps[m]!.some((x) => x.id === s.id));
    if (!targets.length) throw new Error(`screen ${s.id}: new screens need maps`);
    for (const m of targets) {
      const map = f.maps[m];
      if (!map) throw new Error(`screen ${s.id}: no map ${m}`);
      const i = map.findIndex((x) => x.id === s.id);
      if (i >= 0) map[i] = { ...map[i]!, ...clone(s) } as FlowScreen;
      else { if (!s.title) throw new Error(`screen ${s.id}: a new screen needs a title`); map.push(clone(s) as FlowScreen); }
    }
  }
  for (const r of p.replace ?? []) for (const [name, map] of Object.entries(f.maps)) {
    if (r.maps && !r.maps.includes(name)) continue;
    const t = (x: string) => x.split(r.from).join(r.to);
    for (const s of map) {
      s.title = t(s.title);
      if (s.says) s.says = s.says.map(t);
      for (const a of s.actions ?? []) a.label = t(a.label);
      if (s.states) for (const k of Object.keys(s.states) as (keyof NonNullable<FlowScreen['states']>)[]) s.states[k] = t(s.states[k]!);
    }
  }
  for (const [g, v] of Object.entries(p.goals ?? {})) f.goals[g] = { ...(f.goals[g] ?? { start: '', ends: [] }), ...v };
  return f;
}

const SEP = /\s*(?:›|>)\s*/;
function findNode(ia: Ia, path: string): { list: IaNode[]; node?: IaNode; index: number } {
  const [tree, ...labels] = path.split(SEP);
  let list: IaNode[] | undefined = ia.trees[tree!];
  if (!list) throw new Error(`IA path ${path}: no tree ${tree}`);
  if (!labels.length) return { list, index: -1 };
  for (let i = 0; i < labels.length; i++) {
    const j: number = list.findIndex((n: IaNode) => n.label === labels[i]);
    if (j < 0) throw new Error(`IA path ${path}: no "${labels[i]}"`);
    if (i === labels.length - 1) return { list, node: list[j]!, index: j };
    list = (list[j]!.children ??= []);
  }
  throw new Error(`IA path ${path}`);
}

export function applyIaPatch(base: Ia, p: IaPatch | undefined): Ia {
  const ia = clone(base);
  if (!p) return ia;
  for (const r of p.replace ?? []) for (const [name, tree] of Object.entries(ia.trees)) {
    if (r.trees && !r.trees.includes(name)) continue;
    for (const x of places(tree)) if (x.node.label === r.from) x.node.label = r.to;
  }
  for (const path of p.remove ?? []) { const { list, index } = findNode(ia, path); if (index < 0) throw new Error(`IA path ${path}: can't remove a tree`); list.splice(index, 1); }
  for (const a of p.add ?? []) {
    const { list, node } = findNode(ia, a.under);
    const into = node ? (node.children ??= []) : list;
    into.splice(a.at ?? into.length, 0, clone(a.node));
  }
  for (const [path, holds] of Object.entries(p.holds ?? {})) { const { node } = findNode(ia, path); if (!node) throw new Error(`IA path ${path}: holds needs a place`); node.holds = holds; }
  return ia;
}

export interface Variant { key: string; option: DecisionOption; ia?: Ia; flows?: FlowFile }

export function variants(d: Decision, base: { ia?: Ia; flows?: FlowFile }): Variant[] {
  return Object.entries(d.options).map(([key, option]) => ({ key, option,
    ...(base.ia ? { ia: applyIaPatch(base.ia, option.ia) } : {}),
    ...(base.flows ? { flows: applyFlowPatch(base.flows, option.flows) } : {}) }));
}

export function testsFor(d: Decision): { tree: boolean; walk: boolean } {
  const opts = Object.values(d.options);
  return { tree: opts.some((o) => o.ia), walk: opts.some((o) => o.flows) };
}

function onShortestRoute(map: FlowScreen[], start: string, ends: string[]): Set<string> {
  const dist = (from: string[], next: (id: string) => string[]) => {
    const d = new Map(from.map((x) => [x, 0])); let level = from;
    while (level.length) { const n: string[] = []; for (const id of level) for (const t of next(id)) if (!d.has(t)) { d.set(t, d.get(id)! + 1); n.push(t); } level = n; }
    return d;
  };
  const fwd = dist([start], (id) => (map.find((s) => s.id === id)?.actions ?? []).map((a) => a.to));
  const back = dist(ends, (id) => map.filter((s) => s.actions?.some((a) => a.to === id)).map((s) => s.id));
  const least = Math.min(...ends.map((e) => fwd.get(e) ?? Infinity));
  return new Set([...fwd.keys()].filter((id) => fwd.get(id)! + (back.get(id) ?? Infinity) === least));
}

// The goals to run, unless the decision lists them: goals whose tree or right answers differ between options; goals
// whose start screen, ends or scenario differ, or that pass a changed screen on a shortest route in any option; and the
// decision's probes.
// A changed screen off every shortest route is left out; a decision can list such goals itself.
export function touchedGoals(d: Decision, vs: Variant[], archetypes: Archetype[]): { goal: string; archetype: string }[] {
  if (d.goals) return d.goals.flatMap((g) => archetypes.filter((a) => a.goals.includes(g)).map((a) => ({ goal: g, archetype: a.id })))
    .concat((d.probes ?? []).map((p) => ({ goal: p.id, archetype: p.archetype })));
  const out: { goal: string; archetype: string }[] = [];
  const same = <T>(f: (v: Variant) => T) => vs.every((v) => JSON.stringify(f(v)) === JSON.stringify(f(vs[0]!)));
  for (const a of archetypes) for (const g of a.goals) {
    const tree = vs[0]!.ia?.audiences[a.id];
    const treeDiffers = tree !== undefined && !same((v) => [v.ia!.trees[tree], places(v.ia!.trees[tree]!).filter((p) => p.node.holds?.includes(g)).map((p) => p.path)]);
    const map = (v: Variant) => v.flows && v.flows.goals[g] ? mapFor(v.flows, a.id, g) : undefined;
    let mapDiffers = false;
    if (vs[0]!.flows !== undefined && !same((v) => { const m = map(v); return m ? [v.flows!.maps[m], v.flows!.goals[g]] : null; })) {
      if (!same((v) => [map(v) ?? null, v.flows!.goals[g] ?? null])) mapDiffers = true;
      else {
        const m = map(vs[0]!)!;
        const ids = new Set(vs.flatMap((v) => v.flows!.maps[m]!.map((s) => s.id)));
        const changed = [...ids].filter((id) => !same((v) => v.flows!.maps[m]!.find((s) => s.id === id) ?? null));
        mapDiffers = vs.some((v) => { const goal = v.flows!.goals[g]!; const route = onShortestRoute(v.flows!.maps[m]!, goal.start, goal.ends); return changed.some((id) => route.has(id) || id === goal.start); });
      }
    }
    if (treeDiffers || mapDiffers) out.push({ goal: g, archetype: a.id });
  }
  for (const p of d.probes ?? []) out.push({ goal: p.id, archetype: p.archetype });
  return out;
}

export function favoured(vs: Variant[], prompts: Record<string, string>): { option: string; goal: string; words: string[] }[] {
  const labelsOf = (v: Variant) => new Set([
    // Actions and menu labels only: a screen's title is read after the choice.
    ...Object.values(v.flows?.maps ?? {}).flatMap((m) => m.flatMap((s) => (s.actions ?? []).map((a) => a.label))),
    ...Object.values(v.ia?.trees ?? {}).flatMap((t) => places(t).map((p) => p.node.label))]);
  const all = vs.map(labelsOf);
  const out: { option: string; goal: string; words: string[] }[] = [];
  vs.forEach((v, i) => {
    const own = [...all[i]!].filter((l) => all.some((other, j) => j !== i && !other.has(l)));
    for (const [goal, prompt] of Object.entries(prompts)) {
      const words = [...new Set(own.flatMap((l) => sharedContentWords(prompt, l)))]
        .filter((w) => !all.every((labels) => [...labels].some((l) => sharedContentWords(w, l).length)));
      if (words.length) out.push({ option: v.key, goal, words });
    }
  });
  return out;
}

export interface OptionResult {
  key: string;
  lintFirm: string[]; lintNew: string[]; lintGone: string[];
  least: Record<string, number | null>;
  tree: TreeTestRun[]; walk: WalkRun[];
}
export interface DecisionResult { id: string; goals: { goal: string; archetype: string }[]; options: OptionResult[]; favoured: ReturnType<typeof favoured>; changed: string[]; stopped?: string }

// A walkthrough that never reaches a changed screen hasn't tested the decision.
export function changedScreens(vs: Variant[]): string[] {
  const ids = new Set(vs.flatMap((v) => Object.values(v.flows?.maps ?? {}).flatMap((m) => m.map((s) => s.id))));
  return [...ids].filter((id) => !vs.every((v) => JSON.stringify(Object.values(v.flows?.maps ?? {}).map((m) => m.find((s) => s.id === id) ?? null))
    === JSON.stringify(Object.values(vs[0]!.flows?.maps ?? {}).map((m) => m.find((s) => s.id === id) ?? null))));
}

const hash = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);

export async function runDecision(o: { d: Decision; base: { ia?: Ia; flows?: FlowFile }; archetypes: Archetype[]; goals: Task[]; complete?: Complete; seeds: number;
  cache: Map<string, TreeTestRun | WalkRun>; log?: (s: string) => void }): Promise<DecisionResult> {
  const vs = variants(o.d, o.base);
  const archetypes = o.archetypes.map((a) => ({ ...a, goals: [...a.goals, ...(o.d.probes ?? []).filter((p) => p.archetype === a.id).map((p) => p.id)] }));
  const goals = [...o.goals, ...(o.d.probes ?? []).map((p) => ({ id: p.id, prompt: p.prompt, startUrl: '' }) as Task)];
  const touched = touchedGoals(o.d, vs, archetypes);
  const tests = testsFor(o.d);
  // Only the lint of what the decision changes: a flows decision isn't charged with the IA's findings.
  const lintOf = (v: Variant) => [...(v.ia && tests.tree ? lintIa(v.ia, archetypes, goals).filter((f) => f.strength === 'firm').map((f) => `${f.kind}: ${f.detail}`) : []),
    ...(v.flows && tests.walk ? lintFlows(v.flows, archetypes).filter((f) => f.strength === 'firm').map((f) => `${f.kind}: ${f.detail}`) : [])];
  const current = vs.find((v) => v.key === (o.d.current ?? vs[0]!.key)) ?? vs[0]!;
  const baseLint = new Set(lintOf(current));
  const result: DecisionResult = { id: o.d.id, goals: touched, options: [], favoured: favoured(vs, Object.fromEntries(touched.map((t) => [t.goal, goals.find((g) => g.id === t.goal)?.prompt ?? '']))), changed: changedScreens(vs) };
  for (const v of vs) {
    const lint = lintOf(v);
    const r: OptionResult = { key: v.key, lintFirm: lint, lintNew: lint.filter((x) => !baseLint.has(x)), lintGone: [...baseLint].filter((x) => !lint.includes(x)), least: {}, tree: [], walk: [] };
    for (const t of touched) {
      const m = v.flows?.goals[t.goal] ? mapFor(v.flows, t.archetype, t.goal) : undefined;
      if (m && v.flows!.maps[m]) r.least[t.goal] = shortest(v.flows!.maps[m]!, v.flows!.goals[t.goal]!.start, v.flows!.goals[t.goal]!.ends);
    }
    result.options.push(r);
  }
  // Without a model, runs come from the cache only: a report always shows every decision tested so far.
  try {
    for (let seed = 0; seed < o.seeds; seed++) for (const t of touched) for (const [i, v] of vs.entries()) {
      const archetype = archetypes.find((a) => a.id === t.archetype)!;
      const goal = goals.find((g) => g.id === t.goal);
      if (!goal) continue;
      const r = result.options[i]!;
      if (tests.tree && v.ia?.audiences[t.archetype]) {
        // Cached on its tree with the goal's right answers, the goal and the seed.
        const tree = v.ia.trees[v.ia.audiences[t.archetype]!]!;
        const key = hash(['tree', tree, archetype, goal.prompt, seed]);
        let run = o.cache.get(key) as TreeTestRun | undefined;
        if (!run && !o.complete) continue;
        if (!run) { run = await treeTest({ ia: v.ia, archetype, goal, complete: o.complete!, seed }); o.cache.set(key, run); o.log?.(`${o.d.id} ${v.key} tree ${t.goal}: ${run.found ? 'found' : 'missed'} at ${run.endedAt ?? 'giving up'}`); }
        r.tree.push(run);
      }
      if (tests.walk && v.flows?.goals[t.goal]) {
        const m = mapFor(v.flows, t.archetype, t.goal)!;
        const key = hash(['walk', v.flows.maps[m], v.flows.goals[t.goal], archetype, goal.prompt, seed]);
        let run = o.cache.get(key) as WalkRun | undefined;
        if (!run && !o.complete) continue;
        if (!run) { run = await walkthrough({ flows: v.flows, archetype, goal, complete: o.complete!, seed }); o.cache.set(key, run); o.log?.(`${o.d.id} ${v.key} walk ${t.goal}: ${run.found ? 'found' : run.gaveUp ? 'gave up' : run.saidDoneWrongly ? 'said done too soon' : 'ran out'}, ${run.steps} steps (least ${run.leastSteps})`); }
        r.walk.push(run);
      }
    }
  } catch (e) { result.stopped = (e as Error).message; }
  return result;
}

export async function loadCache(file: string): Promise<Map<string, TreeTestRun | WalkRun>> {
  try { return new Map(Object.entries(JSON.parse(await readFile(file, 'utf8')))); } catch { return new Map(); }
}
export async function saveCache(file: string, cache: Map<string, TreeTestRun | WalkRun>): Promise<void> {
  await writeFile(file, JSON.stringify(Object.fromEntries(cache)));
}

export function reading(r: DecisionResult): string {
  const score = (o: OptionResult) => {
    const runs = [...o.tree, ...o.walk];
    if (!runs.length) return null;
    const found = runs.filter((x) => x.found).length / runs.length;
    const extra = o.walk.reduce((n, w) => n + Math.max(0, w.steps - (w.leastSteps ?? w.steps)), 0) / Math.max(1, o.walk.length);
    return { found, extra, firm: o.lintNew.length };
  };
  const s = r.options.map((o) => ({ key: o.key, s: score(o) })).filter((x) => x.s) as { key: string; s: NonNullable<ReturnType<typeof score>> }[];
  if (!s.length) return 'not run';
  if (r.changed.length && r.options.every((o) => o.walk.every((w) => !w.path.some((id) => r.changed.includes(id))))) return 'not tested: no run reached a changed screen';
  const best = Math.max(...s.map((x) => x.s.found));
  const top = s.filter((x) => x.s.found === best);
  if (top.length === 1) return `${top[0]!.key} found the most (${Math.round(best * 100)} %)`;
  const fewest = Math.min(...top.map((x) => x.s.extra));
  const lead = top.filter((x) => x.s.extra <= fewest + 0.5);
  return lead.length < top.length ? `${top.map((x) => x.key).join(', ')} tie on found (${Math.round(best * 100)} %); ${lead.map((x) => x.key).join(' and ')} took fewer extra steps`
    : `no difference: ${top.map((x) => x.key).join(', ')} found ${Math.round(best * 100)} % with about the same detours`;
}

export function decisionsMarkdown(f: DecisionsFile, results: DecisionResult[], when: string): string {
  const L: string[] = [`# ${f.app}: decisions, with what the tests say`, '', `From the decisions file, ${when}. Synthetic findings under stated limits: personas are a model reading words, `
    + 'and the right answers were written by the builder before the run.', '',
    'Each option is the current IA or flows with one change. **found** is how many runs reached the goal; **steps** are the actions taken, with the fewest possible in brackets. '
    + '**Lint** counts firm findings the option adds or removes against the current build. A word the goal shares with only one option\'s labels is listed under **wording**: the goal may favour that option.', '',
    '| # | Decision | Tested by | What the tests say | Builder\'s pick | Owner |', '|---|---|---|---|---|---|'];
  f.decisions.forEach((d, n) => {
    const r = results.find((x) => x.id === d.id);
    const t = testsFor(d);
    const by = [t.tree ? 'tree test' : '', t.walk ? 'walkthrough' : ''].filter(Boolean).join(', ') || 'none';
    L.push(`| ${n + 1} | ${d.question} | ${by} | ${r ? reading(r) : 'not run'}${r?.stopped ? ' (stopped)' : ''} | ${d.pick ?? '—'} | ${d.owner ?? ''} |`);
  });
  f.decisions.forEach((d, n) => {
    const r = results.find((x) => x.id === d.id);
    L.push('', `## ${n + 1}. ${d.question}`, '');
    for (const [k, o] of Object.entries(d.options)) L.push(`- **${k}.** ${o.label}${k === (d.current ?? Object.keys(d.options)[0]) ? ' *(built now)*' : ''}`);
    L.push('');
    if (r && (r.options.some((o) => o.tree.length || o.walk.length) || r.options.some((o) => Object.keys(o.least).length))) {
      L.push(`| | ${r.options.map((o) => o.key).join(' | ')} |`, `|---|${r.options.map(() => '---|').join('')}`);
      const row = (name: string, f: (o: OptionResult) => string) => L.push(`| ${name} | ${r.options.map(f).join(' | ')} |`);
      if (r.options.some((o) => o.tree.length)) {
        row('Tree test: found', (o) => `${o.tree.filter((x) => x.found).length}/${o.tree.length}`);
        row('Tree test: direct', (o) => `${o.tree.filter((x) => x.direct).length}/${o.tree.length}`);
      }
      if (r.options.some((o) => o.walk.length)) {
        row('Walkthrough: found', (o) => `${o.walk.filter((x) => x.found).length}/${o.walk.length}`);
        row('Steps (fewest possible)', (o) => `${o.walk.reduce((s, w) => s + w.steps, 0)} (${o.walk.reduce((s, w) => s + (w.leastSteps ?? 0), 0)})`);
        row('Said done too soon', (o) => `${o.walk.filter((x) => x.saidDoneWrongly).length}`);
        row('Gave up', (o) => `${o.walk.filter((x) => x.gaveUp).length}`);
        if (r.changed.length) row('Runs that reached a changed screen', (o) => `${o.walk.filter((w) => w.path.some((id) => r.changed.includes(id))).length}/${o.walk.length}`);
      } else if (r.options.some((o) => Object.keys(o.least).length)) {
        row('Fewest steps, all goals', (o) => `${Object.values(o.least).reduce<number>((s, x) => s + (x ?? 0), 0)}`);
      }
      row('Lint, firm (new / gone)', (o) => `${o.lintFirm.length} (+${o.lintNew.length} / −${o.lintGone.length})`);
      L.push('');
      const goals = [...new Set(r.goals.map((g) => g.goal))];
      if (goals.length && r.options.some((o) => o.tree.length || o.walk.length)) {
        L.push(`| Goal | ${r.options.map((o) => o.key).join(' | ')} |`, `|---|${r.options.map(() => '---|').join('')}`);
        for (const g of goals) L.push(`| ${g} | ${r.options.map((o) => {
          const tr = o.tree.filter((x) => x.goal === g), wr = o.walk.filter((x) => x.goal === g);
          const parts = [tr.length ? `tree ${tr.filter((x) => x.found).length}/${tr.length}${tr.some((x) => !x.found) ? ` (${tr.filter((x) => !x.found).map((x) => x.endedAt ?? 'gave up').join('; ')})` : ''}` : '',
            wr.length ? `walk ${wr.filter((x) => x.found).length}/${wr.length}, ${wr.map((x) => x.steps).join('+')} steps (${o.least[g] ?? '—'})` : ''].filter(Boolean);
          return parts.join('; ') || '—';
        }).join(' | ')} |`);
        L.push('');
      }
      for (const o of r.options) {
        if (o.lintNew.length) L.push(`- **${o.key}** adds: ${o.lintNew.join('; ')}`);
        if (o.lintGone.length) L.push(`- **${o.key}** removes: ${o.lintGone.join('; ')}`);
      }
      const said = r.options.flatMap((o) => [...o.tree.filter((x) => !x.found).map((x) => ({ o: o.key, g: x.goal, t: x.thoughts.at(-1) })), ...o.walk.filter((x) => !x.found).map((x) => ({ o: o.key, g: x.goal, t: x.thoughts.at(-1) }))]);
      if (said.length) { L.push('', '**What they said when they missed:**', ''); for (const s of said.slice(0, 8)) L.push(`- ${s.o}, ${s.g}: "${s.t}"`); }
      // A run can succeed and still balk, which found and steps don't show.
      const at = r.options.flatMap((o) => o.walk.map((w) => {
        const turns = w.screens ?? w.path;    // older cached runs have only the final path
        const i = turns.findIndex((id) => r.changed.includes(id));
        return i >= 0 && w.thoughts[i] ? { o: o.key, g: w.goal, t: w.thoughts.slice(i, i + 2).join(' ') } : undefined;
      })).filter((x): x is { o: string; g: string; t: string } => !!x);
      const probes = new Set((d.probes ?? []).map((p) => p.id));
      const goalsAt = [...new Set(at.map((x) => x.g))].filter((g) => new Set(at.filter((x) => x.g === g).map((x) => x.o)).size > 1)
        .sort((x, y) => Number(probes.has(y)) - Number(probes.has(x)));
      if (goalsAt.length) {
        L.push('', '**What they thought at the change:**', '');
        for (const g of goalsAt.slice(0, 3)) for (const x of at.filter((y) => y.g === g)) L.push(`- ${x.o}, ${g}: "${x.t.length > 320 ? `${x.t.slice(0, 317)}…` : x.t}"`);
      }
      if (r.favoured.length) { L.push('', '**Wording:**', ''); for (const w of r.favoured) L.push(`- ${w.goal} shares "${w.words.join('", "')}" with ${w.option} only`); }
      if (r.stopped) L.push('', `*Stopped: ${r.stopped}.*`);
      L.push('');
    } else L.push('*Not tested.*', '');
    if (d.cannot) L.push(`**What these tests can't tell:** ${d.cannot}`, '');
    if (d.pick) L.push(`**Builder's pick: ${d.pick}.**${d.why ? ` ${d.why}` : ''}`, '');
    L.push(`**Owner:** ${d.owner ?? '*(yours to write: an option, or a view the tests should check)*'}`);
  });
  return L.join('\n') + '\n';
}
