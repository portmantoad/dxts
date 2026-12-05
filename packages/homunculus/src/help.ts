type Group = 'start' | 'results';
interface Command { name: string; args: string; what: string; model: string; group: Group; more?: string }

export const COMMANDS: Command[] = [
  { group: 'start', name: 'init', args: '<dir> --base-url http://localhost:3000 [--landing /] [--only src,README.md] [--notes notes.md] [--setup setup.yaml] [--out dir] [--again]', model: '3 calls, a few minutes',
    what: 'draft archetypes and goals from the code and the running app into <dir>/dxts (or <dir>/homunculus), with the playtest scripts' },
  { group: 'start', name: 'smoke', args: '<dir> --base-url … [--before-each "reset command"] [--goal id,…]', model: 'none',
    what: 'before a batch: every goal\'s start page loads, its first key element is there, and no check already holds at start' },
  { group: 'start', name: 'goals', args: '<dir> --base-url … [--list] [--estimate] [--abilities typical,teo] [--seeds 2] [--goal id,…] [--failed-from file] [--resume file] [--before-each "…"] [--code src] [--max-calls n]', model: '1 call per persona action (10 to 40 a run)',
    what: 'run confirmed goals against the running app in the clean room; ends with findings.json and the handoff' },
  { group: 'start', name: 'playtest', args: '<dir> --base-url … [--abilities typical,teo] [--seeds 2] [--goal id,…] [--before-each "…"] [--code src]', model: '1 call per persona action; estimates first',
    what: 'smoke and goals in one command, stopping if smoke fails' },
  { group: 'start', name: 'coverage', args: '<features.yaml> --base-url … --archetype <file> [--abilities …] [--needs here,data] [--seeds 3] [--runner decision] [--importance file.json]', model: '1 call per step and seed',
    what: 'walk every feature as a chain of first clicks to measure findability across the app' },
  { group: 'start', name: 'mcp', args: '', model: 'none (its tools say what they spend)',
    what: 'serve the homunculus MCP server over stdio for a coding agent (dxts setup writes this into .mcp.json)' },
  { group: 'results', name: 'runs', args: '[--all]', model: 'none',
    what: 'list batches, handoffs, findings, and MCP jobs in the results folder, newest first' },
  { group: 'results', name: 'findings', args: '[runs/goals-….json] [--no-audit]', model: 'none',
    what: 'ranked findings into runs/findings.json' },
  { group: 'results', name: 'handoff', args: '[runs/goals-….json] [--code <source dir>] [--goals <dir>] [--project name] [--out file]', model: 'none',
    what: 'developer handoff: results per goal and profile, findings grouped by control and ranked, with source locations' },
  { group: 'results', name: 'export', args: '[handoff.md | runs/goals-….json] [--out report.html]', model: 'none',
    what: 'export the handoff as one self-contained printable HTML page' },
  { group: 'results', name: 'improvements', args: '[--wording] [--max-calls n]', model: 'none (--wording: a few calls)',
    what: 'suggested visual or wording changes per finding, measured by the what-if Audit' },
  { group: 'results', name: 'recheck', args: '<finding> [--findings runs/findings.json] [--url <start page>] [--max-calls n]', model: '1 call per persona action, old seeds + 3 new',
    what: 'after a fix: replay the finding\'s goal and profile and report GONE, REDUCED, STILL THERE or UNCLEAR' },
  { group: 'results', name: 'changes', args: '<changes.yaml> [--shots] [--only id,…] [--branch name] [--out dir]', model: 'none',
    what: 'before-and-after ringed screenshots, metric diffs, PR description, and optional cherry-picked branch' },
];

const GROUPS: [Group, string][] = [['start', 'Playtest a project, in order'], ['results', 'Results and fixes']];
const wrap = (t: string, indent: string, width = 100) => t.split(' ').reduce<string[]>((ls, w) => {
  if (ls.length && (ls.at(-1)! + ' ' + w).length <= width) ls[ls.length - 1] += ' ' + w; else ls.push(ls.length ? indent + w : w);
  return ls;
}, []).join('\n');
const PAD = 16;
const line = (c: Command) => `${wrap(`  ${c.name.padEnd(PAD - 2)} ${c.what}`, ' '.repeat(PAD + 1))}\n${' '.repeat(PAD + 1)}model: ${c.model}`;

export function help(topic?: string): string {
  if (topic) {
    const c = COMMANDS.find((x) => x.name === topic);
    if (!c) return `homunc: no command "${topic}".\n\n${help()}`;
    return [`homunc ${c.name} ${c.args}`.trim(), '', wrap(c.what[0]!.toUpperCase() + c.what.slice(1) + '.', ''), `Model: ${c.model}.`,
      ...(c.more ? ['', wrap(c.more, '')] : [])].join('\n');
  }
  return [
    'homunc: persona playtests of a running web app. Simulated people with stated abilities try real goals;',
    'success is checked in code. Only point it at a local or staging build with test data.',
    'For pre-UI card sorts & IA see cardshark; for single-screen lint & components see peeper; for agent setup run dxts setup.',
    '',
    ...GROUPS.flatMap(([g, title]) => [`${title}:`, ...COMMANDS.filter((c) => c.group === g).map(line), '']),
    'homunc help <command> for options.',
  ].join('\n');
}
