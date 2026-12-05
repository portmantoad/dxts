import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { buildFindings, EXTRA_ACTIONS, FALSE_SUCCESS_REVIEW, paceByAbility, paceFor, reviewQueue, runFindings, successFlags } from '@dxts/homunc/report/findings.ts';
import { logTriage, readTriage, triagePrecision } from '@dxts/core/triage.ts';
import { header } from '../src/triage/header.ts';
import { DETECTION, detectionEffects } from '@dxts/perceive/perceive/perceive.ts';
import type { PersonaRunRecord } from '@dxts/homunc/runners/runs.ts';
import type { PerceivedElement } from '@dxts/perceive/perceive/extract.ts';

const KEY = { selector: '#go', element: 'e1', legible: 1, zone: 'legible', misunderstood: [], nearestFixationDeg: 0, fontPx: 16, contrast: 7, region: 'main', inFirstViewport: true };

function record(o: { id: string; ability?: string; outcome: string; actions?: number; confidences?: number[]; created?: string; silently?: boolean; useKey?: boolean }): PersonaRunRecord {
  const confidences = o.confidences ?? [0.9];
  const turns = confidences.map((confidence, i) => ({
    n: i + 1, url: 'http://127.0.0.1:1/fixtures/x/broken.html', clockAtEnd: (i + 1) * 3,
    target: o.useKey === false ? 'e9' : i === confidences.length - 1 ? 'e1' : 'e2', resolved: 'clicked',
    turn: { action: { type: 'click' }, confidence }, keys: [KEY], damage: [],
  }));
  return {
    id: o.id, kind: 'persona', status: 'done', created: o.created ?? '2026-10-13T20:00:00Z', turns: [], dir: `runs/${o.id}`,
    archetype: 'returning-customer', ability: o.ability ?? 'marguerite',
    task: { id: 'goal', prompt: 'Do the thing.', startUrl: '/fixtures/x/broken.html', keyElements: ['#go'], success: { url: 'done' } },
    personaTurns: turns,
    summary: { outcome: o.outcome, actions: o.actions ?? confidences.length, patienceMax: 15, patienceLeft: 14, patienceBase: 10, succeededWithoutNoticing: !!o.silently },
  } as unknown as PersonaRunRecord;
}

