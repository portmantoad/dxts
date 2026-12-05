import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { estimate, estimateText } from '../src/report/estimate.ts';
import { exportHandoff, markdownToHtml } from '../src/report/export.ts';
import { goalsMarkdown, listGoals } from '../src/report/goals-list.ts';

const project = () => {
  const dir = mkdtempSync(join(tmpdir(), 'homunc-goals-'));
  mkdirSync(join(dir, 'goals')); mkdirSync(join(dir, 'archetypes'));
  const w = (f: string, s: string) => writeFileSync(join(dir, f), s);
  w('archetypes/buyer.yaml', 'id: buyer\nreport: { name: Quick buyer }\ngoals: [checkout, refund, browse, gift]\n');
  w('archetypes/maybe.yaml', 'id: maybe\nunconfirmed: true\ngoals: [compare]\n');
  w('goals/checkout.yaml', 'id: checkout\nprompt: Buy the print.\nstartUrl: /\nsuccess: { kind: url, matches: /done }\nmaxActions: 8\n');
  w('goals/refund.yaml', 'id: refund\nprompt: Get my money back.\nstartUrl: /\nmaxActions: 10\n');
  w('goals/browse.yaml', 'id: browse\nprompt: Look around.\nstartUrl: /\nsuccess: { kind: url, matches: /x }\nunconfirmed: true\nmaxActions: 6\n');
  w('goals/gift.yaml', 'id: gift\nprompt: Send it as a gift.\nunsupported: true\nmaxActions: 6\n');
  w('goals/compare.yaml', 'id: compare\nprompt: Compare two prints.\nstartUrl: /\nsuccess: { kind: url, matches: /c }\nmaxActions: 12\n');
  w('goals/typo.yaml', 'id: typo\nprompt: A check that could never hold.\nstartUrl: /\nsuccess: { urlMatches: /t }\nmaxActions: 5\n');
  w('goals/orphan.yaml', 'id: orphan\nprompt: Nobody asks for this.\nstartUrl: /\nsuccess: { kind: url, matches: /o }\nmaxActions: 5\n');
  return dir;
};

it('lists every goal with its file, and for each one that will not run, why', async () => {
  const dir = project();
  const r = await listGoals(dir);
  const why = Object.fromEntries(r.goals.map((g) => [g.id, g.ready ? 'ready' : g.why]));
  assert.deepEqual(why, { browse: 'unconfirmed', checkout: 'ready', compare: 'its archetype is unconfirmed', gift: 'unsupported: no way to check it',
    orphan: 'no archetype lists it', refund: 'no success check',
    typo: 'success: no kind (urlMatches); one of url (matches), dom (selector), api (request), state (expression), screen (id, label or text), all or any (checks)' });
  assert.deepEqual(r.archetypes.map((a) => [a.id, a.confirmed]), [['buyer', true], ['maybe', false]]);
  assert.equal(r.goals.find((g) => g.id === 'checkout')!.file, join(dir, 'goals', 'checkout.yaml'));
  assert.match(goalsMarkdown(r, dir), /1 of 7 goals ready to run/);
});

it('estimates a batch from the targets, profiles and seeds, and prices it only on the API', () => {
  const runs = mkdtempSync(join(tmpdir(), 'homunc-est-'));          // no past results: the measured defaults
  const sub = estimate({ targets: [10, 20], profiles: 2, seeds: 2, api: false, runs });
  assert.equal(sub.runs, 8);
  assert.deepEqual(sub.calls, { likely: 120, high: 228, most: 480 });
  assert.equal(sub.minutes.likely, 17, '120 calls at 8.5 s');
  assert.equal(sub.usd, undefined, 'on the subscription: no dollars');
  const api = estimate({ targets: [10, 20], profiles: 2, seeds: 2, api: true, runs });
  assert.deepEqual(api.usd, { likely: 1.32, high: 2.51 }, '$0.011 a call with no ledger');
  assert.match(estimateText(api), /^8 runs, about 120 model calls \(up to 228 if they go slowly; at most 480/);
});

it('renders the handoff as a page: headings, tables, lists, emphasis, code; links only to the web', () => {
  const html = markdownToHtml('# The shop\n\nRead **this** and *that*, `code <b>`.\n\n| Goal | typical |\n|---|---|\n| checkout | 2/3 |\n\n- one\n  - inner\n- two\n\n[ok](https://example.com) [bad](javascript:alert(1)) [replay](runs/replay-3.html)');
  assert.match(html, /<h1>The shop<\/h1>/);
  assert.match(html, /<strong>this<\/strong> and <em>that<\/em>, <code>code &lt;b&gt;<\/code>/);
  assert.match(html, /<table><thead><tr><th>Goal<\/th><th>typical<\/th><\/tr><\/thead><tbody><tr><td>checkout<\/td><td>2\/3<\/td><\/tr><\/tbody><\/table>/);
  assert.match(html, /<ul><li>one<ul><li>inner<\/li><\/ul><\/li><li>two<\/li><\/ul>/);
  assert.match(html, /<a href="https:\/\/example.com">ok<\/a>/);
  assert.doesNotMatch(html, /javascript:/, 'a script link stays text');
  assert.match(html, / replay<\/p>/, 'a link to a file on this machine stays text');
  assert.doesNotMatch(html, /replay-3\.html/);
});

it('exports the newest handoff next to it, with the caveat at the foot', async () => {
  const runs = mkdtempSync(join(tmpdir(), 'homunc-export-'));
  const put = (f: string, body: string, minutesAgo: number) => { writeFileSync(join(runs, f), body); const t = new Date(Date.now() - minutesAgo * 60_000); utimesSync(join(runs, f), t, t); };
  put('brief-goals-old.md', '# Old\n', 10);
  put('brief-goals-new.md', '# New handoff\n\nText.\n', 1);
  const file = await exportHandoff(runs);
  assert.equal(file, join(runs, 'brief-goals-new.html'));
  const page = readFileSync(file, 'utf8');
  assert.match(page, /<title>New handoff<\/title>/);
  assert.match(page, /not user statements or population estimates/);
  assert.doesNotMatch(page, /<script/);
  assert.equal(await exportHandoff(runs, join(runs, 'goals-old.json'), join(runs, 'x.html')), join(runs, 'x.html'));
  put('handoff-goals-newest.md', '# Newest\n', 0);
  assert.equal(await exportHandoff(runs), join(runs, 'handoff-goals-newest.html'), 'the handoff- name, as homunc handoff now writes it');
  await assert.rejects(exportHandoff(mkdtempSync(join(tmpdir(), 'homunc-none-'))), /no handoff/);
});

it('a malformed success check is caught before anything runs', async () => {
  const { successProblem } = await import('../src/director/success.ts');
  assert.equal(successProblem({ kind: 'url', matches: 'done\\.html' }), undefined);
  assert.match(successProblem({ urlMatches: 'done' })!, /no kind \(urlMatches\)/);
  assert.match(successProblem({ kind: 'url' })!, /needs matches/);
  assert.match(successProblem({ kind: 'url', matches: '(' })!, /valid pattern/);
  assert.match(successProblem({ kind: 'all', checks: [{ kind: 'dom', selector: 'h1' }, { kind: 'dom' }] })!, /checks\[1\]: kind dom needs selector/);
  const { loadProjectGoals } = await import('../src/goals-run.ts');
  const dir = project();
  writeFileSync(join(dir, 'archetypes', 'buyer.yaml'), 'id: buyer\ngoals: [checkout, typo]\n');
  await assert.rejects(loadProjectGoals(dir), /goal typo: success: no kind/);
});
