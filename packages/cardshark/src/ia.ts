// The information architecture before any page exists: a tree per audience, checked by a lint (no model) and a tree
// test (a persona sees one level of labels at a time).
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { z } from 'zod';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { Chances, seedFrom } from '@dxts/core/chance.ts';
import { UNDERSTAND } from '@dxts/core/chance.ts';
import { stem } from '@dxts/core/text-lint.ts';
import { EVERYDAY_WORDS } from '@dxts/core/leak.ts';
import type { Archetype, Task } from '@dxts/core/types.ts';
import { matchAction } from './flows.ts';

export interface IaNode { label: string; holds?: string[]; children?: IaNode[] }
export interface Ia { app: string; trees: Record<string, IaNode[]>; audiences: Record<string, string> }

export async function loadIa(file: string): Promise<Ia> {
  const ia = parse(await readFile(file, 'utf8')) as Ia;
  if (!ia?.trees || !ia.audiences) throw new Error(`${file}: an IA needs trees and audiences`);
  return ia;
}

export function places(tree: IaNode[], path: string[] = []): { path: string[]; node: IaNode }[] {
  return tree.flatMap((n) => [{ path: [...path, n.label], node: n }, ...places(n.children ?? [], [...path, n.label])]);
}

export interface IaFinding { kind: 'no home' | 'deep' | 'broad' | 'same label' | 'synonyms' | 'mixed siblings' | 'unfamiliar word' | 'not their word'; tree: string; detail: string; strength: 'firm' | 'soft' }

const SYNONYMS = [['contract', 'agreement', 'terms'], ['invoice', 'billing', 'payment', 'bill'], ['file', 'deliverable', 'asset', 'download', 'handover'],
  ['project', 'job', 'engagement'], ['proof', 'mockup', 'draft', 'design', 'concept'], ['client', 'customer'], ['retainer', 'subscription', 'standing agreement', 'recurring']];