it('a success that used a key element below 0.5 confidence is lucky; a sure one is not', () => {
  const flags = successFlags([record({ id: 'a', outcome: 'success', confidences: [0.9, 0.3] }), record({ id: 'b', outcome: 'success', confidences: [0.4, 0.8] })]);
  assert.deepEqual(flags.map((f) => [f.run, f.kind]), [['a', 'lucky_success']]);
  assert.match(flags[0]!.why, /#go on turn 2 at confidence 0\.3/);
  assert.match(flags[0]!.replay, /replay\.html#turn-2$/);
});

it('false successes and successes without noticing are flagged; the review takes the latest five not yet triaged', () => {
  const runs = Array.from({ length: 7 }, (_, i) => record({ id: `f${i}`, outcome: 'false_success', created: `2026-10-13T20:0${i}:00Z` }));
  runs.push(record({ id: 'quiet', outcome: 'gave_up', silently: true }));
  const flags = successFlags(runs);
  assert.equal(flags.filter((f) => f.kind === 'false_success').length, 7);
  assert.deepEqual(flags.filter((f) => f.kind === 'succeeded_without_noticing').map((f) => f.run), ['quiet']);
  const queue = reviewQueue(flags, new Set(['f6']));
  assert.equal(queue.length, FALSE_SUCCESS_REVIEW);
  assert.deepEqual(queue.map((q) => q.run), ['f5', 'f4', 'f3', 'f2', 'f1']);
});

it('three actions more than the baseline on the goal make a finding major', () => {
  const base = record({ id: 'base', ability: 'baseline', outcome: 'success', actions: 4, confidences: [0.9, 0.9] });   // same hunt: no search cost
  // A run that never used the key element and passed anyway has no path finding; one that failed is blocking. Use a run
  // with an interaction finding (minor on its own) and vary only its action count.
  const persona = (id: string, actions: number) => {
    const r = record({ id, outcome: 'success', actions, confidences: [0.9, 0.9] });
    r.personaTurns![0]!.target = 'e1'; r.personaTurns![0]!.resolved = 'interaction failed';
    return r;
  };
  const sev = (actions: number) => buildFindings([base, persona(`p${actions}`, actions)]).find((f) => f.ability === 'marguerite')!.severity;
  assert.equal(sev(4 + EXTRA_ACTIONS - 1), 'minor');
  assert.equal(sev(4 + EXTRA_ACTIONS), 'major');
});

it('the triage log keeps the latest verdict per id, and precision counts findings only', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'homunculus-triage-'));
  try {
    const path = join(dir, 'triage.jsonl');
    await logTriage(path, { id: 'f-1', kind: 'finding', verdict: 'noise' });
    await logTriage(path, { id: 'f-1', kind: 'finding', verdict: 'real', note: 'watched the replay' });
    await logTriage(path, { id: 'f-2', kind: 'finding', verdict: 'noise' });
    await logTriage(path, { id: 'persona-x', kind: 'run', verdict: 'real' });
    const log = await readTriage(path);
    assert.equal(log.get('f-1')!.verdict, 'real');
    assert.deepEqual(triagePrecision(log), { real: 1, reviewed: 2 });
    assert.deepEqual(triagePrecision(await readTriage(join(dir, 'missing.jsonl'))), { real: 0, reviewed: 0 });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('the header reports the attention fit and triage precision when they exist', () => {
  const m = (h: ReturnType<typeof header>, name: string) => h.find((x) => x.name === name)!.value;
  const none = header({ rows: [] });
  assert.match(m(none, 'Attention fit'), /not measured/);
  assert.match(m(none, 'Triage precision'), /not measured/);
  const scores = { model: { nss: 0.8, auc: 0.7 }, centre: { nss: 0.6, auc: 0.65 } };
  const h = header({ rows: [], attention: { test: 27, hand: { '3s': scores } }, triage: { real: 3, reviewed: 4 } });
  assert.equal(m(h, 'Attention fit'), 'NSS 0.8, AUC 0.7 at 3 s on 27 held-out web pages (hand weights); centre bias NSS 0.6, AUC 0.65');
  assert.match(m(h, 'Triage precision'), /3 of 4 findings marked real/);
});

it('the noticing table can be swapped for a sweep; the chance is smooth in distance and contrast', () => {
  const el = (color: string) => ({ color, background: 'rgb(255,255,255)', landmarks: [], words: [{}], box: { x: 10, y: 10, width: 40, height: 20 }, font: { sizePx: 14 }, filled: false }) as unknown as PerceivedElement;
  const viewport = { x: 0, y: 0, width: 1280, height: 800 };
  const sum = (f: ReturnType<typeof detectionEffects>) => f.reduce((n, x) => n + x.points, 0);
  assert.equal(sum(detectionEffects(el('rgb(0,0,0)'), 4, viewport, 10, 0.5)), 65 - 10, '4° away: 2.5 points a degree');
  assert.equal(sum(detectionEffects(el('rgb(0,0,0)'), 4.4, viewport, 10, 0.5)), 65 - 11, 'no steps');
  assert.equal(sum(detectionEffects(el('rgb(0,0,0)'), 4, viewport, 10, 0.5, { ...DETECTION, start: 55, perDegree: -5 })), 55 - 20);
  const grey = (c: string) => detectionEffects(el(c), 0, viewport, 10, 0.5).find((e) => e.name.startsWith('contrast'))?.points;
  assert.ok(grey('rgb(150,150,150)')! < -15 && grey('rgb(150,150,150)')! > -25, `about 3:1: ${grey('rgb(150,150,150)')}`);
  assert.ok(Math.abs(grey('rgb(164,164,164)')! - -30) < 1, `2.5:1: ${grey('rgb(164,164,164)')}`);
  assert.equal(grey('rgb(230,230,230)'), -45, 'never below the floor');
});

it('a done after give up was refused is flagged and queued for review; a false success is not flagged twice', () => {
  const forced = (id: string, outcome: string) => {
    const r = record({ id, outcome, confidences: [0.9, 0.9, 0.9] });
    r.personaTurns![1]!.resolved = 'give up refused (persistence mode): I can\'t do this';
    r.personaTurns![1]!.turn.action.type = 'give_up';
    r.personaTurns![2]!.turn.action.type = 'done';
    return r;
  };
  const flags = successFlags([forced('s', 'success'), forced('f', 'false_success'), record({ id: 'plain', outcome: 'success' })]);
  assert.deepEqual(flags.filter((f) => f.kind === 'done_after_refusal').map((f) => f.run), ['s']);
  assert.match(flags.find((f) => f.run === 's')!.why, /said done on turn 3 after give up was refused on turn 2; the check passed/);
  assert.deepEqual(reviewQueue(flags, new Set()).map((q) => [q.run, q.kind]).sort(), [['f', 'false_success'], ['s', 'done_after_refusal']]);
});

it('a long hunt is measured against the persona\'s own pace: a slow profile isn\'t flagged for being slow everywhere', () => {
  const med = (xs: number[]) => { const v = [...xs].sort((a, b) => a - b); return (v[(v.length - 1) >> 1]! + v[v.length >> 1]!) / 2; };
  const done = (id: string, ability: string, goal: string, actions: number, seconds: number) => {
    const r = record({ id, ability, outcome: 'success', actions }); r.task.id = goal; (r.summary as { seconds: number }).seconds = seconds; return r;
  };
  const runs = [done('b1', 'baseline', 'g1', 4, 10), done('b2', 'baseline', 'g2', 4, 20), done('b3', 'baseline', 'g3', 4, 10),
    done('m1', 'marguerite', 'g1', 8, 30), done('m2', 'marguerite', 'g2', 8, 60), done('m3', 'marguerite', 'g3', 40, 300)];
  const paces = paceByAbility(runs, med);
  assert.deepEqual(paceFor(paces, 'marguerite', 'returning-customer|g3', med), { turns: 2, seconds: 3 }, 'g3, slow itself, is judged by g1 and g2');
  assert.deepEqual(paceFor(paces, 'marguerite', 'returning-customer|g1', med), { turns: 6, seconds: 16.5 });
  assert.deepEqual(paceFor(paces, 'typical', 'returning-customer|g1', med), { turns: 1, seconds: 1 }, 'no data: the baseline alone');
  // 6 s two-turn hunt against a 3 s one-turn baseline: twice the baseline, not twice her pace.
  const hunt = record({ id: 'h', outcome: 'success', confidences: [0.9, 0.9] });
  const base = new Map([['#go', { turns: 1, seconds: 3 }]]);
  assert.equal(runFindings(hunt, base).filter((f) => f.tag === 'Search cost').length, 1, 'against the baseline alone: flagged');
  assert.equal(runFindings(hunt, base, { turns: 2, seconds: 3 }).filter((f) => f.tag === 'Search cost').length, 0, 'against her pace: not');
});
