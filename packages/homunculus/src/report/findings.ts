// Findings from persona runs: per run, the first key element on the intended path the persona didn't get past; then
// grouped and ranked by severity, then frequency.
import { createHash } from 'node:crypto';
import type { KeyState, TurnRecord } from '../director/persona-run.ts';
import type { PersonaRunRecord } from '../runners/runs.ts';
import type { Task } from '@dxts/core/types.ts';
import { WEAK_SCENT } from '@dxts/perceive/scent/scent.ts';
import { COMPETES } from '@dxts/perceive/scent/lint.ts';
import { contentWords } from '@dxts/core/text-lint.ts';

export type Tag = 'Perception: never fixated' | 'Perception: missed' | 'Comprehension' | 'Interaction' | 'Navigation: weak scent'
  | 'Navigation: competing link' | 'Navigation: competing heading' | 'Navigation: other' | 'Search cost' | 'Damage spike' | 'Long wait';
export type Severity = 'critical' | 'major' | 'minor';

export const SEARCH_TURNS = 4;
export const SEARCH_OVER_BASELINE = 2;
export const MAJOR_PATIENCE = 0.25;
export const EXTRA_ACTIONS = 3;
export const LUCKY_CONFIDENCE = 0.5;
export const FALSE_SUCCESS_REVIEW = 5;

// below 4.5:1; null for a native element never on screen
const low = (contrast: number | null) => typeof contrast === 'number' && Number.isFinite(contrast) && contrast < 4.5;

// Counts trips away and back. Null if never used.
export function huntFor(run: PersonaRunRecord, selector: string): { turns: number; seconds: number } | null {
  const turns = run.personaTurns ?? [];
  const first = turns.findIndex((t) => t.keys?.some((k) => k.selector === selector));
  if (first < 0) return null;
  const element = turns[first]!.keys!.find((k) => k.selector === selector)!.element;
  const use = turns.findIndex((t, i) => i >= first && used(t, element));
  if (use < 0) return null;
  const start = first ? turns[first - 1]!.clockAtEnd : 0;
  return { turns: use - first + 1, seconds: Number((turns[use]!.clockAtEnd - start).toFixed(2)) };
}

export type Baseline = Map<string, { turns: number; seconds: number }>;   // selector → the baseline's median hunt

// A persona's usual pace against the baseline: the median, over goals both finished, of its median actions and time on
// successful runs over the baseline's. A slow profile is slow everywhere; a search cost is a hunt slow even for it.
// Never below 1.
export interface Pace { turns: number; seconds: number }

export interface RunFinding {
  selector: string;
  tag: Tag;
  blocking: boolean;
  turn: number;
  key?: KeyState;
  why: string;
  doubledTime?: boolean;
  events?: string[];
  major?: boolean;
}

const PASSED = new Set(['success', 'partial_success']);
export const passed = (run: Pick<PersonaRunRecord, 'task' | 'summary'>) =>
  PASSED.has(run.summary?.outcome ?? '') || (!!run.task.openEnded && run.summary?.successTurn != null);
const USES = new Set(['click', 'type', 'select']);

const used = (t: TurnRecord, element: string) => t.target === element && USES.has(t.turn.action.type) && !/failed|could not|not a text field|no option|doesn't have focus/.test(t.resolved);

// The first control used instead of the key, scoring at least WEAK_SCENT: above the key's label, where a skimming
// glance stopped, or COMPETES on its own.
function competitor(turns: TurnRecord[], element: string, keyScent: number): { label: string; scent: number } | undefined {
  for (const t of turns) {
    const s = t.scent?.target;
    if (!s || !t.target || t.target === element || !USES.has(t.turn.action.type) || s.scent < WEAK_SCENT) continue;
    if (s.scent > keyScent || s.scent >= COMPETES || t.scent?.satisficed?.element === t.target) return s;
  }
  return undefined;
}

// Competing heading (CWW): the persona used a control under another heading scoring at least WEAK_SCENT and above the
// key's own.
function competingHeading(turns: TurnRecord[], element: string, keyHeading: { label: string; scent: number } | undefined): { heading: { label: string; scent: number }; label: string } | undefined {
  for (const t of turns) {
    const h = t.scent?.target?.heading;
    if (!h || !t.target || t.target === element || !USES.has(t.turn.action.type) || h.scent < WEAK_SCENT) continue;
    if (h.label.trim() === keyHeading?.label.trim()) continue;
    if (h.scent > (keyHeading?.scent ?? 0)) return { heading: h, label: t.scent!.target!.label };
  }
  return undefined;
}

