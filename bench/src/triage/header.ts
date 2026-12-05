// The report header and the grid, from saved run records and calibration results; a measure with no data is printed as
// not measured, with why.
import type { PersonaRunRecord } from '@dxts/homunc/runners/runs.ts';
import { keyReadBeforeUse, PASSED, scoreFixtures, type FixtureRow } from '../fixtures/fixtures-run.ts';
import type { Variant } from '@dxts/core/fixtures.ts';

export interface MutationResults {
  mutations: { id: string; caught: boolean; how: string }[];
  nulls: { id: string; moved: boolean }[];
}

export interface Measure { name: string; value: string; standsFor: string }

const median = (xs: number[]) => { const v = [...xs].sort((a, b) => a - b); return v.length ? (v[(v.length - 1) >> 1]! + v[v.length >> 1]!) / 2 : NaN; };
const pct = (x: number) => (Number.isNaN(x) ? 'not measured' : `${Math.round(x * 100)} %`);

// Older records count `done` after the check passed as a false success; it is a success. Outcomes are decided only at
// done, so the rescoring is exact.
export function outcomeNow(r: PersonaRunRecord): string {
  const s = r.summary!;
  return s.outcome === 'false_success' && s.succeededWithoutNoticing ? 'success' : s.outcome ?? 'unfinished';
}

export function fixtureRows(records: PersonaRunRecord[]): FixtureRow[] {
  const latest = new Map<string, PersonaRunRecord>();
  for (const r of records) {
    const m = r.seed?.match(/^fixtures\/([\w-]+)\/(broken|fixed)\/([\w-]+)\/(\d+)$/);
    if (!m || !r.summary || r.mutation || r.patience || r.tag || !r.task.startUrl.includes(`/${m[2]}.html`)) continue;
    const k = m.slice(1).join('/');
    if (!latest.has(k) || latest.get(k)!.created < r.created) latest.set(k, r);
  }
  return [...latest.entries()].map(([k, r]) => {
    const [fixture, variant, ability, seed] = k.split('/') as [string, Variant, string, string];
    const s = r.summary!;
    return { fixture, variant, ability, seed: Number(seed), run: r.id, outcome: outcomeNow(r), actions: s.actions, seconds: s.seconds,
      patienceLeft: s.patienceLeft, patienceMax: s.patienceMax, looks: s.looks, leakingTurns: s.leakingTurns ?? 0, models: r.models ?? [],
      ...(variant === 'fixed' ? { keyRead: keyReadBeforeUse(r) ?? true } : {}) };
  });
}

export interface AttentionResults { test: number; hand: Record<string, { model: { nss: number; auc: number }; centre: { nss: number; auc: number } }>; fitted?: AttentionResults['hand'] }

export function header(o: { rows: FixtureRow[]; mutations?: MutationResults; reviewPairs?: { fixture: string; overall: string }[];
  attention?: AttentionResults; triage?: { real: number; reviewed: number } }): Measure[] {
  const score = scoreFixtures(o.rows);
  const fixedTwins = score.fixtures.flatMap((f) => f.profiles.filter((p) => p.fixedSeeds && p.eligible).map((p) => !p.fixedPasses));
  const baselineTwins: boolean[] = [];
  for (const f of new Set(o.rows.map((r) => r.fixture))) for (const v of ['broken', 'fixed']) {
    const b = o.rows.filter((r) => r.ability === 'baseline' && r.fixture === f && r.variant === v && r.outcome !== 'invalid' && r.outcome !== 'error');
    if (b.length) baselineTwins.push(b.filter((r) => !PASSED.has(r.outcome)).length * 2 >= b.length);
  }
  const nulls = o.mutations?.nulls.map((n) => n.moved) ?? [];
  const alarms = [...fixedTwins, ...baselineTwins, ...nulls];
  const recall = Object.entries(score.recall).map(([a, r]) => `${a} ${pct(r)}`).join(', ');
  const bite = Object.entries(score.limitBite).map(([a, l]) => (l ? `${a} ${l.actions.toFixed(1)}× actions, ${l.seconds.toFixed(1)}× time` : `${a}: no successful pair`)).join('; ');
  const m = o.mutations?.mutations ?? [];
  const consistent = (o.reviewPairs ?? []).filter((p) => p.overall === 'A').length;
  return [
    { name: 'Fixture recall', value: recall || 'not measured', standsFor: 'thoroughness on known patterns' },
    { name: 'Mutation score', value: m.length ? `${m.filter((x) => x.caught).length} of ${m.length} (Audit only, for now)` : 'not measured', standsFor: 'thoroughness on your own app' },
    { name: 'False-alarm rate', value: alarms.length ? `${pct(alarms.filter(Boolean).length / alarms.length)} (${alarms.filter(Boolean).length} of ${alarms.length}: fixed twins, baseline twins, null mutants)` : 'not measured', standsFor: 'the inverse of validity' },
    { name: 'Attention fit', value: attentionText(o.attention), standsFor: 'human-likeness of where it looks' },
    { name: 'Triage precision', value: o.triage?.reviewed ? `${pct(o.triage.real / o.triage.reviewed)} (${o.triage.real} of ${o.triage.reviewed} findings marked real)` : 'not measured: no findings triaged yet', standsFor: 'validity, by your judgment' },
    { name: 'Limit bite', value: bite || 'not measured', standsFor: 'whether the limits do anything' },
    { name: 'Review consistency', value: o.reviewPairs?.length ? `${consistent} of ${o.reviewPairs.length} design pairs prefer the fixed twin in both orders` : 'not measured', standsFor: 'whether the review can be trusted inside a loop' },
  ];
}

