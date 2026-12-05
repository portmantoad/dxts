// The main journey over MCP.
// Each tool runs the CLI command as a background job: one implementation, no MCP call that times out.
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { STOPPED_EXIT } from '../goals-run.ts';
import { RUNS } from '@dxts/core/personas.ts';
const BIN = resolve(fileURLToPath(import.meta.url), '../../../bin/homunc.mjs');

export interface JobStatus {
  job: string; command: string; status: 'running' | 'done' | 'stopped' | 'failed'; exitCode: number | null; seconds: number;
  wrote: string[];
  output: string;
  log: string;
}
const run = promisify(execFile);
interface Job { id: string; command: string; started: number; ended?: number; exitCode: number | null; log: string }

export class CliJobs {
  private readonly all = new Map<string, Job>();
  constructor(private readonly cwd: string = process.cwd(), private readonly runs: string = RUNS) {}

  async start(args: string[]): Promise<string> {
    const id = `job-${args[0]}-${randomBytes(3).toString('hex')}`;
    await mkdir(join(this.runs, 'jobs'), { recursive: true });
    const log = join(this.runs, 'jobs', `${id}.log`);
    const job: Job = { id, command: `homunc ${args.map((a) => (/[\s"']/.test(a) ? JSON.stringify(a) : a)).join(' ')}`, started: Date.now(), exitCode: null, log };
    this.all.set(id, job);
    const out = createWriteStream(log);
    const child = spawn(process.execPath, [BIN, ...args], { cwd: this.cwd, env: { ...process.env, DXTS_RUNS: this.runs, HOMUNCULUS_RUNS: this.runs }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.pipe(out, { end: false }); child.stderr.pipe(out, { end: false });
    child.on('close', (code) => { job.exitCode = code ?? 1; job.ended = Date.now(); out.end(); });
    child.on('error', (e) => { out.write(`\n${e.message}\n`); job.exitCode = 1; job.ended = Date.now(); out.end(); });
    return id;
  }

  async brief(results: string, o: { code?: string; project?: string }): Promise<string> {
    const args = [BIN, 'handoff', results, ...(o.code ? ['--code', o.code] : []), ...(o.project ? ['--project', o.project] : [])];
    const { stdout } = await run(process.execPath, args, { cwd: this.cwd, env: { ...process.env, DXTS_RUNS: this.runs, HOMUNCULUS_RUNS: this.runs } });
    const path = stdout.match(/Wrote the handoff: (\S+)/)?.[1];
    return path ? `${await readFile(path, 'utf8')}\n\n(Saved as ${path}.)` : stdout;
  }

  list(): { job: string; command: string; status: JobStatus['status']; seconds: number }[] {
    return [...this.all.values()].sort((a, b) => b.started - a.started).map((j) => ({ job: j.id, command: j.command,
      status: j.ended === undefined ? 'running' : j.exitCode === 0 ? 'done' : j.exitCode === STOPPED_EXIT ? 'stopped' : 'failed', seconds: Math.round(((j.ended ?? Date.now()) - j.started) / 1000) }));
  }

  /** wait is in seconds */
  async status(id: string, wait = 0): Promise<JobStatus> {
    const job = this.all.get(id);
    if (!job) throw new Error(`no job ${id} (jobs last as long as the MCP server)`);
    for (const until = Date.now() + wait * 1000; job.ended === undefined && Date.now() < until;) await new Promise((r) => setTimeout(r, 1000));
    const text = await readFile(job.log, 'utf8').catch(() => '');
    const wrote = [...text.matchAll(/Wrote (?:the handoff: )?(\S+?)(?:[.,:;]?(?:\s|$))/g)].map((m) => m[1]!);
    return { job: id, command: job.command, status: job.ended === undefined ? 'running' : job.exitCode === 0 ? 'done' : job.exitCode === STOPPED_EXIT ? 'stopped' : 'failed', exitCode: job.exitCode,
      seconds: Math.round(((job.ended ?? Date.now()) - job.started) / 1000), wrote: [...new Set(wrote)], output: text.trim().split('\n').slice(-40).join('\n'), log: job.log };
  }
}
