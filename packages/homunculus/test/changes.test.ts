import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { checkChanges, loadChanges, type ChangesSpec } from '../src/changes/spec.ts';
import { chanceOfGap, showNumber } from '../src/changes/numbers.ts';
import { changesPage } from '../src/changes/page.ts';
import { buildBranch, prBody } from '../src/changes/pr.ts';
import { captureShots, cropBox } from '../src/changes/shots.ts';

const tmp = () => mkdtempSync(join(tmpdir(), 'homunc-changes-'));
const base = (over: Partial<ChangesSpec> = {}): ChangesSpec => ({
  title: '2 fixes', before: { url: 'http://localhost:1/' }, after: { url: 'http://localhost:2/' }, dir: tmp(),
  fixes: [
    { id: 'big-taps', title: 'Taps are 44 px', text: 'Phone taps missed.\n\nNow they land.', commits: ['a1'], shots: ['taps-before', 'taps-after'], numbers: [{ was: '27 px', now: '44 px' }] },
    { id: 'names', title: 'Buttons say <what> they do', text: 'A screen reader heard `Preview` twice.', why: 'identical names', commits: ['b2'] },
  ],
  left: [{ id: 'cost', title: '"Is it free?"', text: 'People wanted **amounts**.' }],
  shots: [{ id: 'taps-before', side: 'before', profile: 'typical-phone' }, { id: 'taps-after', side: 'after', profile: 'typical-phone' }],
  ...over,
});

it('checks a changes file: a fix needs commits, a shot must exist, a number needs both sides', () => {
  assert.deepEqual(checkChanges(base()), []);
  const bad = base({ fixes: [{ id: 'x', title: 'X', text: 't', shots: ['nope'], numbers: [{ was: '1' }] }] });
  const p = checkChanges(bad).join('\n');
  assert.match(p, /no shot "nope"/);
  assert.match(p, /needs its commits/);
  assert.match(p, /needs was and now, or runs/);
});

it('crops around an element with margins, overrides and the screen\'s edges', () => {
  const screen = { w: 390, h: 844 };
  assert.deepEqual(cropBox({ around: '.x', top: 24, bottom: 24, x: 0, w: 390 }, { x: 16, y: 300, w: 358, h: 60 }, screen), { x: 0, y: 276, w: 390, h: 108 });
  assert.deepEqual(cropBox({ around: '.x' }, { x: 10, y: 4, w: 100, h: 20 }, screen), { x: 0, y: 0, w: 126, h: 40 });
  assert.deepEqual(cropBox('viewport', null, screen), { x: 0, y: 0, w: 390, h: 844 });
  assert.throws(() => cropBox({ around: '.gone' }, null, screen), /no \.gone/);
});

it('says when a gap is within chance', () => {
  assert.ok(chanceOfGap(0, 12, 10, 12) < 0.01);
  assert.ok(chanceOfGap(6, 12, 4, 12) > 0.2);
  assert.equal(chanceOfGap(3, 6, 3, 6), 1);
});

it('counts a number from two batches\' results, by profile and goal', () => {
  const spec = base();
  const rows = (ok: number, n: number, ability = 'typical-phone', goal = 'shape-a-sit') => Array.from({ length: n }, (_, i) => ({ ability, goal, outcome: i < ok ? 'success' : 'abandoned' }));
  mkdirSync(join(spec.dir, 'before')); mkdirSync(join(spec.dir, 'after'));
  writeFileSync(join(spec.dir, 'before', 'goals-1.json'), JSON.stringify({ rows: [...rows(0, 12), ...rows(5, 5, 'typical')] }));
  writeFileSync(join(spec.dir, 'after', 'goals-1.json'), JSON.stringify({ rows: [...rows(10, 12), ...rows(4, 5, 'typical')] }));
  const runs = { before: 'before', after: 'after', goal: 'shape' };
  assert.deepEqual(showNumber(spec, { label: 'phone setups', runs: { ...runs, ability: 'typical-phone' } }), { was: 'phone setups, 0/12', now: '10/12' });
  assert.deepEqual(showNumber(spec, { label: 'laptop', runs: { ...runs, ability: 'typical' } }), { was: 'laptop, 5/5', now: '4/5', note: 'within chance' });
  assert.throws(() => showNumber(spec, { runs: { ...runs, ability: 'ren' } }), /no runs match/);
});

