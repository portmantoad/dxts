// The brief, for whoever fixes the app: findings grouped by the control they are about and ranked, where in the source,
// and how to check a fix.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { PersonaRunRecord } from '../runners/runs.ts';
import type { Finding, Severity, SuccessFlag } from './findings.ts';
import { passed } from './findings.ts';

const SEVERITY_RANK: Record<Severity, number> = { critical: 0, major: 1, minor: 2 };
const PASSED = new Set(['success', 'partial_success']);
export const BRIEF_ITEMS = 12;

export interface BriefInput {
  project: string;
  runs: PersonaRunRecord[];
  findings: Finding[];
  flags: SuccessFlag[];
  unsupported?: { id: string; prompt: string }[];
  code?: { dir: string; files: { path: string; text: string }[] };
  rerun?: string;
}

function labelOf(runs: PersonaRunRecord[], selector: string): string | undefined {
  for (const run of runs) for (const t of run.personaTurns ?? []) {
    const k = (t.keys ?? []).find((x) => x.selector === selector && x.mark !== undefined && x.legible >= x.words && x.words > 0);
    const line = k && t.shown.split('\n').find((l) => l.trim().startsWith(`[${k.mark}] `));
    const m = line && /"([^"…]+)"/.exec(line);
    if (m) return m[1];
  }
  return undefined;
}

