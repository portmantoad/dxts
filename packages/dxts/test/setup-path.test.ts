// `homunc mcp` only when homunc is installed globally, not when it is on the path through node_modules/.bin, as under
// `npx homunc setup`.
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { installedGlobally } from '../src/setup.ts';

it('homunc counts as installed only off a node_modules/.bin', () => {
  const root = mkdtempSync(join(tmpdir(), 'homunc-path-'));
  const fake = (dir: string) => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'homunc'), '#!/bin/sh\n'); chmodSync(join(dir, 'homunc'), 0o755); return dir; };
  const local = fake(join(root, 'proj', 'node_modules', '.bin')), global = fake(join(root, 'bin'));
  assert.equal(installedGlobally(`${local}:/usr/bin:/bin`), false, 'only the project\'s copy, as under npx');
  assert.equal(installedGlobally(`${global}:/usr/bin:/bin`), true);
  assert.equal(installedGlobally('/usr/bin:/bin'), false, 'not on the path at all');
});
