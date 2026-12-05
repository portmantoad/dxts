// Clean-room runner for OpenAI Codex CLI (`codex exec`): runs from an empty temp directory outside any git repo,
// read-only sandboxed, ephemeral (no rollout history), with a strict JSON output schema.
import { spawn } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { cleanEnv, roomDir, type CliOptions } from './claude-cli.ts';
import type { Complete } from './complete.ts';

export const CODEX_BIN = process.env.DXTS_CODEX_BIN ?? process.env.HOMUNCULUS_CODEX_BIN ?? 'codex';

const CODEX_PASS = ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_ORG_ID', 'OPENAI_PROJECT_ID', 'CODEX_HOME'];

export function codexCleanEnv(from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = cleanEnv(from);
  for (const k of CODEX_PASS) if (from[k] !== undefined) env[k] = from[k];
  for (const [k, v] of Object.entries(from)) if (k.startsWith('FAKE_CODEX_')) env[k] = v;
  return env;
}

function runCodex(bin: string, args: string[], cwd: string, stdin: string, timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: codexCleanEnv() });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => { child.kill('SIGINT'); reject(new Error(`codex exec timed out after ${timeoutMs} ms`)); }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.stdin.on('error', () => {});
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.stdin.end(stdin);
  });
}

export function codexCliComplete(options: CliOptions = {}): Complete {
  const bin = options.bin ?? CODEX_BIN;
  const model = options.model ?? 'gpt-6.2-sol';
  const effort = options.effort ?? 'medium';
  return async ({ system, user, images = [], schema }) => {
    const dir = await roomDir();
    try {
      const schemaPath = join(dir, 'schema.json');
      const outPath = join(dir, 'out.json');
      const jsonSchema = z.toJSONSchema(schema, { target: 'draft-7' });
      await writeFile(schemaPath, JSON.stringify(jsonSchema));

      const args = [
        'exec',
        '--ephemeral',
        '--skip-git-repo-check',
        '--sandbox', 'read-only',
        '--output-schema', schemaPath,
        '-o', outPath,
        '-m', model,
        '-c', `model_reasoning_effort="${effort}"`,
      ];

      for (let i = 0; i < images.length; i++) {
        const imgPath = join(dir, `img-${i}.png`);
        await writeFile(imgPath, Buffer.from(images[i]!, 'base64'));
        args.push('-i', imgPath);
      }
      args.push('-');

      const prompt = `${system}\n\nAnswer with one JSON object that matches the output schema, and nothing else.\n\n---\n\n${user}`;
      const { code, stdout, stderr } = await runCodex(bin, args, dir, prompt, options.timeoutMs ?? 300_000);
      if (code !== 0) {
        const why = (stderr || stdout).slice(0, 400).trim();
        if (/login|auth|api[_ -]?key/i.test(why)) throw new Error(`the codex CLI is not signed in (${why}): run \`codex login\``);
        throw new Error(`codex exec exited ${code}: ${why}`);
      }
      let rawText = '';
      try { rawText = await readFile(outPath, 'utf8'); } catch { rawText = stdout; }
      const cleaned = rawText.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
      const start = cleaned.indexOf('{');
      if (start < 0) throw new Error(`codex exec produced no JSON: ${(cleaned || stderr).slice(0, 200)}`);
      const parsed = schema.safeParse(JSON.parse(cleaned.slice(start, cleaned.lastIndexOf('}') + 1)));
      if (!parsed.success) throw new Error(`the reply does not match the schema: ${parsed.error.message.slice(0, 400)}`);
      return { value: parsed.data, model };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
