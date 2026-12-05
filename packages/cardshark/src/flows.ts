// Flows before any screen is drawn: a screen map per audience, checked by a flow lint (no model) and a walkthrough (a
// persona sees one screen's copy and actions at a time).
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';
import { z } from 'zod';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { seedFrom } from '@dxts/core/chance.ts';
import type { Archetype, Task } from '@dxts/core/types.ts';

export interface FlowAction { label: string; to: string }
export interface FlowScreen {
  id: string;
  title: string;
  says?: string[];
  actions?: FlowAction[];
  back?: boolean;
  slow?: boolean;
  success?: boolean;
  states?: { empty?: string; loading?: string; error?: string; locked?: string };
}
export interface FlowFile {
  app: string;
  audiences: Record<string, string>;
  maps: Record<string, FlowScreen[]>;
  goals: Record<string, { start: string; ends: string[]; map?: string }>;
}

export function mapFor(f: FlowFile, archetypeId: string, goalId: string): string | undefined {
  return f.goals[goalId]?.map ?? f.audiences[archetypeId];
}

export async function loadFlows(file: string): Promise<FlowFile> {
  // A generated flow file is JSON and can be tens of megabytes: JSON.parse copes where the YAML parser runs out of
  // memory.
  const text = await readFile(file, 'utf8');
  const body = text.replace(/^(\s*#.*\n)+/, '');
  let f: FlowFile;
  try { f = JSON.parse(body) as FlowFile; } catch { f = parse(text) as FlowFile; }
  if (!f?.maps || !f.goals || !f.audiences) throw new Error(`${file}: a flow file needs maps, goals and audiences`);
  return f;
}

export interface FlowFinding { kind: 'unknown screen' | 'goes nowhere' | 'unreachable' | 'long' | 'dead end' | 'no way back' | 'no confirmation' | 'no progress' | 'error without a fix' | 'unfamiliar word';
  map: string; detail: string; strength: 'firm' | 'soft' }

const FIX = /\b(try|enter|check|choose|use|add|pick|ask|contact|upload|correct|again|instead|like|such as)\b/i;

// Breadth first over the actions; back moves are not needed.
export function shortest(map: FlowScreen[], from: string, to: string[]): number | null {
  const by = new Map(map.map((s) => [s.id, s]));
  const seen = new Set([from]);
  let level = [from], n = 0;
  while (level.length) {
    if (level.some((s) => to.includes(s))) return n;
    const next: string[] = [];
    for (const id of level) for (const a of by.get(id)?.actions ?? []) if (!seen.has(a.to)) { seen.add(a.to); next.push(a.to); }
    level = next; n++;
  }
  return null;
}

export function lintFlows(f: FlowFile, archetypes: Archetype[]): FlowFinding[] {
  const out: FlowFinding[] = [];
  for (const [name, map] of Object.entries(f.maps)) {
    const ids = new Set(map.map((s) => s.id));
    for (const s of map) for (const a of s.actions ?? []) {
      if (!ids.has(a.to)) out.push({ kind: 'unknown screen', map: name, detail: `${s.id}: "${a.label}" goes to ${a.to}, which isn't in the map`, strength: 'firm' });
      else if (a.to === s.id) out.push({ kind: 'goes nowhere', map: name, detail: `${s.id}: "${a.label}" leads back to the same screen`, strength: 'firm' });
    }
    for (const s of map) {
      if (!s.actions?.length && s.back === false && !s.success) out.push({ kind: 'dead end', map: name, detail: `${s.id}: no action and no way back`, strength: 'firm' });
      if (s.back === false && !s.success) out.push({ kind: 'no way back', map: name, detail: s.id, strength: 'soft' });
      if (s.slow && !s.states?.loading) out.push({ kind: 'no progress', map: name, detail: `${s.id}: slow, and says nothing while it works`, strength: 'firm' });
      if (s.states?.error && !FIX.test(s.states.error)) out.push({ kind: 'error without a fix', map: name, detail: `${s.id}: "${s.states.error}"`, strength: 'firm' });
    }
    const audience = archetypes.filter((a) => f.audiences[a.id] === name || a.goals.some((g) => f.goals[g]?.map === name));
    for (const a of audience) for (const gid of a.goals) {
      const g = f.goals[gid];
      if (!g && f.audiences[a.id] === name) { out.push({ kind: 'unreachable', map: name, detail: `${gid} (${a.id}) has no flow`, strength: 'firm' }); continue; }
      if (!g || mapFor(f, a.id, gid) !== name) continue;
      const steps = shortest(map, g.start, g.ends);
      if (steps === null) out.push({ kind: 'unreachable', map: name, detail: `${gid}: no path from ${g.start} to ${g.ends.join(' or ')}`, strength: 'firm' });
      else if (steps > 6) out.push({ kind: 'long', map: name, detail: `${gid}: ${steps} actions at the least`, strength: 'soft' });
      for (const e of g.ends) {
        const s = map.find((x) => x.id === e);
        if (s && !s.success) out.push({ kind: 'no confirmation', map: name, detail: `${gid} ends on ${e}, which doesn't say it worked`, strength: 'firm' });
      }
    }
    // No soft check on running copy: the everyday-word list is for short labels and flags ordinary English.
    for (const a of audience) {
      const unfamiliar = a.knowledge.unfamiliar.map((u) => u.toLowerCase());
      const seen = new Set<string>();
      for (const s of map) for (const text of [s.title, ...(s.says ?? []), ...(s.actions ?? []).map((x) => x.label)]) {
        const low = text.toLowerCase();
        for (const u of unfamiliar) if (new RegExp(`\\b${u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(low) && !seen.has(`${a.id}|${u}`)) {
          seen.add(`${a.id}|${u}`);
          out.push({ kind: 'unfamiliar word', map: name, detail: `${s.id}: "${u}", which ${a.id} doesn't know`, strength: 'firm' });
        }
      }
    }
  }
  return out;
}

export const FlowTurn = z.object({
  thought: z.string().describe('what you make of this screen, as this person, in one or two sentences'),
  choice: z.enum(['act', 'back', 'done', 'give_up']).describe('take one of the actions, go back, say what you came for is done, or give up'),
  action: z.string().optional().describe('for act: the action exactly as shown'),
});

export interface WalkRun {
  goal: string; archetype: string; map: string; seed: number;
  found: boolean; reachedWithoutNoticing: boolean; saidDoneWrongly: boolean; gaveUp: boolean;
  steps: number; leastSteps: number | null; path: string[]; thoughts: string[];
  actions: string[];
  screens?: string[];
  unmatched: number;
}

// The action a persona meant: its exact label, else the same words without quotes, prices and punctuation, else the one
// action whose words all appear in what it wrote.
export function matchAction(actions: FlowAction[], said: string): FlowAction | undefined {
  const norm = (x: string) => x.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const t = said.trim().replace(/^["“']|["”']$/g, '');
  return actions.find((a) => a.label.toLowerCase() === t.toLowerCase())
    ?? actions.find((a) => norm(a.label) === norm(t))
    ?? (() => { const hits = actions.filter((a) => norm(a.label).split(' ').every((w) => norm(t).split(' ').includes(w)) || norm(t).length > 3 && norm(a.label).startsWith(norm(t))); return hits.length === 1 ? hits[0] : undefined; })();
}

const SYSTEM = 'You are taking part in a usability test of an app that has not been built yet. You see each screen as words only: its title, what it says and what you can do there. ' +
  'Act as the person described would, with their knowledge and words, not as an expert. Take the action you would take. Go back if a screen is not what you wanted. ' +
  'Say done only when you can see that what you came for has happened. Give up if nothing fits.';

export async function walkthrough(o: { flows: FlowFile; archetype: Archetype; goal: Task; complete: Complete; seed: number; maxSteps?: number }): Promise<WalkRun> {
  const mapName = mapFor(o.flows, o.archetype.id, o.goal.id)!;
  const map = o.flows.maps[mapName]!;
  const g = o.flows.goals[o.goal.id]!;
  const by = new Map(map.map((s) => [s.id, s]));
  const stack = [g.start], thoughts: string[] = [], chosen: string[] = [], screens: string[] = [];
  let steps = 0, passedEnd = false, unmatched = 0, note = '';
  const history: string[] = [];
  const brief = `You are: ${o.archetype.context}\nYou know words like: ${o.archetype.knowledge.familiar.join(', ')}.\nWhat you came to do: ${o.goal.prompt}`;
  const result = (r: Partial<WalkRun>): WalkRun => ({ goal: o.goal.id, archetype: o.archetype.id, map: mapName, seed: o.seed, found: false, reachedWithoutNoticing: false,
    saidDoneWrongly: false, gaveUp: false, steps, leastSteps: shortest(map, g.start, g.ends), path: [...stack], thoughts, actions: chosen, screens, unmatched, ...r });
  // The step cap is a backstop, not a budget: three times the fewest steps, at least 12.
  const cap = o.maxSteps ?? Math.max(12, 3 * (shortest(map, g.start, g.ends) ?? 4));
  while (steps < cap) {
    const s = by.get(stack.at(-1)!)!;
    if (g.ends.includes(s.id)) passedEnd = true;
    // The seed varies the order actions are listed in (seed 0 keeps the screen's own order), so a run isn't decided by
    // position alone.
    const acts = s.actions ?? [];
    const order = o.seed ? [...acts].sort((x, y) => seedFrom(`${o.seed}/${s.id}/${x.label}`, 'order') - seedFrom(`${o.seed}/${s.id}/${y.label}`, 'order')) : acts;
    const screen = [`Screen: ${s.title}`, ...(s.says ?? []).map((x) => `It says: ${x}`),
      order.length ? `You can: ${order.map((a) => `"${a.label}"`).join(', ')}` : 'There is nothing to do here.', s.back === false ? 'There is no way back from here.' : ''].filter(Boolean).join('\n');
    // Without it, personas loop on one screen.
    const tried = history.length ? `\n\nWhat you have done so far:\n${history.slice(-8).map((h) => `- ${h}`).join('\n')}` : '';
    const { value } = await o.complete({ system: SYSTEM, user: `${brief}${tried}\n\n${note ? `${note}\n\n` : ''}${screen}${stack.length > 1 ? `\n\nScreens so far: ${stack.map((id) => by.get(id)?.title).join(' › ')}` : ''}`, schema: FlowTurn });
    const t = FlowTurn.parse(value);
    thoughts.push(t.thought);
    screens.push(s.id);
    chosen.push(t.choice === 'act' ? `act: ${t.action ?? ''}` : t.choice);
    steps++;
    note = '';
    // Once the end is passed the goal is reached, even if the persona went on to check before saying so.
    if (t.choice === 'done') return g.ends.includes(s.id) || passedEnd ? result({ found: true }) : result({ saidDoneWrongly: true });
    if (t.choice === 'give_up') return result({ gaveUp: true, reachedWithoutNoticing: passedEnd });
    if (t.choice === 'back') {
      if (stack.length > 1 && s.back !== false) { stack.pop(); history.push(`On "${s.title}" you went back.`); } else note = 'You can\'t go back from here.';
      continue;
    }
    const a = matchAction(s.actions ?? [], t.action ?? '');
    if (a && by.has(a.to)) { stack.push(a.to); history.push(`On "${s.title}" you chose "${a.label}".`); }
    else { unmatched++; note = `"${t.action ?? ''}" isn't one of the things you can do on this screen. Nothing happened.`; }
  }
  return result({ reachedWithoutNoticing: passedEnd });
}
