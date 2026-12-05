import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { stringify } from 'yaml';
import { serve, type Served } from '@dxts/perceive/browser/serve.ts';
import { REPO } from '@dxts/core/personas.ts';
import { expandEnv, smokeGoals } from '../src/goals-run.ts';
import { writePlaytest } from '../src/init/playtest.ts';

let server: Served, browser: Browser, tmp: string;
before(async () => { server = await serve(REPO); browser = await chromium.launch(); tmp = await mkdtemp(join(tmpdir(), 'homunc-playtest-')); });
after(async () => { await browser?.close(); await server?.close(); await rm(tmp, { recursive: true, force: true }); });

it('fills ${NAME} from the environment, leaves lower-case template literals, and refuses an unset name', () => {
  const env = { PROJECT_DIR: '/p', PLAYTEST_HOME: '/p/homunculus' };
  assert.deepEqual(expandEnv({ startUrl: '/?open=${PROJECT_DIR}/a.png', setup: { paths: ['${PLAYTEST_HOME}/start'] }, n: 3 }, 'g.yaml', env),
    { startUrl: '/?open=/p/a.png', setup: { paths: ['/p/homunculus/start'] }, n: 3 });
  assert.equal(expandEnv('`${id}` is kept', 'g.yaml', env), '`${id}` is kept');
  assert.throws(() => expandEnv('${NOPE}', 'goals/g.yaml', env), /goals\/g\.yaml: \$\{NOPE\} is not set/);
});

it('writes the folder once, its scripts runnable, serving with the project\'s own build and preview', async () => {
  const project = join(tmp, 'app'), out = join(project, 'homunculus');
  await mkdir(project, { recursive: true });
  await writeFile(join(project, 'package.json'), JSON.stringify({ scripts: { build: 'vite build', preview: 'vite preview' } }));
  await writeFile(join(project, 'pnpm-lock.yaml'), '');
  const r = await writePlaytest({ out, projectDir: project, baseUrl: 'http://localhost:4321' });
  assert.deepEqual(r.written.sort(), ['.env.local.example', '.gitignore', 'README.md', 'cloud-setup.sh', 'env.sh', 'reset.sh', 'run.sh', 'serve.sh', 'smoke.sh']);
  for (const f of ['reset.sh', 'serve.sh', 'smoke.sh', 'run.sh', 'cloud-setup.sh']) {
    assert.ok(statSync(join(out, f)).mode & 0o100, `${f} is executable`);
    execFileSync('sh', ['-n', join(out, f)]);
  }
  assert.match(await readFile(join(out, 'serve.sh'), 'utf8'), /pnpm run build[\s\S]*pnpm run preview -- --port "\$APP_PORT"/);
  const env = execFileSync('sh', ['-c', `HERE="${out}"; . "${out}/env.sh"; echo "$PROJECT_DIR|$PLAYTEST_HOME|$APP_URL|$APP_PORT"`], { encoding: 'utf8' }).trim();
  assert.equal(env, `${project}|${out}|http://localhost:4321|4321`);
  assert.deepEqual((await writePlaytest({ out, projectDir: project, baseUrl: 'http://localhost:4321' })).written, [], 'nothing overwritten');
});

it('run.sh stops the batch on exit 75 and resumes it by its batch ID', async () => {
  const project = join(tmp, 'resume-app'), out = join(project, 'homunculus');
  await mkdir(project, { recursive: true });
  await writePlaytest({ out, projectDir: project, baseUrl: 'http://localhost:4321' });
  // a stand-in for homunc: records its arguments and batch, and stops (75) on goal b
  const calls = join(tmp, 'calls.txt'), fake = join(tmp, 'fake-homunc.sh');
  await writeFile(fake, `#!/bin/sh\necho "$HOMUNCULUS_BATCH $*" >> "${calls}"\ncase " $* " in *" --goal b "*) echo "Stopped the batch"; exit 75;; esac\n`, { mode: 0o755 });
  const run = (env: Record<string, string>) => { try { execFileSync('sh', [join(out, 'run.sh'), 'typical', '1', 'a', 'b', 'c'], { env: { ...process.env, HOMUNC: fake, ...env }, encoding: 'utf8' }); return 0; }
    catch (e) { return (e as { status: number }).status; } };
  assert.equal(run({}), 75);
  const first = (await readFile(calls, 'utf8')).trim().split('\n');
  assert.deepEqual(first.map((l) => l.match(/--goal (\w)/)?.[1]), ['a', 'b'], 'c is never started');
  const id = first[0]!.split(' ')[0]!;
  assert.match(id, /^\d{8}-\d{6}$/);
  assert.ok(first.every((l) => l.startsWith(`${id} `) && !l.includes('--resume')), 'one batch ID, no resume');
  await writeFile(calls, '');
  run({ RESUME: id });
  const again = (await readFile(calls, 'utf8')).trim().split('\n');
  assert.ok(again.every((l) => l.startsWith(`${id} `) && l.includes(`--resume ${join(out, 'runs')}`)), again.join('\n'));
});