const ACTION = /^(add|new|create|start|send|make|invite|upload|edit|manage|view|set up)\b/i;
const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export function lintIa(ia: Ia, archetypes: Archetype[], goals: Task[]): IaFinding[] {
  const out: IaFinding[] = [];
  for (const [name, tree] of Object.entries(ia.trees)) {
    const ps = places(tree);
    const audience = archetypes.filter((a) => ia.audiences[a.id] === name);
    for (const a of audience) for (const g of a.goals) if (!ps.some((p) => p.node.holds?.includes(g))) out.push({ kind: 'no home', tree: name, detail: `${g} (${a.id})`, strength: 'firm' });
    for (const p of ps) {
      if (p.path.length > 4) out.push({ kind: 'deep', tree: name, detail: p.path.join(' › '), strength: 'firm' });
      if ((p.node.children?.length ?? 0) > 9) out.push({ kind: 'broad', tree: name, detail: `${p.path.join(' › ')}: ${p.node.children!.length} choices`, strength: 'soft' });
    }
    const byLabel = new Map<string, string[][]>();
    for (const p of ps) byLabel.set(p.node.label.toLowerCase(), [...(byLabel.get(p.node.label.toLowerCase()) ?? []), p.path]);
    for (const [, paths] of byLabel) if (paths.length > 1) out.push({ kind: 'same label', tree: name, detail: paths.map((x) => x.join(' › ')).join(' and '), strength: 'firm' });
    const labelStems = ps.map((p) => ({ label: p.node.label, text: p.node.label.toLowerCase() }));
    for (const set of SYNONYMS) {
      const byLabel = new Map<string, string>();
      for (const l of labelStems) { const w = set.find((x) => l.text.includes(x)); if (w && !byLabel.has(l.label)) byLabel.set(l.label, w); }
      const hit = [...byLabel.keys()];
      const terms = new Set(byLabel.values());
      if (terms.size > 1) out.push({ kind: 'synonyms', tree: name, detail: hit.map((h) => `"${h}"`).join(', '), strength: 'soft' });
    }
    const sib = (nodes: IaNode[], at: string) => {
      const acts = nodes.filter((n) => ACTION.test(n.label)), rest = nodes.filter((n) => !ACTION.test(n.label));
      if (acts.length && rest.length) out.push({ kind: 'mixed siblings', tree: name, detail: `${at || 'top level'}: ${acts.map((n) => `"${n.label}"`).join(', ')} among ${rest.map((n) => `"${n.label}"`).join(', ')}`, strength: 'soft' });
      for (const n of nodes) if (n.children) sib(n.children, at ? `${at} › ${n.label}` : n.label);
    };
    sib(tree, '');
    // Firm: on the archetype's unfamiliar list. Soft (only for people new to the field): neither everyday nor familiar.
    const soft = new Map<string, { label: string; who: string[] }>();
    for (const a of audience) {
      const unfamiliar = a.knowledge.unfamiliar.map((u) => u.toLowerCase());
      const familiar = new Set(a.knowledge.familiar.flatMap(words).map(stem));
      const seen = new Set<string>();
      for (const p of ps) for (const w of words(p.node.label)) {
        const key = `${a.id}|${w}`;
        if (seen.has(key) || w.length < 3) continue;
        seen.add(key);
        if (unfamiliar.some((u) => u === w || u.split(/\s+/).includes(w) && p.node.label.toLowerCase().includes(u))) out.push({ kind: 'unfamiliar word', tree: name, detail: `"${p.node.label}": ${a.id} doesn't know "${w}"`, strength: 'firm' });
        else if (a.domainKnowledge <= 0 && !familiar.has(stem(w)) && !EVERYDAY_WORDS.has(stem(w))) {
          const k = `${p.node.label}|${w}`;
          soft.set(k, { label: p.node.label, who: [...(soft.get(k)?.who ?? []), a.id] });
        }
      }
    }
    for (const [k, v] of soft) out.push({ kind: 'not their word', tree: name, detail: `"${v.label}": "${k.split('|')[1]}" is neither everyday nor in the words of ${v.who.join(', ')}`, strength: 'soft' });
  }
  return out;
}

// A word on the archetype's unfamiliar list may not be understood (the same chances as on a page), and is then shown as
// "[a word you don't know]". Each word is drawn once per chances.
export function masker(archetype: Archetype, chances: Chances): (label: string) => string {
  const unfamiliar = archetype.knowledge.unfamiliar.map((u) => u.toLowerCase());
  return (label) => {
    let out = label;
    for (const u of unfamiliar) {
      if (!label.toLowerCase().includes(u)) continue;
      let r = chances.understood.get(u);
      if (!r) { r = chances.check({ check: 'understanding', subject: u, effects: [{ name: 'on the unfamiliar list', points: UNDERSTAND.unfamiliar }, ...(archetype.domainKnowledge ? [{ name: 'what the person knows', points: archetype.domainKnowledge * 5 }] : [])] }); chances.understood.set(u, r); }
      if (!r.success) out = out.replace(new RegExp(u, 'i'), '[a word you don\'t know]');
    }
    return out;
  };
}

export const TreeTurn = z.object({
  thought: z.string().describe('what you think of these choices, as this person, in one or two sentences'),
  choice: z.enum(['open', 'back', 'here', 'give_up']).describe('open a label, go back up a level, say your goal is done here, or give up'),
  label: z.string().optional().describe('for open (and here, when it is one of the labels you see): the label exactly as shown'),
});

export interface TreeTestRun {
  goal: string; archetype: string; tree: string; seed: number;
  found: boolean; direct: boolean; firstRight: boolean; endedAt: string | null; steps: number; path: string[]; gaveUp: boolean;
  thoughts: string[];
}

