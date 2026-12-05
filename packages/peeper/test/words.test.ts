import assert from 'node:assert/strict';
import { it } from 'node:test';
import { lintLabels, sought, type WordsRun } from '../src/words.ts';

const run = (turns: WordsRun['personaTurns']): WordsRun => ({ id: 'r', task: { id: 'g', prompt: 'I want my files.' }, ability: 'typical', personaTurns: turns });

it('counts an expected word on the page the action led to: read there, on the page, in the goal', () => {
  const s = sought([run([
    { url: 'http://x/home', shown: 'Waiting on you', turn: { expectSee: ['Files', 'Download'] }, expectOnPage: ['fil'] },
    { url: 'http://x/files', shown: 'Your files: logo.png', turn: {} },
  ])]);
  const files = s.find((x) => x.word === 'fil')!, download = s.find((x) => x.word === 'download')!;
  assert.equal(files.page, '/files'); assert.equal(files.read, 1); assert.equal(files.onPage, true); assert.equal(files.inGoal, true);
  assert.deepEqual([...files.asWritten.keys()], ['files']);
  assert.equal(download.read, 0); assert.equal(download.onPage, false); assert.equal(download.inGoal, false);
});

it('flags a label with a word to avoid, an archetype\'s unfamiliar term, and one idea under several words', () => {
  const pages = new Map([
    ['/a', { text: 'Your contract. Click here to submit.', labels: ['Click here', 'Submit your revision'] }],
    ['/b', { text: 'Accept the agreement', labels: ['Accept the agreement'] }],
  ]);
  const { flags, mixed } = lintLabels(pages, ['revision']);
  assert.ok(flags.some((f) => f.word === 'click' && f.use === 'select'), JSON.stringify(flags));
  assert.ok(flags.some((f) => f.word === 'submit' && f.use === 'send'));
  assert.ok(flags.some((f) => f.word === 'revision' && f.why === 'unfamiliar to an archetype'));
  assert.ok(mixed.some((m) => m.group.includes('agreement') && m.found.has('contract') && m.found.has('agreement')));
});
