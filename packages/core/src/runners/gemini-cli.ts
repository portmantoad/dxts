// Clean-room runner for Google Gemini CLI (`gemini -p --output-format json`): runs from an empty temp directory
// with stripped host environment so no repository context leaks into persona turns.
import { spawn } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { cleanEnv, roomDir, type CliOptions } from './claude-cli.ts';
import type { Complete } from './complete.ts';

export const GEMINI_BIN = process.env.DXTS_GEMINI_BIN ?? process.env.HOMUNCULUS_GEMINI_BIN ?? 'gemini';

const GEMINI_PASS = [
  'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENAI_USE_VERTEXAI', 'GOOGLE_GENAI_USE_GCA',
  'GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_LOCATION', 'GOOGLE_APPLICATION_CREDENTIALS',
];

export function geminiCleanEnv(from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = cleanEnv(from);
  for (const k of GEMINI_PASS) if (from[k] !== undefined) env[k] = from[k];
  for (const [k, v] of Object.entries(from)) if (k.startsWith('FAKE_GEMINI_')) env[k] = v;
  return env;
}

interface GeminiCliJson {
  response?: string;
  error?: { message?: string } | string | null;
}

function runGemini(bin: string, args: string[], cwd: string, stdin: string, timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: geminiCleanEnv() });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => { child.kill('SIGINT'); reject(new Error(`gemini -p timed out after ${timeoutMs} ms`)); }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.stdin.on('error', () => {});
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.stdin.end(stdin);
  });
}

export function geminiCliComplete(options: CliOptions = {}): Complete {
  const bin = options.bin ?? GEMINI_BIN;
  const model = options.model ?? 'gemini-4-neon';
  return async ({ system, user, images = [], schema }) => {
    const dir = await roomDir();
    try {
      const jsonSchema = z.toJSONSchema(schema, { target: 'draft-7' });
      const imgRefs: string[] = [];
      for (let i = 0; i < images.length; i++) {
        const name = `img-${i}.png`;
        await writeFile(join(dir, name), Buffer.from(images[i]!, 'base64'));
        imgRefs.push(`@${name}`);
      }
      const instruction = [
        system,
        '',
        'Answer with ONLY one valid JSON object matching this JSON Schema (no markdown fences, no prose):',
        JSON.stringify(jsonSchema),
        ...(imgRefs.length ? ['', `Attached image(s): ${imgRefs.join(' ')}`] : []),
      ].join('\n');

      const args = ['-m', model, '-p', instruction, '--output-format', 'json'];
      const { code, stdout, stderr } = await runGemini(bin, args, dir, user, options.timeoutMs ?? 300_000);
      if (code !== 0) {
        const why = (stderr || stdout).slice(0, 400).trim();
        if (/auth|login|api[_ -]?key|credential/i.test(why)) throw new Error(`the gemini CLI is not signed in (${why}): run \`gemini\` to sign in or set GEMINI_API_KEY`);
        throw new Error(`gemini -p exited ${code}: ${why}`);
      }
      const trimmed = stdout.trim();
      let replyText = trimmed;
      try {
        const envJson = JSON.parse(trimmed.slice(trimmed.indexOf('{'))) as GeminiCliJson;
        if (envJson.error) {
          const msg = typeof envJson.error === 'string' ? envJson.error : envJson.error.message ?? JSON.stringify(envJson.error);
          throw new Error(`gemini -p error: ${msg}`);
        }
        if (typeof envJson.response === 'string') replyText = envJson.response;
      } catch (e) {
        if ((e as Error).message.startsWith('gemini -p error:')) throw e;
      }
      const cleaned = replyText.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
      const start = cleaned.indexOf('{');
      if (start < 0) throw new Error(`no JSON in gemini reply: ${cleaned.slice(0, 200)}`);
      const parsed = schema.safeParse(JSON.parse(cleaned.slice(start, cleaned.lastIndexOf('}') + 1)));
      if (!parsed.success) throw new Error(`the reply does not match the schema: ${parsed.error.message.slice(0, 400)}`);
      return { value: parsed.data, model };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