// NSS and AUC at 3 s on the held-out UEyes web pages, beside the centre-bias baseline.
function attentionText(a?: AttentionResults): string {
  if (!a) return 'not measured: run homunculus calibrate attention (the data is in calibration/ueyes/)';
  const at = a.fitted ?? a.hand, d = at['3s'] ?? Object.values(at)[0]!;
  return `NSS ${d.model.nss}, AUC ${d.model.auc} at 3 s on ${a.test} held-out web pages (${a.fitted ? 'fitted' : 'hand'} weights); centre bias NSS ${d.centre.nss}, AUC ${d.centre.auc}`;
}

export interface GridCell { runs: number; successes: number; medianActions: number; medianSeconds: number; medianPatienceLost: number }

export function grid(records: PersonaRunRecord[]): { rows: string[]; goals: string[]; cells: Map<string, GridCell> } {
  const latest = new Map<string, PersonaRunRecord>();
  for (const r of records.filter((x) => x.summary && !x.mutation && !x.patience && !x.tag && x.summary.outcome !== 'invalid')) {
    const k = `${r.archetype}|${r.ability}|${r.task.id}|${r.task.startUrl}|${r.seed}`;
    if (!latest.has(k) || latest.get(k)!.created < r.created) latest.set(k, r);
  }
  const plain = [...latest.values()];
  const rowOf = (r: PersonaRunRecord) => `${r.archetype} · ${r.ability}`;
  const rows = [...new Set(plain.map(rowOf))].sort(), goals = [...new Set(plain.map((r) => r.task.id))].sort();
  const cells = new Map<string, GridCell>();
  for (const row of rows) for (const goal of goals) {
    const rs = plain.filter((r) => rowOf(r) === row && r.task.id === goal);
    if (!rs.length) continue;
    cells.set(`${row}|${goal}`, { runs: rs.length, successes: rs.filter((r) => PASSED.has(outcomeNow(r))).length,
      medianActions: median(rs.map((r) => r.summary!.actions)), medianSeconds: Number(median(rs.map((r) => r.summary!.seconds)).toFixed(1)),
      medianPatienceLost: median(rs.map((r) => r.summary!.patienceMax - r.summary!.patienceLeft)) });
  }
  return { rows, goals, cells };
}

export function reportMarkdown(measures: Measure[], g: ReturnType<typeof grid>): string {
  const lines = ['# homunculus report', '', '*Synthetic browser findings under stated limits; not user statements or population estimates.*', '',
    '| Measure | Value | Stands in for |', '|---|---|---|', ...measures.map((m) => `| ${m.name} | ${m.value} | ${m.standsFor} |`), '',
    '## Grid', '', 'Each cell: successes of runs · median actions · median simulated seconds · median Patience lost.', '',
    `| | ${g.goals.join(' | ')} |`, `|---|${g.goals.map(() => '---').join('|')}|`];
  for (const row of g.rows) {
    lines.push(`| ${row} | ${g.goals.map((goal) => { const c = g.cells.get(`${row}|${goal}`); return c ? `${c.successes}/${c.runs} · ${c.medianActions} · ${c.medianSeconds} s · ${c.medianPatienceLost}` : ''; }).join(' | ')} |`);
  }
  return lines.join('\n') + '\n';
}
