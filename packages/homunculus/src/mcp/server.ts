// homunculus's MCP server: the pilot's playtest tools and the persona's turn protocol, over one store.
import { join, resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { TurnSchema } from '@dxts/core/brief.ts';
import { defaultComplete } from '@dxts/core/runners/choose.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { RUNS } from '@dxts/core/personas.ts';
import { FIXTURES_DIR, loadFixtures, loadFixtureSuite, taskFor, VARIANTS } from '@dxts/core/fixtures.ts';
import type { SuccessCheck, Task } from '@dxts/core/types.ts';
import type { PersonaRunRecord, RunStore } from '../runners/runs.ts';
import { CliJobs } from './jobs.ts';
import { buildFindings, successFlags } from '../report/findings.ts';
import { buildBrief, readSource } from '../report/brief.ts';
import { estimateBatch } from '../report/estimate.ts';
import { exportHandoff } from '../report/export.ts';
import { listGoals } from '../report/goals-list.ts';
import { listRuns } from '../report/runs-list.ts';

const Check: z.ZodType<SuccessCheck> = z.lazy(() => z.union([
  z.object({ kind: z.literal('url'), matches: z.string() }),
  z.object({ kind: z.literal('dom'), selector: z.string(), text: z.string().optional() }),
  z.object({ kind: z.literal('screen'), id: z.string().optional(), label: z.string().optional(), text: z.string().optional() }),
  z.object({ kind: z.literal('api'), request: z.string(), method: z.string().optional(), body: z.union([z.string(), z.array(z.string())]).optional(), status: z.number().int().optional() }),
  z.object({ kind: z.enum(['all', 'any']), checks: z.array(Check) }),
])) as z.ZodType<SuccessCheck>;

const INSTRUCTIONS = `homunculus playtests a web app with simulated people and checks success in code. You are the pilot: you start runs and read results, and never play a persona or tell one anything about the app. Journey: setup_playtests, user confirms drafts (list_goals says what's ready), smoke, estimate, run_goals (or playtest for smoke + run_goals), read handoff, export as HTML; after a fix, recheck; to package fixes, changes. Long tools return a job ID: call job_status with wait. Results are synthetic under stated limits, not user statements.`;
const LAUNCH = 'Then call run_persona with the run ID to play it in the clean room, and poll run_result.';

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const json = (v: unknown) => text(JSON.stringify(v, null, 2));

export function createServer(store: RunStore, complete?: Complete, o: { agentTools?: boolean } = {}): McpServer {
  const agentTools = o.agentTools ?? (process.env.DXTS_MCP_AGENT_TOOLS === '1' || process.env.HOMUNCULUS_MCP_AGENT_TOOLS === '1');
  const server = new McpServer({ name: 'homunculus', version: '0.1.0' }, agentTools ? {} : { instructions: INSTRUCTIONS });
  const cleanRoom = complete ?? defaultComplete();
  const jobs = new CliJobs(store.root);
  const job = async (args: (string | false | undefined)[]) => text(`Job ID: ${await jobs.start(args.filter((a): a is string => !!a))}\nPoll job_status with it.`);
  const flag = (name: string, v: string | number | undefined) => (v === undefined || v === '' ? [] : [`--${name}`, String(v)]);

  server.registerTool('setup_playtests', {
    description: 'Pilot. Step 1: drafts archetypes and goals from code and the running app into <dir>/dxts (or <dir>/homunculus) with the playtest scripts. Returns a job ID.',
    inputSchema: { baseUrl: z.string(), dir: z.string().optional(), landing: z.string().optional(), only: z.array(z.string()).optional() },
  }, async ({ baseUrl, dir, landing, only }) => job(['init', dir ?? '.', ...flag('base-url', baseUrl), ...flag('landing', landing), ...flag('only', only?.join(','))]));

  server.registerTool('smoke', {
    description: 'Pilot. Verifies every confirmed goal\'s start page loads, its first key element exists, and no check already holds at start. No model. Returns a job ID.',
    inputSchema: { goals: z.string(), baseUrl: z.string(), beforeEach: z.string().optional() },
  }, async ({ goals, baseUrl, beforeEach }) => job(['smoke', goals, ...flag('base-url', baseUrl), ...flag('before-each', beforeEach)]));

  server.registerTool('run_goals', {
    description: 'Pilot. Plays confirmed goals across ability profiles and seeds in the clean room; ends with findings.json and handoff. Returns a job ID.',
    inputSchema: {
      goals: z.string(), baseUrl: z.string(), abilities: z.array(z.string()).optional(), seeds: z.number().int().positive().optional(),
      only: z.array(z.string()).optional(), failedFrom: z.string().optional(), resume: z.string().optional(),
      beforeEach: z.string().optional(), code: z.string().optional(), maxCalls: z.number().int().positive().optional(),
    },
  }, async (o) => job(['goals', o.goals, ...flag('base-url', o.baseUrl), ...flag('abilities', o.abilities?.join(',')), ...flag('seeds', o.seeds), ...flag('goal', o.only?.join(',')),
    ...flag('failed-from', o.failedFrom), ...flag('resume', o.resume), ...flag('before-each', o.beforeEach), ...flag('code', o.code), ...flag('max-calls', o.maxCalls)]));

  server.registerTool('playtest', {
    description: 'Pilot. Runs smoke then run_goals as one background job. Returns a job ID.',
    inputSchema: {
      goals: z.string(), baseUrl: z.string(), abilities: z.array(z.string()).optional(), seeds: z.number().int().positive().optional(),
      only: z.array(z.string()).optional(), beforeEach: z.string().optional(), code: z.string().optional(),
    },
  }, async (o) => job(['playtest', o.goals, ...flag('base-url', o.baseUrl), ...flag('abilities', o.abilities?.join(',')), ...flag('seeds', o.seeds), ...flag('goal', o.only?.join(',')),
    ...flag('before-each', o.beforeEach), ...flag('code', o.code)]));

  server.registerTool('estimate', {
    description: 'Pilot. Estimates runs, model calls, minutes, and API dollars before running a batch.',
    inputSchema: { goals: z.string(), abilities: z.array(z.string()).optional(), seeds: z.number().int().positive().optional(), only: z.array(z.string()).optional() },
  }, async (o) => text(await estimateBatch(resolve(store.root, o.goals), { ...(o.only ? { only: o.only } : {}), ...(o.abilities ? { abilities: o.abilities } : {}), ...(o.seeds ? { seeds: o.seeds } : {}), runs: RUNS })));

  server.registerTool('list_goals', {
    description: 'Pilot. Lists archetypes and goals with readiness status.',
    inputSchema: { goals: z.string() },
  }, async ({ goals }) => json(await listGoals(resolve(store.root, goals))));

  server.registerTool('list_runs', {
    description: 'Pilot. Lists server jobs and recent results in the runs folder.',
    inputSchema: { all: z.boolean().optional() },
  }, async ({ all }) => { const r = await listRuns(RUNS); return json({ jobs: jobs.list(), results: RUNS, runs: all ? r : r.slice(0, 20) }); });

  server.registerTool('export', {
    description: 'Pilot. Exports a handoff as a self-contained HTML page.',
    inputSchema: { handoff: z.string().optional() },
  }, async ({ handoff }) => text(`Wrote ${await exportHandoff(RUNS, handoff ? resolve(store.root, handoff) : undefined)}`));

  server.registerTool('recheck', {
    description: 'Pilot. Replays a finding\'s goal and profile after a fix and returns GONE, REDUCED, STILL THERE or UNCLEAR. Returns a job ID.',
    inputSchema: { finding: z.string(), findings: z.string().optional(), url: z.string().optional(), maxCalls: z.number().int().positive().optional() },
  }, async ({ finding, findings, url, maxCalls }) => job(['recheck', finding, ...flag('findings', findings), ...flag('url', url), ...flag('max-calls', maxCalls)]));

  server.registerTool('changes', {
    description: 'Pilot. Builds a before-and-after PR showcase page, PR description, and optional cherry-picked branch from changes.yaml. Returns a job ID.',
    inputSchema: { file: z.string(), shots: z.boolean().optional(), only: z.array(z.string()).optional(), branch: z.string().optional(), out: z.string().optional() },
  }, async ({ file, shots, only, branch, out }) => job(['changes', file, shots ? '--shots' : undefined, ...flag('only', only?.join(',')), ...flag('branch', branch), ...flag('out', out)]));

  server.registerTool('job_status', {
    description: 'Pilot. Polls or waits on a background job.',
    inputSchema: { job: z.string(), wait: z.number().int().min(0).max(600).optional() },
  }, async ({ job: id, wait }) => json(await jobs.status(id, wait ?? 0)));

  server.registerTool('start_run', {
    description: `Pilot. Starts a single persona run. ${LAUNCH}`,
    inputSchema: {
      ability: z.string(),
      fixture: z.object({ id: z.string(), variant: z.enum(VARIANTS) }).optional(),
      task: z.object({ prompt: z.string(), startUrl: z.string(), success: Check, sideEffects: z.array(Check).optional(), maxActions: z.number().int().positive().default(25) }).optional(),
      archetype: z.string().optional(), jargon: z.array(z.string()).optional(), seed: z.string().optional(),
    },
  }, async (spec) => {
    if (!spec.fixture === !spec.task) throw new Error('give either fixture or task');
    let task: Task, archetype = spec.archetype, jargon = spec.jargon;
    if (spec.fixture) {
      const f = (await loadFixtures()).find((x) => x.id === spec.fixture!.id);
      if (!f) throw new Error(`no fixture ${spec.fixture.id}`);
      task = taskFor(f, spec.fixture.variant, '');
      archetype ??= join(FIXTURES_DIR, 'archetypes/returning-customer.yaml');
      jargon ??= (await loadFixtureSuite()).jargon;
    } else task = { id: 'task', ...spec.task! };
    const run = await store.startPersonaRun({ task, ability: spec.ability, ...(archetype ? { archetype } : {}),
      ...(jargon ? { jargon } : {}), ...(spec.seed ? { seed: spec.seed } : {}) });
    return text(`Run ID: ${run.id}\n${LAUNCH}`);
  });

  server.registerTool('findings', {
    description: 'Pilot. Ranked findings from finished persona runs.',
    inputSchema: { runs: z.array(z.string()).min(1) },
  }, async ({ runs }) => json(buildFindings(runs.map((r) => store.get(r)).filter((r): r is PersonaRunRecord => r.kind === 'persona'))));

  server.registerTool('handoff', {
    description: 'Pilot. Developer handoff Markdown from run IDs or a goals results file.',
    inputSchema: { runs: z.array(z.string()).optional(), results: z.string().optional(), code: z.string().optional(), project: z.string().optional() },
  }, async ({ runs, results, code, project }) => {
    if (results) return text(await jobs.brief(results, { ...(code ? { code } : {}), ...(project ? { project } : {}) }));
    if (!runs?.length) throw new Error('handoff needs runs or results');
    const rs = runs.map((r) => store.get(r)).filter((r): r is PersonaRunRecord => r.kind === 'persona');
    return text(buildBrief({ project: project ?? 'the app', runs: rs, findings: buildFindings(rs), flags: successFlags(rs), ...(code ? { code: { dir: code, files: await readSource(code) } } : {}) }));
  });

  server.registerTool('run_persona', {
    description: 'Pilot. Plays a persona or canary run in the clean room in the background. Poll run_result.',
    inputSchema: { run: z.string() },
  }, async ({ run }) => { store.drive(run, cleanRoom, 'clean room (claude -p)'); return text(`Running ${run}. Poll run_result.`); });

  server.registerTool('cancel_run', {
    description: 'Pilot. Cancels an unfinished run.',
    inputSchema: { run: z.string() },
  }, async ({ run }) => json({ id: run, status: (await store.cancel(run)).status }));

  server.registerTool('run_result', {
    description: 'Pilot. State and result of a run.',
    inputSchema: { run: z.string() },
  }, async ({ run }) => json(store.get(run)));

  if (!agentTools) return server;

  server.registerTool('start_canary', {
    description: `Pilot. Starts the clean-room leak canary check. ${LAUNCH}`,
    inputSchema: {},
  }, async () => text(`Run ID: ${(await store.startCanary()).id}\n${LAUNCH}`));

  server.registerTool('begin', {
    description: 'Persona. Call first with the run ID.',
    inputSchema: { run: z.string() },
  }, async ({ run }) => text(store.begin(run)));

  server.registerTool('act', {
    description: 'Persona. Your one turn.',
    inputSchema: { run: z.string(), turn: TurnSchema },
  }, async ({ run, turn }) => text(await store.act(run, turn)));

  return server;
}
