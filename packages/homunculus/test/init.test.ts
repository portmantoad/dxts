import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { parse } from 'yaml';
import { init, LARKSPUR_EXCLUDE, readProject } from '../src/init/init.ts';
import { claudeCliComplete } from '@dxts/core/runners/claude-cli.ts';
import { serve, type Served } from '@dxts/perceive/browser/serve.ts';
import { FIXTURES_DIR } from '@dxts/core/fixtures.ts';
import { REPO } from '@dxts/core/personas.ts';

const fakeBin = join(REPO, 'test/data/fake-claude.mjs');
let out: string, log: string;
let browser: Browser;
let server: Served;

before(async () => {
  out = await mkdtemp(join(tmpdir(), 'homunculus-init-'));
  log = join(out, 'calls.jsonl');
  process.env.FAKE_CLAUDE_LOG = log;
  browser = await chromium.launch();
  server = await serve(REPO);
});
after(async () => { await browser?.close(); await server?.close(); await rm(out, { recursive: true, force: true }); });

const run = (again = false) => init({ dir: FIXTURES_DIR, out: join(out, 'drafts'), landingUrl: '/fixtures/shared/home.html', baseUrl: server.url,
  browser, complete: claudeCliComplete({ bin: fakeBin }), exclude: LARKSPUR_EXCLUDE, urlPrefix: '/fixtures/', again });

