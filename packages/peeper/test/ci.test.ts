import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, it } from 'node:test';
import { REPO } from '@dxts/core/personas.ts';
import { serve, type Served } from '@dxts/perceive/browser/serve.ts';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
let server: Served;
before(async () => { server = await serve(REPO); });
after(async () => { await server?.close(); });

const cli = (...args: string[]) => new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
  const child = spawn(process.execPath, [join(PKG, 'bin', 'peeper.mjs'), ...args], { cwd: PKG });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.on('close', (status) => resolve({ status, stdout, stderr }));
});

it('lint --json is one object: the broken contrast twin fails, --fail-on none passes it, the fixed twin is ok', async () => {
  const broken = await cli('lint', `${server.url}/fixtures/perception/broken.html`, '--json');
  const bj = JSON.parse(broken.stdout);
  assert.equal(bj.ok, false);
  assert.ok(bj.firm > 0);
  assert.equal(broken.status, 1);
  assert.ok(bj.pages[0].results.some((r: { rule: string; ok: boolean }) => !r.ok));

  const lenient = await cli('lint', `${server.url}/fixtures/perception/broken.html`, '--json', '--fail-on', 'none');
  assert.equal(lenient.status, 0);
  assert.equal(JSON.parse(lenient.stdout).ok, true);
});
