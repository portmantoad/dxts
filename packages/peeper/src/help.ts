interface Command { name: string; args: string; what: string; model: string; more?: string }

export const COMMANDS: Command[] = [
  { name: 'lint', args: '<url> [--grid 24x12x24] [--json] [--fail-on firm|any|none]', model: 'none',
    what: 'visual design lint: contrast, font sizes, palette, spacing, single entry point, primary action, visible focus, and optional baseline/column grid alignment' },
  { name: 'components', args: '<url> [--sizes 640x400,900x600] [--line 16] [--json] [--fail-on firm|any|none]', model: 'none',
    what: 'every component\'s focus ring, Tab reachability, menus on Tab/Escape, slider arrows, names and narrow-screen overflow' },
  { name: 'clutter', args: '<url> [--ability marguerite] [--key selector,…] [--draws 200] [--json] [--fail-on firm|any|none]', model: 'none',
    what: 'how much visual attention non-essential elements steal from key controls, and the order things are noticed',
    more: 'With --fail-on, elements in the way of a key control count as firm and elements not earning their place as soft. Default: never fails.' },
  { name: 'whatif', args: '<url> --key <selector> [--ability marguerite]', model: 'none',
    what: 'simulate single-element fixes (larger text, 4.5:1 contrast, filled button, moved higher) and rank noticeability gains' },
  { name: 'first-click', args: '<url> --goal "…" [--key selector,…] [--ability marguerite] [--seeds 3] [--patch file.js] [--archetype file.yaml] [--runner decision]', model: '1 call per seed',
    what: 'one glance and one choice toward a goal on a live page' },
  { name: 'layouts', args: '<layouts.yaml> [--confirm 2] [--seeds 3] [--max-calls 300]', model: 'decision model ($0.0001/click); --confirm: persona calls',
    what: 'rank movable block arrangements on a screen by first-click probability, and optionally confirm the top layouts with personas' },
  { name: 'review', args: '<url> [--against <url>] [--max-calls n]', model: '1 call (2 to compare)',
    what: 'grounded designer critique citing measured facts, or order-swapped A/B comparison of two screen versions' },
  { name: 'impression', args: '<url | file.png> [--seeds 3] [--hoped Calm,Clear] [--feared Busy,Dated] [--summary "…"]', model: '1 call per seed',
    what: 'five-second first-impression test: gut reaction, trust rating and five Microsoft reaction cards' },
  { name: 'words', args: '<url | runs/goals-….json,…> [--goals dir] [--out file]', model: 'none',
    what: 'check page labels against plain-word lists and user vocabulary (or compare words sought in playtest runs against pages)' },
  { name: 'system', args: '<file.tokens.json | dir> [--css components.css] [--prose prose.md] [--specimens dir --key screen:sel,…] [--out dir]', model: 'none',
    what: 'compile and lint DTCG design tokens (tokens.css, raw-CSS lint, DESIGN.md, median-look lint, or compare token sets on specimen screens)' },
  { name: 'mcp', args: '', model: 'none (tools say what they spend)',
    what: 'serve peeper\'s MCP server over stdio for a coding agent' },
];

const wrap = (t: string, indent: string, width = 100) => t.split(' ').reduce<string[]>((ls, w) => {
  if (ls.length && (ls.at(-1)! + ' ' + w).length <= width) ls[ls.length - 1] += ' ' + w; else ls.push(ls.length ? indent + w : w);
  return ls;
}, []).join('\n');
const PAD = 15;
const line = (c: Command) => `${wrap(`  ${c.name.padEnd(PAD - 2)} ${c.what}`, ' '.repeat(PAD + 1))}\n${' '.repeat(PAD + 1)}model: ${c.model}`;

export function help(topic?: string): string {
  const aliases: Record<string, string> = { design: 'system', sheet: 'components' };
  const key = topic ? (aliases[topic] ?? topic) : undefined;
  if (key) {
    const c = COMMANDS.find((x) => x.name === key);
    if (!c) return `peeper: no command "${topic}".\n\n${help()}`;
    return [`peeper ${c.name} ${c.args}`.trim(), '', wrap(c.what[0]!.toUpperCase() + c.what.slice(1) + '.', ''), `Model: ${c.model}.`,
      ...(c.more ? ['', wrap(c.more, '')] : [])].join('\n');
  }
  return [
    'peeper: single-screen visual lint, component stress tests, attention clutter, first-click, design tokens and screen critique.',
    '',
    'Commands:',
    ...COMMANDS.map(line),
    '',
    'peeper help <command> for options. Measurements and critiques are synthetic under stated limits.',
  ].join('\n');
}
