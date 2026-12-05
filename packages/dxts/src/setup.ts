// `dxts setup [dir]`: wires cardshark, peeper, and homunculus MCP servers & skills into a project for its coding agent.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { REPO } from '@dxts/core/personas.ts';
import { CLAUDE_BIN } from '@dxts/core/runners/claude-cli.ts';
import { CODEX_BIN } from '@dxts/core/runners/codex-cli.ts';
import { GEMINI_BIN } from '@dxts/core/runners/gemini-cli.ts';
import { dxtsVar, envLocal } from '@dxts/core/runners/choose.ts';

export type ToolId = 'cardshark' | 'peeper' | 'homunculus';
export type AgentKind = 'claude' | 'codex' | 'gemini' | 'cursor';

export interface SetupOptions {
  tools?: ToolId[];
  agent?: AgentKind;
}

export interface SetupResult {
  dir: string;
  agent: AgentKind;
  mcpFile: string;
  skillsRoot: string;
  mcp: Record<string, 'added' | 'updated' | 'unchanged'>;
  skills: Record<string, 'added' | 'updated' | 'unchanged'>;
  checks: { what: string; ok: boolean; fix?: string }[];
}

const onPath = (bin: string) => { try { execFileSync('/bin/sh', ['-c', `command -v ${bin}`], { stdio: 'pipe' }); return true; } catch { return false; } };

export function installedGlobally(pathEnv = process.env.PATH ?? '', binName = 'homunc'): boolean {
  try {
    const at = execFileSync('/bin/sh', ['-c', `command -v ${binName}`], { stdio: 'pipe', env: { ...process.env, PATH: pathEnv } }).toString().trim();
    return !!at && !new RegExp(`/node_modules/\\.bin/${binName}$`).test(at);
  } catch { return false; }
}

function locatePackageDir(pkgName: string, workspaceSubdir: string): string {
  const ws = join(REPO, 'packages', workspaceSubdir);
  if (existsSync(join(ws, 'package.json'))) return ws;
  const req = createRequire(import.meta.url);
  return dirname(req.resolve(`${pkgName}/package.json`));
}

function agentPaths(dir: string, agent: AgentKind): { mcpFile: string; skillsRoot: string } {
  if (agent === 'cursor') return { mcpFile: join(dir, '.cursor', 'mcp.json'), skillsRoot: join(dir, '.cursor', 'skills') };
  if (agent === 'codex') return { mcpFile: join(dir, '.mcp.json'), skillsRoot: join(dir, '.agents', 'skills') };
  if (agent === 'gemini') return { mcpFile: join(dir, '.mcp.json'), skillsRoot: join(dir, '.agent', 'skills') };
  return { mcpFile: join(dir, '.mcp.json'), skillsRoot: join(dir, '.claude', 'skills') };
}

export function doctorChecks(dir = process.cwd()): SetupResult['checks'] {
  const checks: SetupResult['checks'] = [];
  checks.push(existsSync(chromium.executablePath())
    ? { what: "Playwright's Chromium", ok: true }
    : { what: "Playwright's Chromium", ok: false, fix: `node "${join(dirname(createRequire(import.meta.url).resolve('playwright/package.json')), 'cli.js')}" install chromium` });

  const env = envLocal(process.env, join(dir, '.env.local'));
  const cliVer = (bin: string) => { try { return execFileSync(bin, ['--version'], { encoding: 'utf8', stdio: 'pipe' }).trim().split('\n')[0] ?? ''; } catch { return ''; } };
  const foundClis = [
    ['claude', cliVer(CLAUDE_BIN)],
    ['codex', cliVer(CODEX_BIN)],
    ['gemini', cliVer(GEMINI_BIN)],
  ].filter(([, v]) => v);
  const foundApis = (['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY'] as const)
    .filter((k) => !!dxtsVar(env, k))
    .map((k) => k.replace('_API_KEY', '').toLowerCase());
  if (dxtsVar(env, 'OLLAMA_BASE_URL') || dxtsVar(env, 'RUNNER') === 'ollama') foundApis.push('ollama');
  checks.push(foundClis.length
    ? { what: `clean-room CLI (${foundClis.map(([n, v]) => `${n}: ${v}`).join(', ')})`, ok: true }
    : foundApis.length
      ? { what: `API runner configured (${foundApis.join(', ')})`, ok: true }
      : { what: 'model runner (claude / codex / gemini CLI or DXTS_*_API_KEY)', ok: false, fix: 'sign in to claude, codex, or gemini CLI, or set DXTS_RUNNER=anthropic|openai|gemini-api|openrouter|ollama with DXTS_<PROVIDER>_API_KEY and DXTS_API_BUDGET_USD in .env.local' });
  return checks;
}

