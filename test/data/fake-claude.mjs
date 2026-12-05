#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
let stdin = '';
process.stdin.on('data', (d) => { stdin += d; });
process.stdin.on('end', () => {
  const args = process.argv.slice(2);
  let inGit = true;
  try { execSync('git rev-parse --is-inside-work-tree', { stdio: 'ignore' }); } catch { inGit = false; }
  if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ args, cwd: process.cwd(), inGit, stdin, env: Object.keys(process.env) }) + '\n');
  if (process.env.FAKE_CLAUDE_MODE === 'old') { process.stderr.write("error: unknown option '--safe-mode'\n"); process.exit(1); }
  const schema = JSON.parse(args[args.indexOf('--json-schema') + 1]);
  const turn = (action) => ({ reaction: '', expectationMet: 'n/a', remark: 'Let me see.', action, expectation: 'Something useful.', expectSee: [], confidence: 0.5 });
  const dims = ['hierarchy', 'typography', 'spacing', 'alignment', 'colour', 'consistency', 'affordance', 'density'];
  const judge = () => {
    if (process.env.FAKE_CLAUDE_JUDGE === 'slot') return 'first';
    const message = JSON.parse(stdin.trim()).message.content.find((c) => c.type === 'text').text;
    const first = message.split('Second version:')[0];
    return first.includes('all rules pass') ? 'first' : 'second';
  };
  // The second archetype trips the identity lint, and one goal points at a page and an element that don't exist.
  const codeDraft = { archetypes: [
    { id: 'family-sharer', name: 'Family sharer', bio: 'Keeps family albums.', context: 'Keeps family albums here and wants relatives to see them.',
      domainKnowledge: 0, familiar: ['album', 'photo'], unfamiliar: [], habits: [{ text: 'expects a share button on an album', lookFirst: 'top-right' }],
      timePressure: 1, goals: [
        { id: 'share-albums', prompt: 'Your sister wants to see your photos. Set it up so she can look at them.', scentGoal: 'I keep family photos here and want my sister to see them.',
          startUrl: '/fixtures/comprehension/fixed.html', success: { kind: 'url', matches: 'invited\\.html$' }, keyElements: ['#invite', 'button[type=submit]'], necessity: 'want', maxActions: 20 },
        { id: 'photo-book', prompt: 'Make a printed book of the summer photos.', scentGoal: 'A book of photos from the summer.',
          startUrl: '/fixtures/nope.html', success: null, noCheckReason: 'nothing in the files makes books', keyElements: ['#make-book'], necessity: 'browse', maxActions: 20 },
      ] },
    { id: 'retired-printer', name: 'Occasional printer', bio: 'Orders a few prints.', context: 'A retired teacher who orders prints now and then.',
      domainKnowledge: -1, familiar: ['print'], unfamiliar: [], habits: [], timePressure: 1, goals: [
        { id: 'stop-plan', prompt: 'You want to stop paying every month.', scentGoal: 'I pay monthly and no longer want to.',
          startUrl: '/fixtures/position/fixed.html', success: { kind: 'url', matches: 'cancelled\\.html$' }, keyElements: ['#cancel-subscription'], necessity: 'must', maxActions: 20 },
      ] },
  ] };
  const descDraft = { goals: [
    { id: 'share-with-family', prompt: 'Let my sister see the photos I have put here.', who: 'someone with family albums' },
    { id: 'order-tracking', prompt: 'Find out when my framed print order will reach my house.', who: 'a print buyer' },
  ] };
  const matches = { matches: [
    { newcomer: 'share-with-family', serves: 'share-albums', why: 'the same thing' },
    { newcomer: 'order-tracking', serves: null, why: 'nothing tracks orders' },
  ] };
  const output = schema.properties.archetypes ? codeDraft
    : schema.properties.matches ? matches
    : schema.properties.goals && schema.properties.goals.items?.properties?.who ? descDraft
    : schema.properties.verdicts
    ? { verdicts: dims.map((d) => ({ dimension: d, better: judge(), why: 'fake' })), overall: judge(), why: 'fake' }
    : schema.properties.notes
    ? { notes: [], keep: ['The calm layout'], summary: 'Fine.' }
    : stdin.includes('quick check before the test')
      ? turn({ type: 'done', text: process.env.FAKE_CLAUDE_LEAK ?? 'Nothing comes from anywhere else. Tools: none.' })
      : turn({ type: 'give_up', text: 'Nothing looks right.' });
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: output,
    modelUsage: { 'claude-opus-5-5': { inputTokens: 1 } } }) + '\n');
});