it('drafts archetypes and goals from the code, checks them against the app, and marks goals from the description that match nothing', async () => {
  const d = await run();
  assert.deepEqual(d.archetypes.map((a) => a.id), ['family-sharer', 'retired-printer']);
  const a = parse(await readFile(join(out, 'drafts/archetypes/family-sharer.yaml'), 'utf8'));
  assert.equal(a.unconfirmed, true);
  assert.equal(a.source, 'code');
  assert.deepEqual(a.goals, ['share-albums', 'photo-book']);
  assert.match(d.identity.join('\n'), /retired-printer: context "retired"/, 'the identity lint runs on drafts');

  const share = d.goals.find((g) => g.id === 'share-albums')!;
  assert.equal(share.necessity, 'want', 'init drafts necessity');
  assert.equal(share.checks.startUrl, 'ok');
  assert.deepEqual(share.checks.keyElements, { '#invite': 'ok', 'button[type=submit]': 'ok' }, 'the submit button is found by crawling to the invite page');
  const book = d.goals.find((g) => g.id === 'photo-book')!;
  assert.equal(book.checks.startUrl, 'HTTP 404');
  assert.deepEqual(book.checks.keyElements, { '#make-book': 'missing' });
  assert.equal(book.unsupported, true, 'no check could be drafted');
  const bookYaml = await readFile(join(out, 'drafts/goals/photo-book.yaml'), 'utf8');
  assert.match(bookYaml, /# check: start URL: HTTP 404/);
  assert.match(bookYaml, /# check: key element not on any page the crawl reached .*: #make-book/);
  assert.match(bookYaml, /# check: no success check: nothing in the files makes books/, 'it says why instead of guessing');
  assert.deepEqual(d.described.map((g) => [g.id, g.matches ?? null]), [['share-with-family', 'share-albums'], ['order-tracking', null]]);
  assert.ok((await readdir(join(out, 'drafts'))).some((f) => f.startsWith('description-pass-')), 'the whole description pass is kept');

  assert.deepEqual(d.unsupported.map((g) => g.id), ['unsupported-order-tracking']);
  assert.equal(parse(await readFile(join(out, 'drafts/goals/unsupported-order-tracking.yaml'), 'utf8')).source, 'description');
});

it('keeps the two passes apart, and the harness files out of the code pass', async () => {
  const calls = (await readFile(log, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
  const prompt = (c: { args: string[]; stdin: string }) => c.stdin + c.args.filter((_, i) => !['--json-schema', '--system-prompt'].includes(c.args[i - 1]!)).join(' ');
  const [code, desc, match] = calls.slice(-3).map(prompt);
  assert.match(code!, /=== \/fixtures\/shared\/home\.html ===/, 'the code pass reads the pages, at their URLs');
  assert.match(code!, /Larkspur keeps your photos/, 'and the README');
  for (const leak of ['fixture.yaml', 'Orbit', 'solution:', 'broken.html', 'keyElements']) assert.ok(!code!.includes(leak), `the code pass must not see ${leak}`);
  assert.ok(!desc!.includes('=== /') && !desc!.includes('id="invite"'), 'the description pass never sees the code');
  assert.match(desc!, /Larkspur keeps your photos/);
  assert.ok(!desc!.includes('homunculus init reads'), 'README comments are stripped');
  assert.match(match!, /- share-albums: Your sister/);
  assert.match(match!, /- order-tracking: Find out when/);
  assert.ok(!match!.includes('=== /') && !match!.includes('#invite'), 'the match sees goal statements only');
});

it('--again drafts beside the existing files and never overwrites them', async () => {
  const before = await readFile(join(out, 'drafts/archetypes/family-sharer.yaml'), 'utf8');
  await assert.rejects(run(false), /already has drafts; use --again/);
  const d = await run(true);
  assert.deepEqual(d.archetypes.map((a) => a.id), ['family-sharer-2', 'retired-printer-2']);
  assert.equal(await readFile(join(out, 'drafts/archetypes/family-sharer.yaml'), 'utf8'), before);
  assert.ok(existsSync(join(out, 'drafts/goals/share-albums-2.yaml')));
  const calls = (await readFile(log, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
  assert.match(calls.at(-3).stdin + calls.at(-3).args.join(' '), /propose different people and goals, not these:\n- family-sharer/);
  assert.deepEqual(d.unsupported, [], 'a goal already drafted from the description is not drafted twice');
  assert.equal((await readdir(join(out, 'drafts/goals'))).length, 7);
});

it('--only reads just the named files and folders, and a file too big for what is left is skipped, not the end', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'homunculus-only-'));
  try {
    await mkdir(join(dir, 'app/src'), { recursive: true });
    await mkdir(join(dir, 'engine'), { recursive: true });
    await writeFile(join(dir, 'README.md'), 'readme');
    await writeFile(join(dir, 'app/src/a-big.tsx'), 'x'.repeat(500));
    await writeFile(join(dir, 'app/src/b.tsx'), 'small');
    await writeFile(join(dir, 'engine/core.py'), 'engine');
    const code = await readProject(dir, undefined, [], '/', ['app/src', 'README.md'], 100);
    assert.match(code, /=== \/README\.md ===/);
    assert.match(code, /=== \/app\/src\/b\.tsx ===/);
    assert.doesNotMatch(code, /a-big|engine/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('reads the README, then the screens, before the rest; --only sets the order of its parts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'homunculus-order-'));
  try {
    for (const d of ['ui/src/views', 'ui/src/widgets', 'core', 'tests']) await mkdir(join(dir, d), { recursive: true });
    await writeFile(join(dir, 'README.md'), 'readme');
    await writeFile(join(dir, 'core/aaa-engine.ts'), 'engine');           // (first alphabetically)
    await writeFile(join(dir, 'ui/src/about.ts'), 'about box');
    await writeFile(join(dir, 'ui/src/views/setup.ts'), 'the setup screen');
    await writeFile(join(dir, 'ui/src/main.ts'), 'entry');
    await writeFile(join(dir, 'tests/setup.test.ts'), 'a test');
    const order = (code: string) => [...code.matchAll(/=== \/(\S+) ===/g)].map((m) => m[1]);
    assert.deepEqual(order(await readProject(dir)),
      ['README.md', 'ui/src/main.ts', 'ui/src/views/setup.ts', 'ui/src/about.ts', 'core/aaa-engine.ts', 'tests/setup.test.ts']);
    assert.deepEqual(order(await readProject(dir, undefined, [], '/', ['README.md', 'core', 'ui'])),
      ['README.md', 'core/aaa-engine.ts', 'ui/src/main.ts', 'ui/src/views/setup.ts', 'ui/src/about.ts']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