export async function setupProject(dirArg = '.', opts: SetupOptions = {}): Promise<SetupResult> {
  const dir = resolve(dirArg);
  const tools: ToolId[] = opts.tools ?? ['cardshark', 'peeper', 'homunculus'];
  const agent: AgentKind = opts.agent ?? 'claude';
  const { mcpFile, skillsRoot } = agentPaths(dir, agent);

  const runsRel = existsSync(join(dir, 'homunculus')) && !existsSync(join(dir, 'dxts')) ? 'homunculus/runs' : 'dxts/runs';
  const mcpState: SetupResult['mcp'] = {};
  const mcpTools = tools.filter((t): t is 'peeper' | 'homunculus' => t === 'peeper' || t === 'homunculus');

  if (mcpTools.length) {
    const mcpDoc = existsSync(mcpFile) ? JSON.parse(await readFile(mcpFile, 'utf8')) as { mcpServers?: Record<string, unknown> } : {};
    mcpDoc.mcpServers = { ...(mcpDoc.mcpServers ?? {}) };
    let wroteMcp = false;
    for (const tool of mcpTools) {
      const binName = tool === 'homunculus' ? 'homunc' : 'peeper';
      const pkgName = tool === 'homunculus' ? '@dxts/homunc' : '@dxts/peeper';
      const pkgDir = locatePackageDir(pkgName, tool);
      const cmd = installedGlobally(process.env.PATH, binName)
        ? [binName, 'mcp']
        : [onPath('node') ? 'node' : process.execPath, join(pkgDir, 'bin', `${binName}.mjs`), 'mcp'];
      const entry = { command: cmd[0], args: cmd.slice(1), env: { DXTS_RUNS: runsRel, HOMUNCULUS_RUNS: runsRel } };
      const before = JSON.stringify(mcpDoc.mcpServers[tool]);
      mcpDoc.mcpServers[tool] = entry;
      const state = before === undefined ? 'added' : before === JSON.stringify(entry) ? 'unchanged' : 'updated';
      mcpState[tool] = state;
      if (state !== 'unchanged') wroteMcp = true;
    }
    if (wroteMcp) {
      await mkdir(dirname(mcpFile), { recursive: true });
      await writeFile(mcpFile, `${JSON.stringify(mcpDoc, null, 2)}\n`);
    }
  }

  const skillState: SetupResult['skills'] = {};
  for (const tool of tools) {
    const pkgName = tool === 'homunculus' ? '@dxts/homunc' : `@dxts/${tool}`;
    const pkgDir = locatePackageDir(pkgName, tool);
    const src = join(pkgDir, 'skills', tool, 'SKILL.md');
    const dst = join(skillsRoot, tool, 'SKILL.md');
    const had = existsSync(dst) ? await readFile(dst, 'utf8') : undefined;
    const ours = await readFile(src, 'utf8');
    const state = had === undefined ? 'added' : had === ours ? 'unchanged' : 'updated';
    skillState[tool] = state;
    if (state !== 'unchanged' && resolve(dst) !== resolve(src)) {
      await mkdir(dirname(dst), { recursive: true });
      await copyFile(src, dst);
    }
  }

  return { dir, agent, mcpFile, skillsRoot, mcp: mcpState, skills: skillState, checks: doctorChecks(dir) };
}

export function setupReport(r: SetupResult): string {
  return [
    `dxts setup in ${r.dir} (agent: ${r.agent}):`,
    ...Object.entries(r.mcp).map(([k, v]) => `  ${r.mcpFile}: ${k} MCP server ${v}`),
    ...Object.entries(r.skills).map(([k, v]) => `  ${r.skillsRoot}/${k}/SKILL.md: ${v}`),
    ...r.checks.map((c) => `  ${c.ok ? 'ok  ' : 'TODO'} ${c.what}${c.fix ? `: ${c.fix}` : ''}`),
    '',
    'Tools ready: cardshark (pre-UI structure), peeper (screen & token checks), homunc (persona playtests).',
  ].join('\n');
}
