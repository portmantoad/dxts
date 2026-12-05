import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import { REPO } from '@dxts/core/personas.ts';
import { setupProject } from '../src/setup.ts';

let tmp: string;
before(async () => { tmp = await mkdtemp(join(tmpdir(), 'dxts-self-')); });
after(async () => { await rm(tmp, { recursive: true, force: true }); });

it('dxts setup writes peeper and homunculus MCP entries plus all three skills, keeping existing servers', async () => {
  const project = join(tmp, 'app');
  await rm(project, { recursive: true, force: true });
  const { mkdir } = await import('node:fs/promises');
  await mkdir(project, { recursive: true });
  await writeFile(join(project, '.mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
  const r = await setupProject(project);
  assert.deepEqual(r.mcp, { peeper: 'added', homunculus: 'added' });
  assert.deepEqual(r.skills, { cardshark: 'added', peeper: 'added', homunculus: 'added' });
  const mcp = JSON.parse(await readFile(join(project, '.mcp.json'), 'utf8'));
  assert.deepEqual(Object.keys(mcp.mcpServers).sort(), ['homunculus', 'other', 'peeper']);
  assert.equal(mcp.mcpServers.homunculus.env.DXTS_RUNS, 'dxts/runs');
  for (const s of ['cardshark', 'peeper', 'homunculus']) {
    assert.ok(existsSync(join(project, '.claude', 'skills', s, 'SKILL.md')), `missing skill ${s}`);
  }
  const again = await setupProject(project);
  assert.deepEqual(again.mcp, { peeper: 'unchanged', homunculus: 'unchanged' });
  assert.deepEqual(again.skills, { cardshark: 'unchanged', peeper: 'unchanged', homunculus: 'unchanged' });
});

it('dxts setup supports codex, gemini, and cursor skill/MCP layouts and --tools filtering', async () => {
  const codexDir = join(tmp, 'codex-app');
  await setupProject(codexDir, { agent: 'codex', tools: ['cardshark'] });
  assert.ok(existsSync(join(codexDir, '.agents', 'skills', 'cardshark', 'SKILL.md')));
  assert.ok(!existsSync(join(codexDir, '.mcp.json')), 'cardshark needs no MCP server');

  const cursorDir = join(tmp, 'cursor-app');
  await setupProject(cursorDir, { agent: 'cursor', tools: ['peeper'] });
  assert.ok(existsSync(join(cursorDir, '.cursor', 'mcp.json')));
  assert.ok(existsSync(join(cursorDir, '.cursor', 'skills', 'peeper', 'SKILL.md')));
});

it('enforces strict one-way package boundaries: zero cycles and zero bench imports in public packages', () => {
  const allowed: Record<string, Set<string>> = {
    core: new Set(),
    cardshark: new Set(['@dxts/core']),
    perceive: new Set(['@dxts/core']),
    peeper: new Set(['@dxts/core', '@dxts/perceive']),
    homunculus: new Set(['@dxts/core', '@dxts/perceive']),
    dxts: new Set(['@dxts/core', '@dxts/cardshark', '@dxts/peeper', '@dxts/homunc']),
  };
  const internalNames = ['@dxts/core', '@dxts/perceive', '@dxts/bench', '@dxts/cardshark', '@dxts/peeper', '@dxts/homunc', '@dxts/cli'];
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = join(d, e.name);
    return e.isDirectory() ? walk(p) : /\.(ts|mts|js|mjs)$/.test(e.name) ? [p] : [];
  });
  for (const [pkg, ok] of Object.entries(allowed)) {
    for (const file of walk(join(REPO, 'packages', pkg, 'src'))) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
        const spec = m[1]!;
        const hit = internalNames.find((n) => spec === n || spec.startsWith(`${n}/`));
        if (hit) assert.ok(ok.has(hit), `${pkg} (${file}) must not import ${hit}`);
      }
    }
  }
});
