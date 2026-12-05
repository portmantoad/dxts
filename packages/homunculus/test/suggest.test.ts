import assert from 'node:assert/strict';
import { it } from 'node:test';
import { forImprovement, improvementsMarkdown, suggestFor } from '../src/report/suggest.ts';
import type { Finding } from '../src/report/findings.ts';
import type { RunStore } from '../src/runners/runs.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';

const finding = (tag: Finding['tag'], goal = 'fixture-x-broken'): Finding => ({
  id: 'f-1', tag, tags: {}, severity: 'critical', frequency: { affected: 2, of: 3 }, blocked: 2, archetype: 'a', ability: 'marguerite',
  goal: { id: goal, prompt: 'Let your sister see the photos.' }, selector: '#invite', url: 'http://127.0.0.1:1/fixtures/x/broken.html',
  evidence: [{ run: 'r', turn: 2, why: 'read "orbit" and didn\'t understand it', replay: 'runs/r/replay.html#turn-2' }],
  direction: 'a label in the user\'s words', rerun: { task: {} as Finding['rerun']['task'], ability: 'marguerite', archetype: 'a', jargon: [], seeds: [] }, recheck: 'homunculus recheck f-1',
});
const outcome = (change: string, understood: number) => ({ change, label: change, noticedFirstGlance: 0, readWithin3s: 0, comprehension: '', understood, gain: understood - 100 });
const store = { whatIf: async () => ({ url: '', selector: '', ability: '', draws: 1000, outcomes: [outcome('baseline', 100), outcome('filled', 900), outcome('plain-label', 400), outcome('contrast', 50)], best: outcome('filled', 900) }) } as unknown as RunStore;
const opts = { localUrl: (u: string) => u, loadRun: async () => null };

it('a seeing problem gets measured visual changes; a wording problem gets wording, measured or drafted', async () => {
  const seen = await suggestFor(finding('Perception: missed'), store, opts);
  assert.deepEqual(seen.map((s) => [s.kind, s.change, s.gain?.to]), [['measured', 'filled', 900]], 'no plain-label, no losing change');
  const calls: string[] = [];
  const complete = (async (req) => { calls.push(req.user); return { value: { labels: [{ label: 'Share photos', why: 'It says what it does.' }] }, model: 'stub' }; }) as Complete;
  const words = await suggestFor(finding('Comprehension'), store, { ...opts, complete });
  assert.deepEqual(words.map((s) => [s.kind, s.change.split(':')[0]]), [['measured', 'plain-label'], ['untested', 'relabel it “Share photos”']]);
  assert.match(calls[0]!, /The control is labelled: orbit/);
  const plain = await suggestFor(finding('Interaction'), store, opts);
  assert.ok(plain.every((s) => s.kind === 'standard') && plain.length === 2);
});

it('the report leaves out fixed twins, and marks each suggestion by what is known about it', async () => {
  const f = { ...finding('Perception: missed'), suggestions: await suggestFor(finding('Perception: missed'), store, opts) };
  assert.equal(forImprovement(finding('Comprehension', 'fixture-x-fixed')), false);
  const md = improvementsMarkdown([f, { ...finding('Comprehension', 'fixture-x-fixed'), id: 'f-2' }]);
  assert.equal(md.match(/^## /gm)!.length, 1);
  assert.match(md, /- \*measured:\* filled \(noticed in the first glance and understood: 100 → 900 of 1000\)/);
  assert.match(md, /\*\*Direction:\*\* a label in the user's words/);
});
