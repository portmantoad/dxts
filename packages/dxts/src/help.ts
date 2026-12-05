export function help(): string {
  return [
    "dxts: Drew's eXperience Testing Suite — cardshark, peeper, and homunculus.",
    '',
    'Commands:',
    '  setup [dir] [--tools cardshark,peeper,homunculus] [--agent claude|codex|gemini|cursor]',
    '               wire MCP servers and agent skills into a project and check prerequisites',
    '  doctor [dir] check Playwright Chromium and model runner prerequisites',
    '',
    'Suite CLIs:',
    '  cardshark    pre-UI pitch drafting, card sorting, template lint, IA trees, flows, paper tests, decisions',
    '  peeper       single-screen visual lint, component stress tests, clutter, what-if, first-click, tokens, critique',
    '  homunc       multi-turn persona playtests, findings, handoffs, HTML export, recheck, PR showcase',
  ].join('\n');
}
