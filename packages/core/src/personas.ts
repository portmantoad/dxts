// Loads ability profiles and archetypes from YAML.
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import type { AbilityProfile, Archetype } from './types.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(HERE, '..');
const WORKSPACE_ROOT = resolve(PKG_ROOT, '../..');
export const REPO = existsSync(join(WORKSPACE_ROOT, 'pnpm-workspace.yaml')) ? WORKSPACE_ROOT : PKG_ROOT;
export const ABILITIES_DIR = existsSync(join(PKG_ROOT, 'abilities')) ? join(PKG_ROOT, 'abilities') : join(REPO, 'abilities');

// Results go to DXTS_RUNS or HOMUNCULUS_RUNS; else runs/ in a dxts checkout; else homunculus/runs if present, or dxts/runs in the project.
export const RUNS = process.env.DXTS_RUNS ? resolve(process.env.DXTS_RUNS)
  : process.env.HOMUNCULUS_RUNS ? resolve(process.env.HOMUNCULUS_RUNS)
  : existsSync(join(REPO, '.git')) ? join(REPO, 'runs')
  : existsSync(join(process.cwd(), 'homunculus')) && !existsSync(join(process.cwd(), 'dxts'))
    ? join(process.cwd(), 'homunculus', 'runs')
    : join(process.cwd(), 'dxts', 'runs');

export async function loadAbility(id: string, dir = ABILITIES_DIR): Promise<AbilityProfile> {
  const ability = parse(await readFile(join(dir, `${id}.yaml`), 'utf8')) as AbilityProfile;
  if (ability.id !== id) throw new Error(`abilities/${id}.yaml has id ${ability.id}`);
  return ability;
}

// A malformed archetype fails here, naming the file and field, not later inside a sort or a run.
export function checkArchetype(value: unknown, file: string): Archetype {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${file}: not an archetype`);
  const a = value as Archetype, bad: string[] = [];
  const words = (v: unknown, field: string, optional = false) => {
    if (v === undefined && optional) return;
    if (!Array.isArray(v)) { bad.push(`${field} must be a list`); return; }
    const odd = v.find((x) => typeof x !== 'string');
    if (odd !== undefined) bad.push(`${field} has ${JSON.stringify(odd)}, not a word (in YAML, quote an entry with a colon in it)`);
  };
  if (typeof a.id !== 'string') bad.push('id must be text');
  if (typeof a.context !== 'string') bad.push('context must be text');
  const k = a.knowledge as Archetype['knowledge'] | undefined;
  if (!k || typeof k !== 'object') bad.push('knowledge is missing');
  else {
    words(k.familiar, 'knowledge.familiar');
    words(k.unfamiliar, 'knowledge.unfamiliar');
    words(k.software, 'knowledge.software', true);
    if (k.habits === undefined) k.habits = [];
    else if (!Array.isArray(k.habits) || k.habits.some((h) => !h || typeof h !== 'object' || typeof h.text !== 'string'))
      bad.push('knowledge.habits must be a list of { text: … }');
  }
  if (a.goals !== undefined && !Array.isArray(a.goals)) bad.push('goals must be a list');
  if (bad.length) throw new Error(`${file}: ${bad.join('; ')}`);
  return a;
}

export async function loadArchetype(path: string): Promise<Archetype> {
  return checkArchetype(parse(await readFile(path, 'utf8')), path);
}

export async function loadArchetypes(dir: string): Promise<Archetype[]> {
  return Promise.all((await readdir(dir)).filter((f) => f.endsWith('.yaml')).map((f) => loadArchetype(join(dir, f))));
}
