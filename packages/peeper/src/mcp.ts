// Peeper's MCP server: single-screen lint, components, audit, what-if, first-click, review, and design loops.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { TurnSchema } from '@dxts/core/brief.ts';
import { defaultComplete } from '@dxts/core/runners/choose.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { checkFocus } from './focus.ts';
import { checkSheet, sheetReport } from './sheet.ts';
import { DesignLoops } from './loop.ts';
import { ReviewSchema, ReviewStore } from './review/store.ts';
import { openSettled } from '@dxts/perceive/browser/session.ts';

const INSTRUCTIONS = `peeper checks single screens, components, and design systems. Tools without a model: lint (contrast, type scale, palette, spacing, entry point, primary action, focus), components (Tab, focus ring, menus, sliders, names, narrow fit), audit (chance of noticing key elements), whatif (simulated single-element fixes). Tools with a clean-room model: start_first_click / run_first_click, start_review / start_comparison / run_review, and start_loop / loop_round / loop_status / finish_loop. Findings are synthetic measurements under stated limits.`;

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const json = (v: unknown) => text(JSON.stringify(v, null, 2));

export function createNitpickerServer(store: ReviewStore, complete?: Complete, o: { agentTools?: boolean } = {}): McpServer {
  const agentTools = o.agentTools ?? process.env.HOMUNCULUS_MCP_AGENT_TOOLS === '1';
  const server = new McpServer({ name: 'peeper', version: '0.1.1' }, agentTools ? {} : { instructions: INSTRUCTIONS });
  const cleanRoom = complete ?? defaultComplete();
  const loops = new DesignLoops(store, cleanRoom, store.recordDir);

  server.registerTool('lint', {
    description: 'Design lint for a live page: contrast, font sizes, palette, spacing, single entry point, distinct primary action, visible focus. No model.',
    inputSchema: { url: z.string() },
  }, async ({ url }) => {
    const res = await store.lint(url);
    const context = await (await store.browse()).newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const page = await context.newPage();
      await openSettled(page, await store.resolve(url));
      const focus = await checkFocus(page);
      res.push({ rule: 'focus-visible', ok: !focus.missing.length, message: focus.missing.length ? `${focus.missing.length} of ${focus.stops.length} Tab stops show no focus` : `all ${focus.stops.length} Tab stops show their focus`,
        evidence: focus.missing.map((m) => `${m.selector} "${m.label}"`), suggestions: focus.missing.length ? ['a visible outline (or a box-shadow or background change) on :focus-visible'] : [] });
    } finally { await context.close(); }
    return json(res);
  });

  server.registerTool('components', {
    description: 'Checks every component on a page without a model: focus ring (2 px at 3:1), Tab reachability, menus on Tab/Escape, sliders on arrows, screen-reader names, narrow-size overflow, design lint.',
    inputSchema: { url: z.string(), sizes: z.array(z.string()).optional(), line: z.number().optional() },
  }, async ({ url, sizes, line }) => {
    const context = await (await store.browse()).newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const page = await context.newPage();
      await openSettled(page, await store.resolve(url));
      const parsedSizes = sizes?.map((s) => { const [w, h] = s.split('x').map(Number); return { width: w!, height: h! }; });
      return text(sheetReport(await checkSheet(page, { ...(parsedSizes ? { sizes: parsedSizes } : {}), ...(line ? { line } : {}) })));
    } finally { await context.close(); }
  });

  server.registerTool('audit', {
    description: 'Deterministic attention Audit of a page for an ability profile: chance of noticing and reading key elements in the first glance and within 3 s over 1,000 draws. No model.',
    inputSchema: { url: z.string(), ability: z.string(), keySelectors: z.array(z.string()) },
  }, async ({ url, ability, keySelectors }) => {
    const r = await store.auditUrl(url, ability, keySelectors);
    return json({ ability: r.ability, keys: r.keys, readsFirst: r.readsFirst.fixations.map((f, i) => `${i + 1}. ${f.newlyLegible.join(' · ') || '—'}`) });
  });

  server.registerTool('whatif', {
    description: 'Simulates single-element visual fixes (larger text, 4.5:1 contrast, filled button, moved higher) and ranks their gain in noticeability. No model.',
    inputSchema: { url: z.string(), ability: z.string(), selector: z.string() },
  }, async ({ url, ability, selector }) => json(await store.whatIf(url, ability, selector)));

  server.registerTool('start_first_click', {
    description: 'Starts a first-click test: one glance at a page as an ability profile sees it, then one choice. Call run_first_click with the run ID and poll run_result.',
    inputSchema: { url: z.string(), ability: z.string(), goal: z.string(), keySelectors: z.array(z.string()).optional(), seed: z.string().optional() },
  }, async (spec) => text(`Run ID: ${(await store.startFirstClick(spec)).id}\nCall run_first_click with it, then poll run_result.`));

  server.registerTool('run_first_click', {
    description: 'Plays a first-click run in the clean room in the background. Poll run_result.',
    inputSchema: { run: z.string() },
  }, async ({ run }) => { store.drive(run, cleanRoom, 'clean room (claude -p)'); return text(`Running ${run}. Poll run_result.`); });

  server.registerTool('start_review', {
    description: 'Starts a clean-room design review of a page. Call run_review with the run ID and poll run_result.',
    inputSchema: { url: z.string(), brief: z.string().optional() },
  }, async (spec) => text(`Run ID: ${(await store.startReview(spec)).id}\nCall run_review with it, then poll run_result.`));

  server.registerTool('start_comparison', {
    description: 'Starts a comparison of two screen versions across design dimensions. Call run_review and poll run_result.',
    inputSchema: { first: z.string(), second: z.string(), brief: z.string().optional() },
  }, async (spec) => text(`Run ID: ${(await store.startComparison(spec)).id}\nCall run_review with it, then poll run_result.`));

  server.registerTool('run_review', {
    description: 'Plays a design review or comparison in the clean room in the background. Poll run_result.',
    inputSchema: { run: z.string() },
  }, async ({ run }) => { store.drive(run, cleanRoom, 'clean room (claude -p)'); return text(`Reviewing ${run}. Poll run_result.`); });

  server.registerTool('run_result', {
    description: 'The state and result of a first-click, review, or comparison run.',
    inputSchema: { run: z.string() },
  }, async ({ run }) => {
    const r = store.getRun(run);
    const { ...copy } = r as typeof r & { screenshot?: string; screenshots?: string[] };
    if ('screenshot' in copy) delete copy.screenshot;
    if ('screenshots' in copy) delete copy.screenshots;
    return json(copy);
  });

  server.registerTool('start_loop', {
    description: 'Starts an iterative design loop with a held-out ability profile.',
    inputSchema: { abilities: z.array(z.string()), keySelectors: z.array(z.string()), heldOut: z.object({ ability: z.string(), keySelectors: z.array(z.string()).optional() }), brief: z.string().optional() },
  }, async (spec) => text(`Loop ID: ${loops.start(spec)}`));

  server.registerTool('loop_round', {
    description: 'Runs one round of lint, Audit, and design review on a version URL.',
    inputSchema: { loop: z.string(), url: z.string() },
  }, async ({ loop, url }) => text(loops.round(loop, url)));

  server.registerTool('loop_status', {
    description: 'Status and findings of a design loop.',
    inputSchema: { loop: z.string() },
  }, async ({ loop }) => json(loops.status(loop)));

  server.registerTool('finish_loop', {
    description: 'Picks the best round and checks the held-out profile once.',
    inputSchema: { loop: z.string() },
  }, async ({ loop }) => json(await loops.finish(loop)));

  if (!agentTools) return server;

  server.registerTool('begin', {
    description: 'Persona. Call first with the run ID.',
    inputSchema: { run: z.string() },
  }, async ({ run }) => text(store.begin(run)));

  server.registerTool('act', {
    description: 'Persona. Submit one turn.',
    inputSchema: { run: z.string(), turn: TurnSchema },
  }, async ({ run, turn }) => text(await store.act(run, turn)));

  server.registerTool('review_inputs', {
    description: 'Reviewer. Call first with the run ID.',
    inputSchema: { run: z.string() },
  }, async ({ run }) => {
    const { text: t, image } = store.reviewInputs(run);
    return { content: [{ type: 'text' as const, text: t }, { type: 'image' as const, data: image, mimeType: 'image/png' }] };
  });

  server.registerTool('submit_review', {
    description: 'Reviewer. Submit your review once.',
    inputSchema: { run: z.string(), review: ReviewSchema },
  }, async ({ run, review }) => json(await store.submitReview(run, review)));

  return server;
}

export async function startNitpickerMcp(): Promise<void> {
  const store = new ReviewStore();
  const server = createNitpickerServer(store);
  const close = () => { void store.close().finally(() => process.exit(0)); };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
  await server.connect(new StdioServerTransport());
}
