// Suggested changes for each finding, candidate ways to meet its direction.
// Measured (the what-if Audit counted the gain), untested (model-drafted, unproven until a recheck) or standard
// (established practice, not measured here).
import { z } from 'zod';
import type { Complete } from '@dxts/core/runners/complete.ts';
import type { RunStore, PersonaRunRecord } from '../runners/runs.ts';
import type { Finding } from './findings.ts';

export interface Suggestion {
  change: string;
  kind: 'measured' | 'untested' | 'standard';
  gain?: { from: number; to: number; of: number; measure: string };
  check: string;
}

const STANDARD: Partial<Record<Finding['tag'], string[]>> = {
  'Long wait': ['show progress with a percentage while it works', 'show a quick low-quality preview within 1 s', 'let people keep working while it finishes'],
  'Navigation: competing link': ['move this link ahead of the one that drew them away, where a skimmer reads it first',
    'relabel the link that drew them away so it doesn\'t promise this goal'],
  'Navigation: competing heading': ['put this link under a heading in the words people use for the goal',
    'relabel the heading that drew them in so it names only what its group holds, or move this link into that group'],
  Interaction: ['use a native <button> or <a> for it, so mouse, keyboard and touch all work', 'make the target at least 44 × 44 px'],
};
const SPIKE: Record<string, string> = {
  input_lost: 'keep every field as typed when one is rejected, and mark only the rejected one',
  error: 'say what to fix beside the field, in the user\'s words',
  dead_end: 'give every page a next step back towards the goal',
  wait: 'answer within 2 s, or show progress',
  dead_click: 'make everything that looks clickable respond to a click',
  focus_lost: 'keep focus on the control in use after it acts',
};

const Wording = z.object({
  labels: z.array(z.object({
    label: z.string().describe('the new label, at most four words'),
    why: z.string().describe('one sentence: why this person would recognise it as the way to their goal'),
  })).min(1).max(3),
});

async function wording(f: Finding, run: PersonaRunRecord | null, complete: Complete): Promise<Suggestion[]> {
  const turn = run?.personaTurns?.find((t) => t.n === f.evidence[0]?.turn);
  const current = /"([^"]+)"/.exec(f.evidence[0]?.why ?? '')?.[1] ?? f.selector;
  const { value } = await complete({
    system: 'You suggest replacement wording for one control in a web app, for a usability report. Plain, short, in everyday words. You do not redesign anything else.',
    user: [
      `The person's goal: ${f.goal.prompt.trim()}`,
      `The control is labelled: ${current}`,
      `What happened: ${f.evidence[0]?.why ?? ''}`,
      turn ? `What they said at the time: "${turn.turn.remark}"` : '',
      'Suggest up to three labels that this person would recognise as the way to their goal.',
    ].filter(Boolean).join('\n'),
    schema: Wording,
  });
  return value.labels.map((l) => ({ change: `relabel it “${l.label}”: ${l.why}`, kind: 'untested' as const, check: f.recheck }));
}

// `complete` is only used for wording, and only if given.
export async function suggestFor(f: Finding, store: RunStore, opts: { complete?: Complete; localUrl: (u: string) => string; loadRun: (id: string) => Promise<PersonaRunRecord | null> }): Promise<Suggestion[]> {
  const out: Suggestion[] = [];
  const visual = ['Perception: never fixated', 'Perception: missed', 'Search cost', 'Comprehension', 'Navigation: weak scent', 'Navigation: competing link', 'Navigation: competing heading', 'Navigation: other'].includes(f.tag);
  if (visual && !f.selector.startsWith('page ')) {
    const w = await store.whatIf(opts.localUrl(f.url), f.ability, f.selector).catch(() => null);
    const base = w?.outcomes.find((o) => o.change === 'baseline');
    const words = f.tag === 'Comprehension' || f.tag.startsWith('Navigation');
    for (const o of (w?.outcomes ?? []).filter((x) => x.change !== 'baseline' && x.gain > 0 && (words ? x.change.includes('plain-label') : !x.change.includes('plain-label'))).slice(0, 3)) {
      out.push({ change: o.label, kind: 'measured', gain: { from: base?.understood ?? 0, to: o.understood, of: w!.draws, measure: 'noticed in the first glance and understood' }, check: f.recheck });
    }
  }
  if (opts.complete && (f.tag === 'Comprehension' || f.tag.startsWith('Navigation'))) {
    const run = await opts.loadRun(f.evidence[0]?.run ?? '').catch(() => null);
    out.push(...(await wording(f, run, opts.complete).catch(() => [])));
  }
  for (const s of STANDARD[f.tag] ?? []) out.push({ change: s, kind: 'standard', check: f.recheck });
  if (f.tag === 'Damage spike') {
    const events = /: (.*)$/.exec(f.evidence[0]?.why ?? '')?.[1] ?? '';
    for (const [e, s] of Object.entries(SPIKE)) if (events.includes(e.replace(/_/g, ' '))) out.push({ change: s, kind: 'standard', check: f.recheck });
  }
  return out.slice(0, 4);
}

// Findings on a fixture's fixed twin are calibration (false alarms by construction), not improvements.
export const forImprovement = (f: Finding) => !/^fixture-.+-fixed$/.test(f.goal.id);

export function improvementsMarkdown(all: (Finding & { suggestions?: Suggestion[] })[]): string {
  const findings = all.filter(forImprovement);
  const lines = ['# Suggested improvements', '',
    'Synthetic browser findings under stated limits; not user statements. Each finding gives the direction a fix must',
    'take, then candidate changes: **measured** ones were tried on the page by the Audit, **untested** ones were drafted',
    'by a model, **standard** ones are established practice. Pick one, make it, then run the recheck.', ''];
  findings.forEach((f, i) => {
    lines.push(`## ${i + 1}. ${f.severity}: ${f.tag}, ${f.selector}`, '',
      `${f.ability} · ${f.goal.id} · ${f.frequency.affected} of ${f.frequency.of} runs that reached it. ${f.evidence[0]?.why ?? ''}`, '',
      `**Direction:** ${f.direction}`, '');
    for (const s of f.suggestions ?? []) {
      lines.push(`- *${s.kind}:* ${s.change}${s.gain ? ` (${s.gain.measure}: ${s.gain.from} → ${s.gain.to} of ${s.gain.of})` : ''}`);
    }
    if (f.suggestions?.length) lines.push('');
    lines.push(`Check: \`${f.recheck}\`. Evidence: ${f.evidence[0]?.replay ?? ''}`, '');
  });
  return lines.join('\n');
}