it('writes a page that decides: the fixes first, then what\'s left, no ballot, text escaped', () => {
  const shot = (side: 'before' | 'after') => ({ w: 390, h: 100, side, phone: true, marks: [{ x: 10, y: 20, w: 30, h: 40, label: 'Here', side: 'top' as const, kind: 'ring' as const }] });
  const html = changesPage(base(), { 'taps-before': shot('before'), 'taps-after': shot('after') });
  assert.ok(html.indexOf('Fix 1') < html.indexOf('Left for you'));
  assert.match(html, /Buttons say &lt;what&gt; they do/);
  assert.match(html, /<code>Preview<\/code>/);
  assert.match(html, /<b>amounts<\/b>/);
  assert.match(html, /<span class="was">27 px<\/span>/);
  assert.match(html, /class="ba stack"/, 'two wide strips stack');
  assert.match(html, /<figcaption>Before<\/figcaption>.*<figcaption>After<\/figcaption>/s);
  assert.doesNotMatch(html, /<input|radio|localStorage/);
  assert.match(changesPage(base(), {}), /No shot "taps-before" yet/);
});

it('writes the PR\'s description: the fixes as a table, what\'s left, and only the checks that passed', () => {
  const md = prBody(base({ pr: { page: 'https://example.test/page' } }), { checks: [{ run: 'npm test', ok: true, tail: '' }, { run: 'npm run lint', ok: false, tail: '' }] });
  assert.match(md, /\| Taps are 44 px \| Phone taps missed\. \|/);
  assert.match(md, /\| Buttons say <what> they do \| identical names \|/);
  assert.match(md, /- \*\*"Is it free\?"\*\* People wanted \*\*amounts\*\*\./);
  assert.match(md, /`npm test` passes\./);
  assert.doesNotMatch(md, /npm run lint/);
  assert.match(md, /Screenshots, before and after: https:\/\/example\.test\/page/);
});

it('builds the branch from the base with only the fixes\' commits, in the order they were made, then checks it', () => {
  const root = tmp(), repo = join(root, 'app');
  mkdirSync(repo);
  const g = (...a: string[]) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).trim();
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@example.test'); g('config', 'user.name', 't');
  writeFileSync(join(repo, 'a.txt'), 'a\n'); g('add', '.'); g('commit', '-qm', 'base');
  g('checkout', '-qb', 'fixes');
  const commit = (f: string, m: string) => { writeFileSync(join(repo, f), `${m}\n`); g('add', '.'); g('commit', '-qm', m); return g('rev-parse', 'HEAD'); };
  const one = commit('one.txt', 'fix one'), skip = commit('skip.txt', 'left out'), two = commit('two.txt', 'fix two');
  const spec = base({ dir: root, repo: 'app', before: { url: 'x', ref: 'main' }, after: { url: 'y', ref: 'fixes' },
    fixes: [{ id: 'b', title: 'B', text: 't', commits: [two.slice(0, 8)] }, { id: 'a', title: 'A', text: 't', commits: [one] }],
    pr: { checks: [{ run: 'test -f one.txt && test -f two.txt && test ! -f skip.txt' }] } });
  const b = buildBranch(spec, 'pr-test');
  assert.equal(b.picked.length, 2);
  assert.deepEqual(b.failed, []);
  assert.deepEqual(b.checks.map((c) => c.ok), [true]);
  assert.deepEqual(execFileSync('git', ['-C', b.dir, 'log', '--format=%s', 'main..HEAD'], { encoding: 'utf8' }).trim().split('\n'), ['fix two', 'fix one']);
  assert.throws(() => buildBranch(spec, 'pr-test'), /exists/);
  assert.throws(() => buildBranch({ ...spec, fixes: [{ id: 'x', title: 'X', text: 't', commits: ['main'] }] }, 'pr-2'), /isn't between/);
  assert.ok(skip);
});

it('takes a shot: the crop, the image, and the rings in % of it', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'app.html'), '<!doctype html><body style="margin:0"><div style="height:300px"></div><div id="box" style="margin-left:100px;width:200px;height:50px;background:#eee"><button id="go" style="width:80px;height:30px">Go</button></div></body>');
  writeFileSync(join(dir, 'changes.yaml'), [
    'title: t', `before: { url: 'file://${join(dir, 'app.html')}' }`, `after: { url: 'file://${join(dir, 'app.html')}' }`, 'fixes: []',
    'shots:', '  - { id: s, side: after, profile: typical, crop: { around: "#box", top: 10, bottom: 10, left: 0, right: 0 }, marks: [{ sel: "#go", label: Go, pad: 0 }, { sel: "#gone" }] }',
  ].join('\n'));
  const spec = loadChanges(join(dir, 'changes.yaml'));
  const out = join(dir, 'out');
  const r = await captureShots(spec, out);
  assert.deepEqual(r, [{ id: 's', ok: true, note: 'a mark found nothing' }]);
  assert.ok(existsSync(join(out, 'img', 's.png')));
  const s = JSON.parse(readFileSync(join(out, 'shots.json'), 'utf8')).s;
  assert.deepEqual([s.w, s.h, s.phone], [200, 70, false]);
  assert.deepEqual(s.marks.map((m: { x: number; y: number; w: number; h: number }) => [m.x, m.y, m.w, m.h].map(Math.round)), [[0, 14, 40, 43]]);
});
