interface Command { name: string; args: string; what: string; model: string; more?: string }

export const COMMANDS: Command[] = [
  { name: 'pitch', args: '<pitch.md> [--out dxts]', model: '3 calls',
    what: 'draft archetypes and goals from a pitch alone, before any screen or code exists' },
  { name: 'importance', args: '<features.yaml> [--goals dxts] [--runner decision]', model: '1 call per archetype per 40 features',
    what: 'how much each archetype cares about each feature and how often they would use it' },
  { name: 'sort', args: '<cards.yaml> [--goals dxts] [--seeds 3] [--sorts open,closed] [--archetypes a,…] [--sets s,…] [--caps off] [--max-calls n]', model: '1 call per sort (9 per archetype and set at default)',
    what: 'open, capped-open and closed card sorts: consensus groups, agreement vs chance, misgrouped, buried, ambiguous, missing and unneeded cards (alias: cardsort)',
    more: 'Archetypes come from --goals <dir>/archetypes (default: dxts/ or homunculus/ if present) or inline under archetypes: in cards.yaml. Sorts are cached in <name>-sorts.json beside the file.' },
  { name: 'lint', args: '<cards.yaml>[,<more.yaml>…] --template <template.yaml> [--json] [--fail-on firm|any|none]', model: 'none',
    what: 'check card groupings across sets against one section template: order, caps, shared settings (alias: cardlint)' },
  { name: 'ia', args: '<ia.yaml> [--goals dxts] [--tree-test] [--seeds 3] [--goal id,…] [--max-calls n] [--json] [--fail-on firm|any|none]', model: 'none (--tree-test: 1 call per step)',
    what: 'lint a navigation or menu tree, and optionally tree-test whether archetypes find their goals in the bare tree' },
  { name: 'flows', args: '<flows.yaml> [--goals dxts] [--walk] [--seeds 3] [--goal id,…] [--max-calls n] [--json] [--fail-on firm|any|none]', model: 'none (--walk: 1 call per step)',
    what: 'lint a screen-flow map in text, and optionally have archetypes walk it screen by screen' },
  { name: 'paper', args: '<cards.yaml>[,<variation.yaml>…] --tasks <tasks.yaml> [--goals dxts] [--ability typical] [--seeds 3] [--archetypes a,…] [--max-calls n]', model: '1 call per step',
    what: 'timed text-panel prototype test with scrolling and folds on the simulated clock; variations compared side by side' },
  { name: 'decide', args: '<decisions.yaml> [--run] [--seeds 3] [--goal <decision>,…] [--max-calls n] [--out file]', model: 'none (--run: tree-test or walkthrough calls)',
    what: 'test product structure decisions side by side, each option a patch to the IA or flows' },
];

const wrap = (t: string, indent: string, width = 100) => t.split(' ').reduce<string[]>((ls, w) => {
  if (ls.length && (ls.at(-1)! + ' ' + w).length <= width) ls[ls.length - 1] += ' ' + w; else ls.push(ls.length ? indent + w : w);
  return ls;
}, []).join('\n');
const PAD = 15;
const line = (c: Command) => `${wrap(`  ${c.name.padEnd(PAD - 2)} ${c.what}`, ' '.repeat(PAD + 1))}\n${' '.repeat(PAD + 1)}model: ${c.model}`;

export function help(topic?: string): string {
  const aliases: Record<string, string> = { cardsort: 'sort', cardlint: 'lint' };
  const key = topic ? (aliases[topic] ?? topic) : undefined;
  if (key) {
    const c = COMMANDS.find((x) => x.name === key);
    if (!c) return `cardshark: no command "${topic}".\n\n${help()}`;
    return [`cardshark ${c.name} ${c.args}`.trim(), '', wrap(c.what[0]!.toUpperCase() + c.what.slice(1) + '.', ''), `Model: ${c.model}.`,
      ...(c.more ? ['', wrap(c.more, '')] : [])].join('\n');
  }
  return [
    'cardshark: pre-UI structure, card sorts, navigation trees, flows and paper prototypes from YAML.',
    'Needs no browser and no running app.',
    '',
    'Commands, in stage order:',
    ...COMMANDS.map(line),
    '',
    'cardshark help <command> for details. Findings and sorts are synthetic under stated limits, not real user sessions.',
  ].join('\n');
}
