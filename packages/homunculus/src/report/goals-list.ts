import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { successProblem } from '../director/success.ts';

export interface GoalEntry {
  id: string; file: string; prompt: string; archetypes: string[]; maxActions: number; startUrl?: string;
  ready: boolean;
  why?: string;
}
export interface ArchetypeEntry { id: string; file: string; name?: string; confirmed: boolean; goals: string[] }

async function yamls(dir: string): Promise<{ file: string; value: Record<string, unknown> }[]> {
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.yaml')).sort();
  return Promise.all(files.map(async (f) => {
    try { return { file: join(dir, f), value: (parse(await readFile(join(dir, f), 'utf8')) ?? {}) as Record<string, unknown> }; }
    catch (e) { return { file: join(dir, f), value: { id: f.replace(/\.yaml$/, ''), broken: (e as Error).message.split('\n')[0] } }; }
  }));
}

export async function listGoals(dir: string): Promise<{ archetypes: ArchetypeEntry[]; goals: GoalEntry[] }> {
  const archetypes: ArchetypeEntry[] = (await yamls(join(dir, 'archetypes'))).map(({ file, value: a }) => ({
    id: String(a.id), file, ...((a.report as { name?: string } | undefined)?.name ? { name: (a.report as { name: string }).name } : {}),
    confirmed: !a.unconfirmed, goals: (a.goals as string[] | undefined) ?? [] }));
  const goals: GoalEntry[] = (await yamls(join(dir, 'goals'))).map(({ file, value: g }) => {
    const id = String(g.id), of = archetypes.filter((a) => a.goals.includes(id));
    const why = g.broken ? `not valid YAML: ${String(g.broken)}` : g.unconfirmed ? 'unconfirmed' : g.unsupported ? 'unsupported: no way to check it' : !g.startUrl ? 'no start page'
      : !g.success ? 'no success check' : successProblem(g.success) ?? (!of.some((a) => a.confirmed) ? (of.length ? 'its archetype is unconfirmed' : 'no archetype lists it') : undefined);
    return { id, file, prompt: String(g.prompt ?? ''), archetypes: of.map((a) => a.id), maxActions: Number(g.maxActions ?? 0),
      ...(g.startUrl ? { startUrl: String(g.startUrl) } : {}), ready: !why, ...(why ? { why } : {}) };
  });
  return { archetypes, goals };
}

export function goalsMarkdown(r: { archetypes: ArchetypeEntry[]; goals: GoalEntry[] }, dir: string): string {
  if (!r.goals.length && !r.archetypes.length) return `No archetypes or goals in ${dir}: homunc init drafts them.`;
  const ready = r.goals.filter((g) => g.ready).length;
  const L = [`${dir}: ${ready} of ${r.goals.length} goals ready to run.`, '', 'Archetypes:'];
  for (const a of r.archetypes) L.push(`  ${a.confirmed ? '   ' : '(?)'} ${a.id}${a.name && a.name !== a.id ? ` (${a.name})` : ''}: ${a.goals.length} goals  ${a.file}`);
  L.push('', 'Goals:');
  for (const g of r.goals) L.push(`  ${g.ready ? 'ready' : '  -  '} ${g.id}${g.why ? `: ${g.why}` : ''}  ${g.file}`, `        "${g.prompt.slice(0, 110)}${g.prompt.length > 110 ? '…' : ''}"`);
  L.push('', '(?) unconfirmed. Edit the files; remove `unconfirmed: true` from what you keep.');
  return L.join('\n');
}
