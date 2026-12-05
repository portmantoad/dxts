import assert from 'node:assert/strict';
import { it } from 'node:test';
import { buildBrief, sourceHits } from '../src/report/brief.ts';
import type { Finding, SuccessFlag } from '../src/report/findings.ts';
import type { PersonaRunRecord } from '../src/runners/runs.ts';

const FILES = [
  { path: 'styles.css', text: '.btn { padding: 4px }\n.add-step { width: 100% }' },
  { path: 'components/Stack.tsx', text: '<div className="stack">\n  <button className="add-step btn" onClick={add}>\n    <Plus /> Add step\n  </button>\n</div>' },
  { path: 'components/Other.tsx', text: '<button className="btn">Save</button>\n<button className="btn">Load</button>' },
];

it('finds a control by its label first, by its rarest class otherwise, and never by a class every button has', () => {
  assert.deepEqual(sourceHits(FILES, '.add-step', 'Add step'), ['components/Stack.tsx:3']);
  const hits = sourceHits(FILES, '.stack .btn.add-step');
  assert.ok(hits.includes('components/Stack.tsx:2'), hits.join(', '));
  assert.ok(!hits.some((h) => h.startsWith('components/Other.tsx')), 'not by "btn", which every button has');
});

const finding = (ability: string, over: Partial<Finding> = {}): Finding => ({
  id: `f-${ability}`, tag: 'Perception: missed', tags: {}, severity: 'critical', frequency: { affected: 3, of: 3 }, blocked: 3,
  archetype: 'a', ability, goal: { id: 'add-a-look', prompt: 'p' }, selector: '.add-step', url: 'http://x/',
  measured: { fontPx: 13, contrast: 14.5, region: 'top-left', inFirstViewport: true, nearestFixationDeg: 1, zone: 'detected' },
  evidence: [{ run: `r-${ability}`, turn: 4, why: 'made it out but never read it', replay: `r-${ability}/replay.html#turn-4` }],
  direction: `detectable and legible from the nearest fixation for ${ability}: text larger than 13 px`,
  rerun: { task: { id: 'add-a-look', prompt: 'p', startUrl: '/', maxActions: 5 }, ability, archetype: 'a', jargon: [], seeds: [] }, recheck: '', ...over,
});

const run = (id: string, ability: string, outcome: string, turns: object[] = []): PersonaRunRecord => ({
  id, kind: 'persona', status: 'done', created: '', turns: [], task: { id: 'add-a-look', prompt: 'p', startUrl: '/', maxActions: 5 }, ability,
  archetype: 'a', jargon: [], seed: 's', brief: '', dir: '', summary: { outcome, damage: [] } as never, personaTurns: turns as never,
}) as PersonaRunRecord;

it('groups a control\'s findings into one item, says a shared direction once, and reports what covered a click', () => {
  const runs = [
    run('r-typical', 'typical', 'gave_up', [{ n: 1, shown: '[3] button "Add step" (top left)', resolved: 'look', keys: [{ selector: '.add-step', element: '#root > button', mark: 3, legible: 2, words: 2 }] }]),
    run('r-marguerite', 'marguerite', 'gave_up', [{ n: 2, shown: '', resolved: 'click [3]: the browser could not click it: covered by div.ink "Crimson"', target: '#root > button',
      keys: [{ selector: '.add-step', element: '#root > button', mark: 3, legible: 0, words: 2 }] }]),
    run('r-agent', 'snapshot-agent', 'success'),
  ];
  const flags: SuccessFlag[] = [{ run: 'r-typical', kind: 'succeeded_without_noticing', archetype: 'a', ability: 'typical', goal: 'add-a-look', why: 'the check passed on turn 3', replay: 'r-typical/replay.html#turn-3', at: '' }];
  const text = buildBrief({ project: 'demo', runs, findings: [finding('typical'), finding('marguerite')], flags, code: { dir: '.', files: FILES },
    unsupported: [{ id: 'unsupported-gif', prompt: 'Make a GIF.' }], rerun: 'homunc goals g --goal {goal}' });
  assert.equal(text.match(/^### /gm)?.length, 1, 'one item for the control');
  assert.match(text, /^### 1\. "Add step" \(critical; kept the persona from the goal in 6 runs\)/m);
  assert.match(text, /detectable and legible from the nearest fixation: text larger than 13 px \(typical, marguerite\)/);
  assert.match(text, /covered by div\.ink "Crimson" \(marguerite\)/);
  assert.match(text, /\| add-a-look \| 0\/1 \+1\? \| 0\/1 \| 1\/1 \|/);
  assert.match(text, /`components\/Stack\.tsx:3`/);
  assert.match(text, /Make a GIF\./);
  assert.match(text, /homunc recheck f-typical/);
});

it('a goal whose seeds split is not decided', () => {
  const runs = [run('a1', 'typical', 'success'), run('a2', 'typical', 'gave_up'), run('b1', 'teo', 'success'), run('b2', 'teo', 'success')];
  const text = buildBrief({ project: 'demo', runs, findings: [], flags: [], unsupported: [], rerun: '' });
  assert.match(text, /\| add-a-look \| 1\/2 \| 2\/2 \|/);
  assert.match(text, /\*\*Not decided:\*\* the seeds split on add-a-look \(typical, 1\/2\)\. /);
  assert.doesNotMatch(text, /teo, 2\/2/);
});
