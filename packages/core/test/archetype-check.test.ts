import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parse } from 'yaml';
import { checkArchetype, loadArchetypes, REPO } from '@dxts/core/personas.ts';
import { join } from 'node:path';

const base = { id: 'a', context: 'Someone.', knowledge: { familiar: ['email'], unfamiliar: [] }, goals: [] };

it('an unquoted colon in a word list fails on load, naming the file and the entry', () => {
  const a = parse("id: a\ncontext: Someone.\nknowledge:\n  familiar: [email]\n  unfamiliar: [TRIF's own words: held, sweep]\n");
  assert.throws(() => checkArchetype(a, 'x.yaml'), /x\.yaml: knowledge\.unfamiliar has \{"TRIF's own words":"held"\}/);
});

it('habits must be { text }, and default to none', () => {
  assert.throws(() => checkArchetype({ ...base, knowledge: { ...base.knowledge, habits: ['reads the code'] } }, 'h.yaml'), /habits must be a list of \{ text/);
  assert.deepEqual(checkArchetype(structuredClone(base), 'ok.yaml').knowledge.habits, []);
});

it('the shipped archetypes all pass', async () => {
  for (const dir of ['fixtures/archetypes', 'fixtures/cards/archetypes']) assert.ok((await loadArchetypes(join(REPO, dir))).length);
});
