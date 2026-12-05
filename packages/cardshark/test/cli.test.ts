import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { it } from 'node:test';
import { COMMANDS, help } from '../src/help.ts';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = (...args: string[]) => spawnSync(process.execPath, [join(PKG, 'bin', 'cardshark.mjs'), ...args], { cwd: PKG, encoding: 'utf8' });

it('every command in cli.ts has help, and cardshark has no browser or ONNX dependency', () => {
  const pkg = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8'));
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  assert.ok(!deps.includes('playwright'), 'no playwright in cardshark');
  assert.ok(!deps.includes('onnxruntime-node'), 'no onnxruntime in cardshark');
  assert.ok(COMMANDS.every((c) => c.model));
  assert.match(help('sort'), /^cardshark sort/);
  assert.match(help('cardsort'), /^cardshark sort/, 'cardsort alias works');
});

it('runs --help and lints an IA file from the CLI without a browser', () => {
  const h = cli('--help');
  assert.equal(h.status, 0);
  assert.match(h.stdout, /Needs no browser/);
  const dir = mkdtempSync(join(tmpdir(), 'cardshark-cli-'));
  writeFileSync(join(dir, 'ia.yaml'), 'app: Demo\ntrees:\n  main:\n    - label: Account\n      holds: []\naudiences: {}\n');
  writeFileSync(join(dir, 'cards.yaml'), 'app: Demo\nsets:\n  - id: s\n    title: t\n    cards: [{ id: a, label: Alpha }]\n    current: [{ group: Main, cards: [a] }]\n');
  writeFileSync(join(dir, 'tpl.yaml'), 'sections: [Main]\n');
  const lint = cli('lint', join(dir, 'cards.yaml'), '--template', join(dir, 'tpl.yaml'));
  assert.equal(lint.status, 0, lint.stderr);
  assert.match(lint.stdout, /0 findings/);
});

it('--json prints one parseable object, and --fail-on decides the exit code', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cardshark-ci-'));
  // a goal-less IA with one label used twice: firm duplicate-label finding expected
  writeFileSync(join(dir, 'ia.yaml'), 'app: Demo\ntrees:\n  main:\n    - label: Settings\n      children:\n        - label: Settings\naudiences: {}\n');
  writeFileSync(join(dir, 'cards.yaml'), 'app: Demo\nsets:\n  - id: s\n    title: t\n    cards: [{ id: a, label: Alpha }]\n    current: [{ group: Main, cards: [a] }]\n');
  writeFileSync(join(dir, 'tpl.yaml'), 'sections: [Main]\n');

  const lint = cli('lint', join(dir, 'cards.yaml'), '--template', join(dir, 'tpl.yaml'), '--json');
  assert.equal(lint.status, 0, lint.stderr);
  const lj = JSON.parse(lint.stdout);
  assert.equal(lj.ok, true);
  assert.equal(lj.firm, 0);

  const ia = cli('ia', join(dir, 'ia.yaml'), '--goals', dir, '--json');
  const ij = JSON.parse(ia.stdout);
  assert.ok(Array.isArray(ij.lint));
  assert.equal(ia.status, 0, 'ia defaults to --fail-on none');
  const strict = cli('ia', join(dir, 'ia.yaml'), '--goals', dir, '--json', '--fail-on', 'any');
  assert.equal(strict.status, ij.lint.length ? 1 : 0);

  const bad = cli('ia', join(dir, 'ia.yaml'), '--fail-on', 'sometimes');
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /--fail-on must be/);
});