export function sourceHits(files: { path: string; text: string }[], selector: string, label?: string): string[] {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const classes = [...selector.matchAll(/\.([A-Za-z][\w-]*)/g)].map((m) => m[1]!), ids = [...selector.matchAll(/#([A-Za-z][\w-]*)/g)].map((m) => m[1]!);
  const texts = [...selector.matchAll(/:text-is\("([^"]+)"\)/g)].map((m) => m[1]!).concat(label ? [label] : []);
  const specific = [
    ...texts.map((t) => new RegExp(`[>"'\`]\\s*${esc(t)}\\s*([<"'\`]|$)`)),
    ...ids.filter((i) => i !== 'root').map((i) => new RegExp(`id=["'{\`]${esc(i)}\\b|#${esc(i)}\\b`)),
  ];
  // The rarest classes say most about which control it is ("bypass", not "btn").
  const classRe = (c: string) => new RegExp(`(className|class)=[^>]*\\b${esc(c)}\\b|\\.${esc(c)}\\b`);
  const uses = (c: string) => files.reduce((n, f) => n + f.text.split('\n').filter((l) => classRe(c).test(l)).length, 0);
  const general = [...new Set(classes)].map((c) => ({ c, n: uses(c) })).filter((x) => x.n > 0 && x.n <= 8).sort((a, b) => a.n - b.n).slice(0, 2).map((x) => classRe(x.c));
  const hits: { at: string; style: boolean; p: number }[] = [];
  const search = (patterns: RegExp[]) => patterns.forEach((re, p) => {
    for (const f of files) f.text.split('\n').forEach((line, i) => { if (re.test(line)) hits.push({ at: `${f.path}:${i + 1}`, style: /\.(css|scss|less)$/.test(f.path), p }); });
  });
  search(specific);
  if (!hits.length) search(general);
  const seen = new Set<string>();
  return hits.sort((a, b) => Number(a.style) - Number(b.style) || a.p - b.p).map((h) => h.at).filter((a) => !seen.has(a) && seen.add(a)).slice(0, 3);
}

export async function readSource(dir: string): Promise<{ path: string; text: string }[]> {
  const out: { path: string; text: string }[] = [];
  async function walk(d: string): Promise<void> {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (/^(node_modules|\.git|dist|build|runs|out)$/.test(e.name)) continue;
      if (e.isDirectory()) await walk(p);
      else if (/\.(tsx?|jsx?|vue|svelte|html?|css|scss)$/.test(e.name) && (await stat(p)).size < 300_000) out.push({ path: relative(dir, p), text: await readFile(p, 'utf8') });
    }
  }
  await walk(dir);
  return out;
}

interface Group {
  selector: string; label?: string; findings: Finding[]; severity: Severity; blocked: number; affected: number;
  goals: string[]; abilities: string[]; covered: string[];
}

function groups(input: BriefInput): Group[] {
  const by = new Map<string, Finding[]>();
  for (const f of input.findings.filter((x) => x.tag !== 'Long wait')) by.set(f.selector, [...(by.get(f.selector) ?? []), f]);
  const covered = new Map<string, Set<string>>();
  for (const run of input.runs) for (const t of run.personaTurns ?? []) {
    const m = /could not click it: covered by (.+)$/.exec(t.resolved) ?? /: covered by (.+?), so the (?:click|tap) went to that$/.exec(t.resolved);
    if (!m || !t.target) continue;
    // Findings name a key control as the goal does; turns record the element it resolved to.
    const names = [t.target, ...(t.keys ?? []).filter((k) => k.element === t.target).map((k) => k.selector)];
    for (const n of names) covered.set(n, (covered.get(n) ?? new Set()).add(`${m[1]} (${run.ability})`));
  }
  return [...by].map(([selector, fs]) => ({
    selector, findings: fs, label: labelOf(input.runs, selector),
    severity: fs.map((f) => f.severity).sort((a, b) => SEVERITY_RANK[a] - SEVERITY_RANK[b])[0]!,
    blocked: fs.reduce((n, f) => n + f.blocked, 0), affected: fs.reduce((n, f) => n + f.frequency.affected, 0),
    goals: [...new Set(fs.map((f) => f.goal.id))], abilities: [...new Set(fs.map((f) => f.ability))],
    covered: [...(covered.get(selector) ?? [])],
  })).sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.blocked - a.blocked || b.affected - a.affected);
}

const name = (g: Group) => (g.label ? `"${g.label}"` : g.selector.startsWith('page ') ? g.selector : `\`${g.selector}\``);

export function buildBrief(input: BriefInput): string {
  const runs = input.runs.filter((r) => r.summary);
  const goals = [...new Set(runs.map((r) => r.task.id))], abilities = [...new Set(runs.map((r) => r.ability))];
  const silent = (goal: string, ability: string) => input.flags.filter((f) => f.kind === 'succeeded_without_noticing' && f.goal === goal && f.ability === ability).length;
  const L: string[] = [];
  L.push(`# ${input.project}: usability handoff`, '');
  L.push(`From homunculus, ${new Date().toISOString().slice(0, 10)}: ${runs.length} synthetic runs, ${goals.length} goals, profiles ${abilities.join(', ')}. ` +
    'Synthetic browser findings under stated limits; not user statements or population estimates.', '');
  L.push('**How to read it.** Each item is one control, with every goal and profile that struggled with it. *Measured* facts ' +
    '(size, contrast, position, what covered a click, time to finish) come from the page itself. *From the persona model* means ' +
    'the simulated eye and Patience: whether it looked close enough to read, whether it understood, when it gave up. ' +
    'Treat those as directions to check, and watch a linked replay before a large change.', '');

  L.push('## Results', '', `| Goal | ${abilities.join(' | ')} |`, `|---|${abilities.map(() => '---').join('|')}|`);
  for (const g of goals) {
    L.push(`| ${g} | ${abilities.map((a) => {
      const rs = runs.filter((r) => r.task.id === g && r.ability === a);
      const s = silent(g, a), strict = rs.filter((r) => PASSED.has(r.summary!.outcome ?? '')).length;
      if (rs[0]?.task.openEnded) { const n = rs.filter(passed).length; return rs.length ? `${n}/${rs.length}${n !== strict ? ` (strict ${strict})` : ''}` : '—'; }
      return rs.length ? `${strict}/${rs.length}${s ? ` +${s}?` : ''}` : '—';
    }).join(' | ')} |`);
  }
  L.push('', '"+n?": runs that reached the goal without the persona noticing. The change worked; the page didn\'t show it.' +
    (runs.some((r) => r.task.openEnded) ? ' On an open-ended goal a run that reached its check counts as a success; "strict" counts only the runs whose persona said it was done.' : ''), '');
  // A goal is decided only when its seeds agree: with one seed, a goal swings between rounds on chance.
  const split = goals.flatMap((g) => abilities.flatMap((a) => {
    const rs = runs.filter((r) => r.task.id === g && r.ability === a), n = rs.filter(passed).length;
    return n > 0 && n < rs.length ? [`${g} (${a}, ${n}/${rs.length})`] : [];
  }));
  if (split.length) L.push(`**Not decided:** the seeds split on ${split.join(', ')}. Chance, until more seeds agree.`, '');

  const gs = groups(input);
  L.push('## Findings, most important first', '');
  gs.slice(0, BRIEF_ITEMS).forEach((g, i) => {
    const f0 = g.findings.find((f) => f.measured) ?? g.findings[0]!;
    L.push(`### ${i + 1}. ${name(g)} (${g.severity}${g.blocked ? `; kept the persona from the goal in ${g.blocked} runs` : ''})`, '');
    L.push(`- **Goals:** ${g.goals.join(', ')}. **Profiles:** ${g.abilities.join(', ')}.`);
    if (f0.measured) L.push(`- **Measured:** ${f0.measured.fontPx} px text, ${Number.isFinite(f0.measured.contrast) ? `contrast ${f0.measured.contrast}:1` : 'contrast not measured (never on screen)'}, ${f0.measured.region}${f0.measured.inFirstViewport ? '' : ', below the first screen'}.`);
    for (const c of g.covered) L.push(`- **Measured:** a click on it landed on something else: covered by ${c}.`);
    L.push('- **What happened:**');
    for (const f of g.findings.slice(0, 6)) L.push(`  - ${f.tag}, ${f.ability} on ${f.goal.id}, ${f.frequency.affected} of ${f.frequency.of}: ${f.evidence[0]?.why ?? ''} ([replay](${f.evidence[0]?.replay ?? ''}))`);
    if (g.findings.length > 6) L.push(`  - and ${g.findings.length - 6} more.`);
    const where = input.code ? sourceHits(input.code.files, g.selector, g.label) : [];
    if (where.length) L.push(`- **Where:** ${where.map((w) => `\`${w}\``).join(', ')} (searched by its classes and label; check it is the right one).`);
    const dirs = new Map<string, Set<string>>();
    for (const f of g.findings) { const d = f.direction.replace(` for ${f.ability}`, ''); dirs.set(d, (dirs.get(d) ?? new Set()).add(f.ability)); }
    L.push('- **Directions:**');
    for (const [d, who] of dirs) L.push(`  - ${d} (${[...who].join(', ')})`);
    const sugg = g.findings.flatMap((f) => (f as Finding & { suggestions?: { change: string; known: string }[] }).suggestions ?? []);
    if (sugg.length) L.push(`- **Suggested changes:** ${[...new Set(sugg.map((s) => `${s.change} (${s.known})`))].slice(0, 4).join('; ')}.`);
    L.push(`- **Done when:** ${g.goals.map((goal) => `${goal} passes for ${[...new Set(g.findings.filter((f) => f.goal.id === goal).map((f) => f.ability))].join(', ')}`).join('; ')}. ` +
      `Recheck: ${g.findings.slice(0, 3).map((f) => `\`homunc recheck ${f.id}\``).join(', ')}.`, '');
  });
  if (gs.length > BRIEF_ITEMS) {
    L.push('**Also found** (one line each):', '');
    for (const g of gs.slice(BRIEF_ITEMS)) L.push(`- ${name(g)}: ${g.severity}, ${[...new Set(g.findings.map((f) => f.tag))].join(', ')}; ${g.goals.join(', ')} (${g.abilities.join(', ')}).`);
    L.push('');
  }

  const waits = runs.flatMap((r) => (r.personaTurns ?? []).filter((t) => t.longOp).map((t) => ({ r, op: t.longOp! })));
  if (waits.length) {
    L.push('## Waits', '', 'Measured: how long operations took after the click, and what the page showed meanwhile.', '');
    const byGoal = new Map<string, typeof waits>();
    for (const w of waits) byGoal.set(w.r.task.id, [...(byGoal.get(w.r.task.id) ?? []), w]);
    for (const [goal, ws] of byGoal) {
      const done = ws.map((w) => w.op.settledSec).filter((x): x is number => x !== null).sort((a, b) => a - b);
      const shown = [...new Set(ws.flatMap((w) => w.op.feedback).filter((k) => k !== 'none'))];
      const charged = ws.reduce((n, w) => n + w.op.damage, 0);
      L.push(`- ${goal}: ${ws.length} waits${done.length ? `, finished in ${done[0]}–${done.at(-1)} s` : ''}${done.length < ws.length ? ` (${ws.length - done.length} not finished when the persona moved on)` : ''}; shown: ${shown.join(', ') || 'nothing'}; frustration charged: ${charged} points.`);
    }
    L.push('');
  }

  const open = new Set(runs.filter((r) => r.task.openEnded).map((r) => r.task.id));
  const kept = input.flags.filter((f) => f.kind === 'succeeded_without_noticing' && open.has(f.goal));
  if (kept.length) {
    L.push('## Reached, and kept going', '', 'Open-ended goals: the check passed and the persona carried on, as people do in a tool with no "done" moment. Counted as successes above.', '');
    for (const goal of [...new Set(kept.map((f) => f.goal))]) L.push(`- ${goal}: ${kept.filter((f) => f.goal === goal).length} runs.`);
    L.push('');
  }
  const noticed = input.flags.filter((f) => f.kind === 'succeeded_without_noticing' && !open.has(f.goal));
  if (noticed.length) {
    L.push('## Worked, but the persona couldn\'t tell', '', 'The success check passed, then the persona kept looking or gave up: the page didn\'t show the change plainly enough.', '');
    for (const goal of [...new Set(noticed.map((f) => f.goal))]) {
      const fs = noticed.filter((f) => f.goal === goal);
      L.push(`- ${goal}: ${fs.length} runs (${[...new Set(fs.map((f) => f.ability))].join(', ')}). ${fs[0]!.why} ([replay](${fs[0]!.replay}))`);
    }
    L.push('');
  }

  const focus = runs.flatMap((r) => r.summary!.damage.filter((d) => d.event === 'focus_lost').map((d) => ({ r, d })));
  if (focus.length) {
    L.push('## Keyboard focus lost', '', `${focus.length} times in ${new Set(focus.map((x) => x.r.id)).size} runs, focus went somewhere the persona couldn't see:`, '');
    for (const [detail, n] of Object.entries(focus.reduce<Record<string, number>>((a, x) => ({ ...a, [x.d.detail.replace(/ #\S.*?(?=:)/, '')]: (a[x.d.detail.replace(/ #\S.*?(?=:)/, '')] ?? 0) + 1 }), {}))) L.push(`- ${detail} (${n}×)`);
    L.push('');
  }

  if (input.unsupported?.length) {
    L.push('## Goals a newcomer might bring that nothing seemed to serve', '', 'From `init`\'s description pass. Either the feature is missing, or it is there under words a newcomer wouldn\'t connect.', '');
    for (const u of input.unsupported) L.push(`- ${u.prompt} (\`${u.id}\`)`);
    L.push('');
  }

  L.push('## Checking a fix', '');
  L.push('- One finding: `homunc recheck <finding id>` reruns its goal and profile on the old seeds plus three new ones.');
  if (input.rerun) L.push(`- One goal, every profile: \`${input.rerun}\`.`);
  L.push(`- Goal ids: ${goals.map((g) => `\`${g}\``).join(', ')}.`, '');
  return L.join('\n');
}
