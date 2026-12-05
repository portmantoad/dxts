import { parseArgs } from 'node:util';
import { doctorChecks, setupProject, setupReport, type AgentKind, type ToolId } from './setup.ts';
import { help } from './help.ts';

const parsed = (() => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' },
        tools: { type: 'string' },
        agent: { type: 'string' },
      },
    });
  } catch (e) {
    console.error(`dxts: ${(e as Error).message.split('\n')[0]}. dxts --help lists the options.`);
    process.exit(2);
  }
})();

const [command, target] = parsed.positionals;
const VALID_TOOLS = new Set<ToolId>(['cardshark', 'peeper', 'homunculus']);
const VALID_AGENTS = new Set<AgentKind>(['claude', 'codex', 'gemini', 'cursor']);

if (!command || command === 'help' || parsed.values.help) {
  console.log(help());
} else if (command === 'setup') {
  const rawTools = parsed.values.tools?.split(',').map((t) => (t === 'homunc' ? 'homunculus' : t) as ToolId);
  if (rawTools?.some((t) => !VALID_TOOLS.has(t))) throw new Error(`--tools: choose from cardshark, peeper, homunculus`);
  const agent = (parsed.values.agent ?? 'claude') as AgentKind;
  if (!VALID_AGENTS.has(agent)) throw new Error(`--agent: choose from claude, codex, gemini, cursor`);
  console.log(setupReport(await setupProject(target ?? '.', { ...(rawTools ? { tools: rawTools } : {}), agent })));
} else if (command === 'doctor') {
  const checks = doctorChecks(target ?? '.');
  for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'TODO'} ${c.what}${c.fix ? `: ${c.fix}` : ''}`);
  if (checks.some((c) => !c.ok)) process.exitCode = 1;
} else {
  console.error(help());
  process.exitCode = 2;
}
