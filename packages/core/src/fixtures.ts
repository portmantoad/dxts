// Loads the fixtures: one folder per planted problem, each with broken and fixed twins.
import { access, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import type { Archetype, Suite, Task } from './types.ts';
import { loadArchetype, REPO } from './personas.ts';

export const FIXTURES_DIR = join(REPO, 'fixtures');
export const VARIANTS = ['broken', 'fixed'] as const;
export type Variant = (typeof VARIANTS)[number];

export interface KeyProps {
  label?: string;
  fontSizePx?: number;
  color?: string;
  contrast?: number;
  contrastAtLeast?: number;
  landmark?: string;
  belowFold?: boolean;
  suiteJargon?: boolean;
  clearsOnError?: boolean;
  accessibleName?: string;
  inTabOrder?: boolean;
  focusVisible?: boolean;
  scent?: number;
  scentAtLeast?: number;
  scentBelow?: number;
  competitor?: string;
  competitorScentAtLeast?: number;
  competitorScentBelow?: number;
}

export type SolutionStep = { click: string } | { fill: string; value: string } | { select: string; value: string };

export interface Fixture {
  id: string;
  problem: 'perception' | 'position' | 'comprehension' | 'input-lost' | 'accessible-name' | 'tab-order' | 'focus-style'
    | 'competing-link' | 'weak-scent' | 'competing-heading';
  summary: string;
  expectedTag: string;
  planted: { broken: KeyProps; fixed: KeyProps; same: (keyof KeyProps)[] };
  task: Omit<Task, 'startUrl'>;
  solution: SolutionStep[];
  profiles?: string[];
  competitor?: string;
}

export async function loadFixtures(dir = FIXTURES_DIR): Promise<Fixture[]> {
  const ids = (await loadFixtureArchetypes(dir)).flatMap((a) => a.goals);
  return Promise.all(ids.map(async (id) => {
    const fixture = parse(await readFile(join(dir, id, 'fixture.yaml'), 'utf8')) as Fixture;
    if (fixture.id !== id) throw new Error(`fixtures/${id}/fixture.yaml has id ${fixture.id}`);
    return fixture;
  }));
}

export async function loadFixtureSuite(dir = FIXTURES_DIR): Promise<Suite> {
  return parse(await readFile(join(dir, 'suite.yaml'), 'utf8')) as Suite;
}

export async function loadFixtureArchetypes(dir = FIXTURES_DIR): Promise<Archetype[]> {
  const suite = await loadFixtureSuite(dir);
  return Promise.all(suite.archetypes.map((id) => loadArchetype(join(dir, 'archetypes', `${id}.yaml`))));
}

export async function fixtureIds(dir = FIXTURES_DIR): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const ids: string[] = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    try { await access(join(dir, e.name, 'fixture.yaml')); ids.push(e.name); } catch {}
  }
  return ids.sort();
}

export interface DesignFixture {
  id: string;
  dimension: string;
  summary: string;
  lint: string;
  mentions: string;                // a regular expression a review note naming the problem matches
}

export async function loadDesignFixtures(dir = join(FIXTURES_DIR, 'design')): Promise<DesignFixture[]> {
  const ids = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  return Promise.all(ids.map(async (id) => {
    const f = parse(await readFile(join(dir, id, 'fixture.yaml'), 'utf8')) as DesignFixture;
    if (f.id !== id) throw new Error(`fixtures/design/${id}/fixture.yaml has id ${f.id}`);
    return f;
  }));
}

export const designUrl = (id: string, variant: Variant, baseUrl: string) => `${baseUrl}/fixtures/design/${id}/${variant}.html`;

export function taskFor(fixture: Fixture, variant: Variant, baseUrl: string): Task {
  return { ...fixture.task, id: `${fixture.task.id}-${variant}`, startUrl: `${baseUrl}/fixtures/${fixture.id}/${variant}.html` };
}