it('smoke: a goal whose check already holds at the start, or whose key element is missing, fails; a sound one passes', async () => {
  const dir = join(tmp, 'goals-dir');
  await mkdir(join(dir, 'goals'), { recursive: true }); await mkdir(join(dir, 'archetypes'), { recursive: true });
  process.env.SMOKE_FIXTURE = '/fixtures/perception/fixed.html';
  const goal = (id: string, over: object) => ({ id, prompt: 'p', startUrl: '${SMOKE_FIXTURE}', maxActions: 5, success: { kind: 'url', matches: 'never-there' }, ...over });
  await writeFile(join(dir, 'goals', 'sound.yaml'), stringify(goal('sound', {})));
  await writeFile(join(dir, 'goals', 'already.yaml'), stringify(goal('already', { success: { kind: 'url', matches: 'perception/fixed' } })));
  await writeFile(join(dir, 'goals', 'missing.yaml'), stringify(goal('missing', { keyElements: ['#no-such-thing'] })));
  await writeFile(join(dir, 'goals', 'path.yaml'), stringify(goal('path', { keyElements: ['main', '#on-a-later-page'] })));
  await writeFile(join(dir, 'archetypes', 'a.yaml'), stringify({ id: 'a', report: { name: 'A', bio: '', basis: '' }, context: '', domainKnowledge: 0,
    knowledge: { familiar: [], unfamiliar: [], habits: [] }, timePressure: 1, goals: ['sound', 'already', 'missing', 'path'], source: 'manual' }));
  const rows = await smokeGoals({ dir, baseUrl: server.url, browser, settleMs: 100 });
  delete process.env.SMOKE_FIXTURE;
  assert.deepEqual(rows.map((r) => [r.goal, r.ok]), [['sound', true], ['already', false], ['missing', false], ['path', true]]);
  assert.match(rows[1]!.problems[0]!, /success check already holds/);
  assert.match(rows[2]!.problems[0]!, /the first key element, #no-such-thing/);
});


it('setup.microphone grants the microphone for the run, and only when asked', async () => {
  const dir = join(tmp, 'mic-goals');
  await mkdir(join(dir, 'goals'), { recursive: true }); await mkdir(join(dir, 'archetypes'), { recursive: true });
  // A check that holds when the microphone is granted: smoke reports it as already holding at the start.
  const granted = { kind: 'state', expression: "navigator.permissions.query({ name: 'microphone' }).then((p) => p.state === 'granted')" };
  const goal = (id: string, microphone: boolean) => ({ id, prompt: 'p', startUrl: '/fixtures/perception/fixed.html', maxActions: 5, success: granted,
    ...(microphone ? { setup: { microphone: true } } : {}) });
  await writeFile(join(dir, 'goals', 'with.yaml'), stringify(goal('with', true)));
  await writeFile(join(dir, 'goals', 'without.yaml'), stringify(goal('without', false)));
  await writeFile(join(dir, 'archetypes', 'a.yaml'), stringify({ id: 'a', report: { name: 'A', bio: '', basis: '' }, context: '', domainKnowledge: 0,
    knowledge: { familiar: [], unfamiliar: [], habits: [] }, timePressure: 1, goals: ['with', 'without'], source: 'manual' }));
  const rows = await smokeGoals({ dir, baseUrl: server.url, browser, settleMs: 100 });
  assert.deepEqual(rows.map((r) => [r.goal, r.ok]), [['with', false], ['without', true]], JSON.stringify(rows));
});
