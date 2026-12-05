import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { it } from 'node:test';
import { COMMANDS, help } from '../src/help.ts';
import { CliJobs } from '../src/mcp/jobs.ts';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = (...args: string[]) => spawnSync(process.execPath, [join(PKG, 'bin', 'homunc.mjs'), ...args], { cwd: PKG, encoding: 'utf8' });

it('every command the homunc CLI runs has a help entry, and the journey comes first', async () => {
  const src = await readFile(join(PKG, 'src', 'cli.ts'), 'utf8');
  const run = new Set([...src.matchAll(/command === '([a-z-]+)'/g)].map((m) => m[1]!));
  run.delete('help');
  const named = new Set(COMMANDS.map((c) => c.name.split(' ')[0]!));
  assert.deepEqual([...run].filter((c) => !named.has(c)), [], 'commands with no help');
  assert.deepEqual(COMMANDS.slice(0, 3).map((c) => c.name), ['init', 'smoke', 'goals']);
  assert.ok(COMMANDS.every((c) => c.model), 'every command says what it spends');
  assert.match(help('goals'), /^homunc goals <dir>/);
});

it('--help and help <command> answer; an unknown option says so without a stack trace', () => {
  const h = cli('--help');
  assert.equal(h.status, 0); assert.match(h.stdout, /Playtest a project, in order/);
  const g = cli('goals', '--help');
  assert.equal(g.status, 0); assert.match(g.stdout, /^homunc goals/);
  const bad = cli('goals', '--nope');
  assert.equal(bad.status, 2); assert.match(bad.stderr, /Unknown option '--nope'.*homunc help goals/s);
  assert.doesNotMatch(bad.stderr, /\n\s+at /, 'no stack trace');
});

it('a job runs the homunc CLI command in the background and reports its output', async () => {
  const jobs = new CliJobs(PKG, mkdtempSync(join(tmpdir(), 'homunc-jobs-')));
  const id = await jobs.start(['help', 'goals']);
  let s = await jobs.status(id);
  for (let i = 0; s.status === 'running' && i < 100; i++) { await new Promise((r) => setTimeout(r, 200)); s = await jobs.status(id); }
  assert.equal(s.status, 'done', s.output);
  assert.match(s.output, /^homunc goals/);
  assert.equal(s.command, 'homunc help goals');
});