// Words are recognised further out than they can be read (RECOGNISE). Returns the expected words if none is in the
// label and it scores below WEAK_SCENT.
function unsought(seen: { t: TurnRecord; k: KeyState }[], keyScent: number): string | undefined {
  const made = seen.filter(({ k }) => k.zone === 'detected' || k.zone === 'partial');
  const label = seen.find(({ k }) => k.label !== undefined)?.k.label;
  if (!made.length || label === undefined || keyScent >= WEAK_SCENT) return undefined;
  const sought = [...new Set(made.flatMap(({ t }) => t.turn.expectSee ?? []))];
  if (!sought.length) return undefined;
  const have = contentWords(label);
  if (sought.some((w) => [...contentWords(w)].some((x) => have.has(x)))) return undefined;
  return sought.slice(0, 4).map((w) => `"${w}"`).join(', ');
}

export function runFindings(run: PersonaRunRecord, baseline?: Baseline, pace: Pace = { turns: 1, seconds: 1 }): RunFinding[] {
  const s = run.summary, turns = run.personaTurns ?? [];
  if (!s || s.outcome === 'invalid' || s.outcome === null) return [];
  const ok = passed(run);
  const out: RunFinding[] = [];
  for (const selector of run.task.keyElements ?? []) {
    const seen = turns.flatMap((t) => (t.keys ?? []).filter((k) => k.selector === selector).map((k) => ({ t, k })));
    if (!seen.length) break;
    const element = seen[0]!.k.element;
    const useAt = turns.findIndex((t) => used(t, element));
    const failedInteraction = turns.filter((t) => t.target === element && /interaction failed|can't reach it with Tab/.test(t.resolved));
    const last = seen.filter(({ t }) => useAt < 0 || t.n <= turns[useAt]!.n).at(-1)!;
    if (useAt < 0 && !ok) {
      const ever = (f: (k: KeyState) => boolean) => seen.some(({ k }) => f(k));
      const misunderstood = [...new Set(seen.flatMap(({ k }) => k.misunderstood))];
      const near = Math.min(...seen.map(({ k }) => k.nearestFixationDeg));
      const keyScent = Math.max(...seen.map(({ k }) => k.scent ?? 0));
      const drawn = competitor(seen.map(({ t }) => t), element, keyScent);
      const keyHeading = seen.find(({ k }) => k.heading)?.k.heading;
      const grouped = competingHeading(seen.map(({ t }) => t), element, keyHeading);
      const [tag, why]: [Tag, string] = failedInteraction.length ? ['Interaction', `tried ${failedInteraction.length} time(s) and couldn't operate it`]
        : misunderstood.length ? ['Comprehension', `${misunderstood.some(isIcon) ? 'saw' : 'read'} ${misunderstood.map(termText).join(', ')} and didn't understand it`]
        : grouped ? ['Navigation: competing heading', `took "${grouped.label}" under "${grouped.heading.label}" (scent ${grouped.heading.scent.toFixed(2)}); this one is under ${keyHeading ? `"${keyHeading.label}" (${keyHeading.scent.toFixed(2)})` : 'no heading'}`]
        : drawn ? ['Navigation: competing link', `took "${drawn.label}" (scent ${drawn.scent.toFixed(2)}) instead${ever((k) => k.legible > 0) ? `; it read this one (${keyScent.toFixed(2)})` : `, before reading this one (${keyScent.toFixed(2)})`}`]
        : ever((k) => k.legible > 0) && seen.some(({ k }) => k.scent !== undefined) && keyScent < WEAK_SCENT ? ['Navigation: weak scent', `read it, and its label scores ${keyScent.toFixed(2)} against the goal`]
        : unsought(seen, keyScent) ? ['Navigation: weak scent', `made it out but never read it, looking for ${unsought(seen, keyScent)}; none is in its label, which scores ${keyScent.toFixed(2)} against the goal`]
        : ever((k) => k.legible > 0) ? ['Navigation: other', 'read it and chose other paths']
        : ever((k) => k.zone === 'detected' || k.zone === 'partial') ? ['Perception: missed', `made it out but never read it; nearest fixation ${near.toFixed(1)}°`]
        : ['Perception: never fixated', `never close enough to read; nearest fixation ${near.toFixed(1)}°`];
      out.push({ selector, tag, blocking: true, turn: last.t.n, key: last.k, why });
      break;
    }
    if (useAt < 0) continue;
    if (failedInteraction.length) out.push({ selector, tag: 'Interaction', blocking: false, turn: failedInteraction[0]!.n, key: last.k, why: `${failedInteraction.length} failed attempt(s) before it worked` });
    const hunt = huntFor(run, selector), base = baseline?.get(selector);
    if (hunt && base) {
      const slowTurns = hunt.turns >= base.turns * SEARCH_OVER_BASELINE * pace.turns && hunt.turns >= base.turns + 3;
      const slowTime = hunt.seconds >= base.seconds * SEARCH_OVER_BASELINE * pace.seconds;
      if (slowTurns || slowTime) out.push({ selector, tag: 'Search cost', blocking: false, turn: turns[useAt]!.n, key: last.k, doubledTime: slowTime,
        why: `${hunt.turns} turns and ${hunt.seconds} s from reaching its page to using it; the baseline took ${base.turns} turns and ${base.seconds} s${pace.seconds > 1 ? `, and this persona is usually ${pace.seconds.toFixed(1)}× slower` : ''}` });
    } else if (hunt && hunt.turns > SEARCH_TURNS) {
      out.push({ selector, tag: 'Search cost', blocking: false, turn: turns[useAt]!.n, key: last.k, why: `${hunt.turns} turns from reaching its page to using it` });
    }
  }
  for (const t of turns.filter((x) => x.longOp)) {
    const op = t.longOp!, start = turns.find((x) => x.n === op.startedTurn);
    const shown = [...new Set(op.feedback)];
    const key = start?.keys?.find((k) => k.element === op.trigger);
    out.push({ selector: key?.selector ?? op.trigger ?? `page ${(start ?? t).url.split('?')[0]}`, tag: 'Long wait', blocking: false, turn: op.startedTurn,
      ...(key ? { key } : {}), events: shown, major: op.damage / Math.max(1, s.patienceBase ?? s.patienceMax) >= MAJOR_PATIENCE,
      why: `first visible response ${op.firstResponseSec === null ? 'none' : `${op.firstResponseSec.toFixed(1)} s`}, ${op.settledSec === null ? 'not finished when the persona moved on' : `finished at ${op.settledSec} s`}; shown: ${shown.join(', ')}` });
  }
  // Time drain doesn't count: no element causes it.
  const max = s.patienceBase ?? s.patienceMax;           // the profile's own Patience, not the goal's budget
  const friction = (t: TurnRecord) => (t.damage ?? []).filter((d) => d.event !== 'time' && d.points > 0);
  const spike = [...turns].map((t) => ({ t, lost: friction(t).reduce((n, d) => n + d.points, 0) })).sort((a, b) => b.lost - a.lost)[0];
  if (spike && max && spike.lost / max >= MAJOR_PATIENCE) {
    const t = spike.t;
    const key = t.keys?.find((k) => k.element === t.target);
    const events = [...new Set(friction(t).map((d) => d.event))];
    out.push({ selector: key?.selector ?? t.target ?? `page ${t.url.split('?')[0]}`, tag: 'Damage spike', blocking: false, major: true, turn: t.n, ...(key ? { key } : {}), events,
      why: `one turn cost ${spike.lost} of ${max} Patience: ${friction(t).map((d) => `${d.event.replace(/_/g, ' ')} ${d.points}${d.detail ? ` (${d.detail})` : ''}`).join(', ')}` });
  }
  return out;
}

export interface Finding {
  id: string;
  tag: Tag;
  tags: Partial<Record<Tag, number>>;
  severity: Severity;
  frequency: { affected: number; of: number };
  blocked: number;
  archetype: string;
  ability: string;
  goal: { id: string; prompt: string };
  selector: string;
  url: string;
  measured?: { fontPx: number; contrast: number; region: string; inFirstViewport: boolean; nearestFixationDeg: number; zone: string;
    audit?: { noticedFirstGlance: number; noticedWithin3s: number; readWithin3s: number; draws: number; on: string } };
  evidence: { run: string; turn: number; why: string; replay: string; screenshot?: string }[];
  direction: string;
  rerun: { task: Task; ability: string; archetype: string; jargon: string[]; seeds: string[] };
  recheck: string;
}

// A turn record keeps the URL at its end, so the start is the previous turn's.
function urlAtStart(run: PersonaRunRecord, n: number): string {
  return n <= 1 ? run.task.startUrl : run.personaTurns?.find((t) => t.n === n - 1)?.url ?? run.task.startUrl;
}

export function findingId(archetype: string, ability: string, goal: string, selector: string, kind = 'path'): string {
  return `f-${createHash('sha256').update([archetype, ability, goal, selector, ...(kind === 'path' ? [] : [kind])].join('|')).digest('hex').slice(0, 8)}`;
}

// Property terms, never a design.
const SPIKE_FIXES: Record<string, string> = {
  input_lost: 'keep what was typed and chosen when a field is rejected',
  error: 'prevent the error, or say how to fix it beside the field',
  dead_end: 'a next step on every page',
  wait: 'a response within 2 s, or visible progress',
  dead_click: 'a visible response to every click',
  focus_lost: 'focus kept on the control in use',
};

const isIcon = (t: string) => t.startsWith('icon:');
const termText = (t: string) => (isIcon(t) ? 'an icon with no visible text' : `"${t}"`);

function direction(tag: Tag, ability: string, k?: KeyState, events?: string[]): string {
  switch (tag) {
    case 'Perception: never fixated': return `within the first glance's reach on this page for ${ability}: where the first fixations land (see what reads first), or more salient than what draws them`;
    case 'Perception: missed': return `detectable and legible from the nearest fixation for ${ability}${k && low(k.contrast) ? `: contrast ≥ 4.5:1 (now ${k.contrast}:1)` : ''}${k && k.fontPx < 16 ? `${low(k.contrast) ? ', and' : ':'} text larger than ${k.fontPx} px` : ''}`;
    case 'Comprehension': {
      const words = (k?.misunderstood ?? []).filter((t) => !isIcon(t)), icon = (k?.misunderstood ?? []).some(isIcon);
      return [icon ? 'a visible text label beside the icon' : '', words.length || !icon ? `a label in the user's words, without the product's own terms${words.length ? ` (${words.map(termText).join(', ')})` : ''}` : '']
        .filter(Boolean).join('; ');
    }
    case 'Interaction': return 'a native control, with a target of at least 44 px';
    case 'Navigation: weak scent': return 'a label in the user\'s words for what they came to do';
    case 'Navigation: competing link': return 'labels distinct from each other, so the one that drew the persona away doesn\'t promise what this one does';
    case 'Navigation: competing heading': return 'a heading over this link in the user\'s words for the goal, and the heading that drew them away kept to what its group holds';
    case 'Navigation: other': return 'a label that matches the goal in the user\'s words, distinct from the links that drew the persona away';
    case 'Search cost': return `found sooner: higher in the reading order, or more salient, for ${ability}`;
    case 'Damage spike': return (events ?? []).map((e) => SPIKE_FIXES[e]).filter(Boolean).join('; ') || 'fewer setbacks on this step';
    case 'Long wait': return [!(events ?? []).includes('progress') ? 'show progress with a percentage while it works' : '',
      'a quick preview within 1 s', 'let people keep working while it finishes'].filter(Boolean).join('; ');
  }
}

const RANK: Record<Severity, number> = { critical: 0, major: 1, minor: 2 };

// Seeds stopping at different stages on the same element are one problem.
export function buildFindings(runs: PersonaRunRecord[]): Finding[] {
  const groups = new Map<string, { hits: { run: PersonaRunRecord; f: RunFinding }[] }>();
  const keyOf = (r: PersonaRunRecord) => [r.archetype, r.ability, r.task.id].join('|');
  const reached = new Map<string, Map<string, number>>();          // goal group → selector → runs that reached it
  const baselines = new Map<string, Baseline>();
  const baselineActions = new Map<string, number>();                 // archetype|goal → the baseline's median actions on success
  const median = (xs: number[]) => { const v = [...xs].sort((a, b) => a - b); return (v[(v.length - 1) >> 1]! + v[v.length >> 1]!) / 2; };
  for (const run of runs.filter((r) => r.ability === 'baseline' && r.summary?.outcome !== 'invalid')) {
    const k = `${run.archetype}|${run.task.id}`;
    if (baselines.has(k)) continue;
    const same = runs.filter((r) => r.ability === 'baseline' && `${r.archetype}|${r.task.id}` === k);
    const b: Baseline = new Map();
    for (const sel of run.task.keyElements ?? []) {
      const hunts = same.map((r) => huntFor(r, sel)).filter((h): h is { turns: number; seconds: number } => !!h);
      if (hunts.length) b.set(sel, { turns: median(hunts.map((h) => h.turns)), seconds: Number(median(hunts.map((h) => h.seconds)).toFixed(2)) });
    }
    baselines.set(k, b);
    const done = same.filter((r) => PASSED.has(r.summary?.outcome ?? ''));
    if (done.length) baselineActions.set(k, median(done.map((r) => r.summary!.actions)));
  }
  const paces = paceByAbility(runs, median);
  for (const run of runs) {
    if (run.summary?.outcome === 'invalid') continue;
    const g = keyOf(run);
    const r = reached.get(g) ?? new Map<string, number>();
    for (const sel of new Set((run.personaTurns ?? []).flatMap((t) => (t.keys ?? []).map((k) => k.selector)))) r.set(sel, (r.get(sel) ?? 0) + 1);
    reached.set(g, r);
    for (const f of runFindings(run, baselines.get(`${run.archetype}|${run.task.id}`), paceFor(paces, run.ability, `${run.archetype}|${run.task.id}`, median))) {
      const k = `${g}|${f.selector}|${f.tag === 'Damage spike' ? 'spike' : f.tag === 'Long wait' ? 'wait' : 'path'}`;
      const e = groups.get(k) ?? { hits: [] };
      e.hits.push({ run, f });
      groups.set(k, e);
    }
  }
  const findings: Finding[] = [];
  for (const [k, { hits }] of groups) {
    const [archetype, ability, goal, selector, kind] = k.split('|') as [string, string, string, string, string];
    const blocked = hits.filter((h) => h.f.blocking).length;
    const counted = blocked ? hits.filter((h) => h.f.blocking) : hits;
    const tags: Partial<Record<Tag, number>> = {};
    for (const h of counted) tags[h.f.tag] = (tags[h.f.tag] ?? 0) + 1;
    const tag = (Object.entries(tags) as [Tag, number][]).sort((a, b) => b[1] - a[1])[0]![0];
    const first = counted.find((h) => h.f.tag === tag)!;
    const patienceHit = hits.some(({ run }) => { const s = run.summary!; return (s.patienceMax - s.patienceLeft) / (s.patienceBase ?? s.patienceMax) >= MAJOR_PATIENCE; });
    const baseActions = baselineActions.get(`${archetype}|${goal}`);
    const extraActions = baseActions !== undefined && hits.some(({ run }) => run.summary!.actions >= baseActions + EXTRA_ACTIONS);
    const severity: Severity = blocked >= 2 ? 'critical' : blocked === 1 || patienceHit || extraActions || hits.some((h) => h.f.doubledTime || h.f.major) ? 'major' : 'minor';
    const all = runs.filter((r) => keyOf(r) === [archetype, ability, goal].join('|') && r.summary?.outcome !== 'invalid');
    const key = first.f.key;
    const id = findingId(archetype, ability, goal, selector, kind);
    findings.push({
      id, tag, tags, severity, blocked,
      frequency: { affected: new Set(hits.map((h) => h.run.id)).size, of: reached.get([archetype, ability, goal].join('|'))?.get(selector) ?? hits.length },
      archetype, ability, goal: { id: goal, prompt: first.run.task.prompt }, selector,
      url: urlAtStart(first.run, first.f.turn),
      ...(key ? { measured: { fontPx: key.fontPx, contrast: key.contrast, region: key.region, inFirstViewport: key.inFirstViewport, nearestFixationDeg: key.nearestFixationDeg, zone: key.zone } } : {}),
      evidence: hits.map(({ run, f }) => {
        const shot = run.personaTurns?.find((t) => t.n === f.turn)?.screenshot;
        return { run: run.id, turn: f.turn, why: f.why, replay: `${run.dir}/replay.html#turn-${f.turn}`, ...(shot ? { screenshot: `${run.dir}/${shot}` } : {}) };
      }),
      direction: direction(tag, ability, key, first.f.events),
      rerun: { task: first.run.task, ability, archetype: first.run.archetypePath ?? archetype, jargon: first.run.jargon ?? [],
        seeds: [...new Set(all.map((r) => r.seed).filter((x): x is string => !!x))] },
      recheck: `homunculus recheck ${id}`,
    });
  }
  return findings.sort((a, b) => RANK[a.severity] - RANK[b.severity]
    || b.frequency.affected / b.frequency.of - a.frequency.affected / a.frequency.of || b.frequency.affected - a.frequency.affected);
}

export interface SuccessFlag {
  run: string; kind: 'false_success' | 'lucky_success' | 'succeeded_without_noticing' | 'done_after_refusal';
  archetype: string; ability: string; goal: string; why: string; replay: string; at: string;
}

export function successFlags(runs: PersonaRunRecord[]): SuccessFlag[] {
  const out: SuccessFlag[] = [];
  for (const run of runs) {
    const s = run.summary, turns = run.personaTurns ?? [];
    if (!s || s.outcome === 'invalid' || s.outcome === null) continue;
    const base = { run: run.id, archetype: run.archetype, ability: run.ability, goal: run.task.id, at: run.created };
    const last = turns.at(-1)?.n ?? 0;
    if (s.outcome === 'false_success') {
      out.push({ ...base, kind: 'false_success', why: `said done on turn ${last}; the check never passed`, replay: `${run.dir}/replay.html#turn-${last}` });
    } else if (PASSED.has(s.outcome)) {
      const elements = new Map((turns.flatMap((t) => t.keys ?? [])).map((k) => [k.element, k.selector]));
      const unsure = turns.filter((t) => t.target && elements.has(t.target) && used(t, t.target) && t.turn.confidence < LUCKY_CONFIDENCE);
      if (unsure.length) out.push({ ...base, kind: 'lucky_success', replay: `${run.dir}/replay.html#turn-${unsure[0]!.n}`,
        why: unsure.map((t) => `used ${elements.get(t.target!)} on turn ${t.n} at confidence ${t.turn.confidence}`).join('; ') });
    }
    // Persistence mode refuses give_up; a persona that then says done may be saying it to get out.
    const refused = turns.findIndex((t) => /^give up refused/.test(t.resolved));
    const done = turns.findLastIndex((t) => t.turn.action.type === 'done');
    if (refused >= 0 && done > refused && s.outcome !== 'false_success') {
      out.push({ ...base, kind: 'done_after_refusal', replay: `${run.dir}/replay.html#turn-${turns[done]!.n}`,
        why: `said done on turn ${turns[done]!.n} after give up was refused on turn ${turns[refused]!.n}; the check ${PASSED.has(s.outcome) ? 'passed' : 'did not pass'}` });
    }
    if (s.succeededWithoutNoticing) out.push({ ...base, kind: 'succeeded_without_noticing', why: `the check passed, and the run ended ${s.outcome.replace(/_/g, ' ')}`, replay: `${run.dir}/replay.html` });
  }
  return out;
}

export function reviewQueue(flags: SuccessFlag[], triaged: Set<string>): SuccessFlag[] {
  return flags.filter((f) => (f.kind === 'false_success' || f.kind === 'done_after_refusal') && !triaged.has(f.run)).sort((a, b) => b.at.localeCompare(a.at)).slice(0, FALSE_SUCCESS_REVIEW);
}

// The pace for one goal is the median over the profile's other goals, so a slow hunt never excuses itself.
export function paceByAbility(runs: PersonaRunRecord[], median: (xs: number[]) => number): Map<string, Map<string, Pace>> {
  const done = runs.filter((r) => PASSED.has(r.summary?.outcome ?? ''));
  const key = (r: PersonaRunRecord) => `${r.archetype}|${r.task.id}`;
  const of = (ability: string, k: string) => done.filter((r) => r.ability === ability && key(r) === k);
  const out = new Map<string, Map<string, Pace>>();
  for (const ability of new Set(done.map((r) => r.ability).filter((a) => a !== 'baseline'))) {
    const goals = new Map<string, Pace>();
    for (const k of new Set(done.filter((r) => r.ability === ability).map(key))) {
      const mine = of(ability, k), b = of('baseline', k);
      if (!b.length) continue;
      goals.set(k, { turns: median(mine.map((r) => r.summary!.actions)) / Math.max(1, median(b.map((r) => r.summary!.actions))),
        seconds: median(mine.map((r) => r.summary!.seconds)) / Math.max(0.1, median(b.map((r) => r.summary!.seconds))) });
    }
    out.set(ability, goals);
  }
  return out;
}

export function paceFor(paces: Map<string, Map<string, Pace>>, ability: string, goal: string, median: (xs: number[]) => number): Pace {
  const others = [...(paces.get(ability) ?? new Map<string, Pace>()).entries()].filter(([k]) => k !== goal).map(([, p]) => p);
  return others.length ? { turns: Math.max(1, median(others.map((p) => p.turns))), seconds: Math.max(1, median(others.map((p) => p.seconds))) } : { turns: 1, seconds: 1 };
}
