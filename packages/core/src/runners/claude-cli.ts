// The clean-room runner: each persona turn or review is a separate `claude -p` call on the user's own login.
// Each call runs from an empty temp directory: no git repository, CLAUDE.md, memory, tools or MCP servers. Nothing from
// the project can reach the model; host subagents leak it.
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { Complete } from './complete.ts';

export const CLAUDE_BIN = process.env.DXTS_CLAUDE_BIN ?? process.env.HOMUNCULUS_CLAUDE_BIN ?? 'claude';

// Host CLIs tell the model their working directory, so the path must name neither the project nor the user.
export const roomDir = () => mkdtemp(join(process.env.DXTS_ROOM_DIR ?? process.env.HOMUNCULUS_ROOM_DIR ?? tmpdir(), 'room-'));

export interface CliOptions {
  bin?: string;
  model?: string;
  effort?: 'low' | 'medium' | 'high';
  timeoutMs?: number;
}

interface CliResult {
  subtype?: string;
  is_error?: boolean;
  result?: string;
  structured_output?: unknown;
  modelUsage?: Record<string, unknown>;
}

// A minimal environment: a parent coding-agent session's identity (CLAUDE_CODE_USER_EMAIL, session and messaging IDs,
// proxy base URL) must not reach a persona.
const PASS = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'SHELL', 'TERM', 'XDG_CONFIG_HOME',
  'CLAUDE_CONFIG_DIR', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];
// On a cloud session (CLAUDE_CODE_REMOTE=true) the login is the session's own: the API's address, a token file, the
// proxy and certificates pass; its identity doesn't. DXTS_CLEANROOM_PASS / HOMUNCULUS_CLEANROOM_PASS names more, comma-separated.
const CLOUD_PASS = ['ANTHROPIC_BASE_URL', 'CLAUDE_SESSION_INGRESS_TOKEN_FILE', 'CLAUDE_CODE_REMOTE', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY',
  'https_proxy', 'http_proxy', 'no_proxy', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS', 'REQUESTS_CA_BUNDLE'];
const BLOCKED_IDENTITY = new Set(['CLAUDE_CODE_USER_EMAIL', 'CODEX_USER_EMAIL', 'GEMINI_USER_EMAIL']);

export function cleanEnv(from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1' };
  const extra = from.DXTS_CLEANROOM_PASS ?? from.HOMUNCULUS_CLEANROOM_PASS ?? '';
  const pass = [...PASS, ...(from.CLAUDE_CODE_REMOTE === 'true' ? CLOUD_PASS : []),
    ...extra.split(',').map((k) => k.trim()).filter((k) => k && !BLOCKED_IDENTITY.has(k))];
  for (const k of pass) if (from[k] !== undefined) env[k] = from[k];
  for (const [k, v] of Object.entries(from)) if (k.startsWith('FAKE_CLAUDE_')) env[k] = v;
  return env;
}

function run(bin: string, args: string[], cwd: string, stdin: string | null, timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: cleanEnv() });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => { child.kill('SIGINT'); reject(new Error(`claude -p timed out after ${timeoutMs} ms`)); }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.stdin.on('error', () => { /* the child exited early; its stderr says why */ });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    if (stdin !== null) child.stdin.end(stdin); else child.stdin.end();
  });
}

function valueOf(r: CliResult): unknown {
  if (r.structured_output !== undefined && r.structured_output !== null) return r.structured_output;
  const text = (r.result ?? '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  const start = text.indexOf('{');
  if (start < 0) throw new Error(`no JSON in the reply: ${text.slice(0, 200)}`);
  return JSON.parse(text.slice(start, text.lastIndexOf('}') + 1));
}

export function claudeCliComplete(options: CliOptions = {}): Complete {
  const bin = options.bin ?? CLAUDE_BIN;
  const model = options.model ?? 'claude-opus-5-5';
  return async ({ system, user, images = [], schema }) => {
    const dir = await roomDir();
    try {
      const jsonSchema = z.toJSONSchema(schema, { target: 'draft-7' });
      const args = ['-p', '--safe-mode', '--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence',
        '--system-prompt', `${system}\n\nAnswer with one JSON object that matches the schema you were given, and nothing else.`,
        '--model', model, '--effort', options.effort ?? 'medium', '--output-format', 'json', '--json-schema', JSON.stringify(jsonSchema)];
      let stdin: string;
      if (images.length) {
        // Image input needs stream-json in and out; the last output line is the same result object.
        args[args.indexOf('--output-format') + 1] = 'stream-json';
        args.push('--verbose', '--input-format', 'stream-json');
        stdin = `${JSON.stringify({ type: 'user', message: { role: 'user', content: [
          ...images.map((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } })),
          { type: 'text', text: user },
        ] } })}\n`;
      } else {
        stdin = user;
      }
      const { code, stdout, stderr } = await run(bin, args, dir, stdin, options.timeoutMs ?? 300_000);
      const lines = stdout.trim().split('\n');
      const lastLine = [...lines].reverse().find((l) => l.includes('"type":"result"')) ?? lines.at(-1) ?? '';
      let r: CliResult;
      try { r = JSON.parse(lastLine) as CliResult; } catch {
        const why = (stderr || stdout).slice(0, 400);
        if (/unknown option/i.test(why)) throw new Error(`this claude CLI is too old for the clean room (${why.trim()}): run \`claude update\``);
        throw new Error(`claude -p exited ${code} without a JSON result: ${why}`);
      }
      if (r.is_error || (r.subtype && r.subtype !== 'success')) {
        const why = (r.result || stderr || '').slice(0, 400);
        if (/authenticate|log ?in|oauth/i.test(why)) throw new Error(`the claude CLI is not signed in (${why.trim()}): run \`claude auth login\``);
        throw new Error(`claude -p failed${r.subtype && r.subtype !== 'success' ? ` (${r.subtype})` : ''}: ${why}`);
      }
      const parsed = schema.safeParse(valueOf(r));
      if (!parsed.success) throw new Error(`the reply does not match the schema: ${parsed.error.message.slice(0, 400)}`);
      const answeredBy = Object.keys(r.modelUsage ?? {})[0] ?? model;
      return { value: parsed.data, model: answeredBy };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
