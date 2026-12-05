// Claude Code with Playwright MCP, run in the clean room on a fixture page. The agent runs its own loop; success is
// checked against the requests the browser made.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, rm, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { chromium } from 'playwright';
import { CLAUDE_BIN, cleanEnv, roomDir } from '@dxts/core/runners/claude-cli.ts';
import { AGENT_SYSTEM } from '@dxts/core/brief.ts';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

// Logs every path and query requested. POST is answered like GET.
async function loggingServer(root: string): Promise<{ url: string; requests: string[]; close(): Promise<void> }> {
  const base = resolve(root), requests: string[] = [];
  const server = createServer(async (req, res) => {
    req.resume();
    const u = new URL(req.url ?? '/', 'http://x');
    requests.push(u.pathname + u.search);
    let file = normalize(join(base, decodeURIComponent(u.pathname)));
    if (!file.startsWith(base)) { res.writeHead(403).end(); return; }
    try {
      if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file));
    } catch { res.writeHead(404).end(); }
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const a = server.address();
  return { url: `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`, requests, close: () => new Promise((ok) => server.close(() => ok())) };
}

export interface RealAgentRun {
  outcome: 'success' | 'false_success' | 'gave_up' | 'out_of_budget' | 'error';
  said: 'done' | 'gave up' | 'unclear';
  reached: boolean;
  toolCalls: number;
  actions: number;
  turns: number;
  model: string;
  finalText: string;
  tools: string[];
  code: number;                    // browser_evaluate, browser_run_code_unsafe
  neededCode: boolean;
  error?: string;
}

const CODE = /^browser_(evaluate|run_code_unsafe|run_code)$/;

// A goal reached by running code in the page is flagged: no user should have to script a page.
export function classify(o: { tools: string[]; reached: boolean; said: RealAgentRun['said']; maxTurns: boolean }): Pick<RealAgentRun, 'outcome' | 'code' | 'neededCode'> {
  const code = o.tools.filter((t) => CODE.test(t)).length;
  const outcome = o.reached ? 'success' : o.maxTurns ? 'out_of_budget' : o.said === 'done' ? 'false_success' : 'gave_up';
  return { outcome, code, neededCode: o.reached && code > 0 };
}

const ACTING = /browser_(click|type|select_option|press_key|navigate|navigate_back|hover|drag|fill_form|file_upload|handle_dialog)$/;

function mcpCli(): string {
  const req = createRequire(import.meta.url);
  return join(dirname(req.resolve('@playwright/mcp/package.json')), 'cli.js');
}

export async function runRealAgent(o: { repo: string; startPath: string; prompt: string; success: RegExp; details?: Record<string, string>; maxTurns?: number; model?: string; timeoutMs?: number }): Promise<RealAgentRun> {
  const model = o.model ?? 'claude-opus-5-5';
  const server = await loggingServer(o.repo);
  const dir = await roomDir();
  try {
    // Playwright MCP's allow-list is no security boundary, so local ports that must never be touched are blocked too.
    const origin = new URL(server.url).origin;
    const mcp = { mcpServers: { playwright: { command: process.execPath, args: [mcpCli(), '--headless', '--isolated', '--executable-path', chromium.executablePath(),
      '--viewport-size', '1280,800', '--allowed-origins', origin, ...(process.env.DXTS_BLOCK_PORTS ? ['--blocked-origins', process.env.DXTS_BLOCK_PORTS.split(',').flatMap((p) => [`http://localhost:${p.trim()}`, `http://127.0.0.1:${p.trim()}`]).join(';')] : [])] } } };
    const system = `${AGENT_SYSTEM.split('\n\nRules:')[0]}\n\nUse the browser tools. When the request is done, or can't be done, stop and end your last message with a line "RESULT: done" or "RESULT: gave up".`;
    const details = o.details && Object.keys(o.details).length ? `\nDetails the user gave you for forms: ${Object.entries(o.details).map(([k, v]) => `${k}: ${v}`).join('; ')}.` : '';
    const user = `The user asked you: ${o.prompt.trim()}${details}\nStart at ${server.url}${o.startPath}`;
    // Not --safe-mode: it switches MCP servers off. --setting-sources project, from an empty folder, loads no user
    // settings or hooks. The account email still comes with the login.
    const args = ['-p', '--setting-sources', 'project', '--tools', '', '--strict-mcp-config', '--mcp-config', JSON.stringify(mcp), '--allowedTools', 'mcp__playwright',
      '--disable-slash-commands', '--no-session-persistence', '--system-prompt', system, '--model', model, '--max-turns', String(o.maxTurns ?? 40),
      '--output-format', 'stream-json', '--verbose'];
    const { stdout, stderr, code } = await new Promise<{ stdout: string; stderr: string; code: number | null }>((ok) => {
      const child = spawn(CLAUDE_BIN, args, { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], env: cleanEnv() });
      let out = '', err = '';
      const timer = setTimeout(() => child.kill('SIGTERM'), o.timeoutMs ?? 900_000);
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { err += d; });
      child.on('close', (c) => { clearTimeout(timer); ok({ stdout: out, stderr: err, code: c }); });
      child.stdin.end(user);
    });
    const events = stdout.split('\n').flatMap((l) => { try { return [JSON.parse(l) as Record<string, unknown>]; } catch { return []; } });
    const tools = events.filter((e) => e.type === 'assistant').flatMap((e) => ((e.message as { content?: { type: string; name?: string }[] })?.content ?? [])
      .filter((c) => c.type === 'tool_use').map((c) => (c.name ?? '').replace(/^mcp__playwright__/, '')));
    const result = events.find((e) => e.type === 'result') as { result?: string; num_turns?: number; subtype?: string; is_error?: boolean; modelUsage?: Record<string, unknown> } | undefined;
    const finalText = result?.result ?? '';
    const said = /RESULT:\s*done/i.test(finalText) ? 'done' : /RESULT:\s*gave up/i.test(finalText) ? 'gave up' : 'unclear';
    const reached = server.requests.some((r) => o.success.test(`${server.url}${r}`));
    const base = { said, reached, toolCalls: tools.length, actions: tools.filter((t) => ACTING.test(`browser_${t.replace(/^browser_/, '')}`)).length,
      turns: result?.num_turns ?? 0, model: Object.keys(result?.modelUsage ?? {})[0] ?? model, finalText: finalText.slice(-600), tools } as const;
    if (!result || (result.is_error && result.subtype !== 'error_max_turns')) {
      return { ...base, outcome: 'error', code: 0, neededCode: false, error: (result?.result || stderr || `exit ${code}`).slice(0, 400) };
    }
    return { ...base, ...classify({ tools, reached, said, maxTurns: result.subtype === 'error_max_turns' }) };
  } finally {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
}