const SYSTEM = 'You are taking part in a usability test of an app that has not been built yet. You only see the labels of its menus, one level at a time, as in a tree test. ' +
  'Choose as the person described would, with their knowledge and words, not as an expert. Open the label you would try first. If a level doesn\'t look right, go back. ' +
  'When you have reached the place where you would expect to do what you came for, say "here" (with the label you would pick there, if any). Give up if nothing fits.';

export async function treeTest(o: { ia: Ia; archetype: Archetype; goal: Task; complete: Complete; seed: number; maxSteps?: number }): Promise<TreeTestRun> {
  const treeName = o.ia.audiences[o.archetype.id];
  if (!treeName || !o.ia.trees[treeName]) throw new Error(`no tree for ${o.archetype.id}`);
  const tree = o.ia.trees[treeName]!;
  const shown = masker(o.archetype, new Chances(seedFrom(`tree/${o.goal.id}/${o.archetype.id}/${o.seed}`, 'dice')));
  const right = new Set(places(tree).filter((p) => p.node.holds?.includes(o.goal.id)).map((p) => p.path.join(' › ')));
  const stack: IaNode[][] = [tree], path: string[] = [], visited: string[] = [], thoughts: string[] = [];
  let backed = false, firstRight: boolean | undefined, steps = 0;
  const brief = `You are: ${o.archetype.context}\nYou know words like: ${o.archetype.knowledge.familiar.join(', ')}.\nWhat you came to do: ${o.goal.prompt}`;
  while (steps < (o.maxSteps ?? 10)) {
    const level = stack.at(-1)!;
    const labels = level.map((n) => shown(n.label));
    const user = `${brief}\n\nYou are at: ${path.length ? path.map(shown).join(' › ') : 'the top level'}\nThe labels here:\n${labels.map((l) => `- ${l}`).join('\n')}${visited.length ? `\n\nYou have already looked in: ${[...new Set(visited)].join('; ')}` : ''}`;
    const { value } = await o.complete({ system: SYSTEM, user, schema: TreeTurn });
    const turn = TreeTurn.parse(value);
    thoughts.push(turn.thought);
    steps++;
    if (turn.choice === 'give_up') return { goal: o.goal.id, archetype: o.archetype.id, tree: treeName, seed: o.seed, found: false, direct: false, firstRight: !!firstRight, endedAt: null, steps, path, gaveUp: true, thoughts };
    if (turn.choice === 'back') { if (stack.length > 1) { stack.pop(); path.pop(); backed = true; } continue; }
    const hit = turn.label ? matchAction(labels.map((l, k) => ({ label: l, to: String(k) })), turn.label) : undefined;
    const i = hit ? Number(hit.to) : -1;
    const node = i >= 0 ? level[i]! : undefined;
    if (turn.choice === 'here') {
      const at = node ? [...path, node.label] : path;
      const key = at.join(' › ');
      return { goal: o.goal.id, archetype: o.archetype.id, tree: treeName, seed: o.seed, found: right.has(key), direct: right.has(key) && !backed, firstRight: !!firstRight || (firstRight === undefined && right.has(key)),
        endedAt: key || null, steps, path: at, gaveUp: false, thoughts };
    }
    if (!node) continue;
    const at = [...path, node.label];
    if (firstRight === undefined) firstRight = [...right].some((r) => r === at.join(' › ') || r.startsWith(`${at.join(' › ')} › `));
    visited.push(at.join(' › '));
    if (!node.children?.length) {
      const key = at.join(' › ');
      return { goal: o.goal.id, archetype: o.archetype.id, tree: treeName, seed: o.seed, found: right.has(key), direct: right.has(key) && !backed, firstRight: !!firstRight, endedAt: key, steps, path: at, gaveUp: false, thoughts };
    }
    stack.push(node.children); path.push(node.label);
  }
  return { goal: o.goal.id, archetype: o.archetype.id, tree: treeName, seed: o.seed, found: false, direct: false, firstRight: !!firstRight, endedAt: path.join(' › ') || null, steps, path, gaveUp: false, thoughts };
}
