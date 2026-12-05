// Rate how much each archetype cares about each feature and how often they'd use it, before or alongside screens.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import type { Importance } from '@dxts/core/types.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import type { Rate } from '@dxts/core/runners/decision-api.ts';

export type { Importance };
export interface FeatureItem { id: string; where?: string; want: string; needs?: string }
export interface FeatureListFile { app: string; features: FeatureItem[] }

const expand = (v: unknown, fileDir: string): unknown => {
  if (typeof v === 'string') return v.replace(/\$\{([A-Z0-9_]+)\}/g, (_, k: string) => process.env[k] ?? (k === 'PROJECT_DIR' ? fileDir : ''));
  if (Array.isArray(v)) return v.map((x) => expand(x, fileDir));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, expand(val, fileDir)]));
  return v;
};

export async function loadFeatureList(file: string): Promise<FeatureListFile> {
  const f = expand(parse(await readFile(file, 'utf8')), dirname(resolve(file))) as FeatureListFile;
  for (const x of f.features ?? []) if (!x.id || !x.want) throw new Error(`${file}: feature ${x.id ?? '?'} needs an id and a want`);
  return f;
}

export const USE_LEVELS = ['never', 'once, when first setting things up', 'now and then', 'in most sessions', 'in every session'] as const;
export const MATTERS_LEVELS = ['not at all', 'a little', 'somewhat', 'a lot', "it's why they'd use the app"] as const;

export interface ArchetypeSummary { id: string; context: string; habits: string[]; familiar: string[] }

export async function rateImportance(o: {
  features: FeatureItem[];
  archetypes: ArchetypeSummary[];
  app: string;
  rate?: Rate;
  complete?: Complete;
}): Promise<{ rows: Importance[]; cost: number; calls: number }> {
  if (!o.rate && !o.complete) throw new Error('rateImportance needs either complete or rate');
  const by = new Map<string, Record<string, { matters: number; use: number }>>();
  let cost = 0, calls = 0;
  for (const a of o.archetypes) {
    const state = [`Someone who uses ${o.app}. ${a.context}`, ...(a.habits.length ? ['How they go about things:', ...a.habits.map((h) => `- ${h}`)] : []),
      ...(a.familiar.length ? [`Words they know well: ${a.familiar.join(', ')}.`] : [])].join('\n');
    for (let i = 0; i < o.features.length; i += 40) {
      const chunk = o.features.slice(i, i + 40);
      const want = (f: FeatureItem) => f.want.replace(/^./, (c) => c.toLowerCase());
      if (o.rate) {
        const use = await o.rate(state, Object.fromEntries(chunk.map((f) => [f.id, `How often would this person go to the control that lets them ${want(f)}, and use it?`])), [...USE_LEVELS]);
        const matters = await o.rate(state, Object.fromEntries(chunk.map((f) => [f.id, `How much would it matter to this person that they can ${want(f)}?`])), [...MATTERS_LEVELS]);
        cost += use.cost + matters.cost; calls += 2;
        for (const f of chunk) by.set(f.id, { ...by.get(f.id), [a.id]: { matters: matters.scores[f.id]!.score / (MATTERS_LEVELS.length - 1), use: use.scores[f.id]!.score / (USE_LEVELS.length - 1) } });
      } else {
        const Schema = z.object({
          ratings: z.array(z.object({
            id: z.string(),
            matters: z.number().int().min(0).max(MATTERS_LEVELS.length - 1),
            use: z.number().int().min(0).max(USE_LEVELS.length - 1),
          })),
        });
        const res = await o.complete!({
          system: 'You rate planned software features from one user archetype\'s point of view. Rate honestly: not everything matters or gets used.',
          user: `${state}\n\nMatters scale: ${MATTERS_LEVELS.map((l, idx) => `${idx} = ${l}`).join('; ')}.\nUse scale: ${USE_LEVELS.map((l, idx) => `${idx} = ${l}`).join('; ')}.\n\nRate each feature by id:\n`
            + chunk.map((f) => `- ${f.id}: ${want(f)}`).join('\n'),
          schema: Schema,
        });
        calls++;
        const map = new Map(res.value.ratings.map((r) => [r.id, r]));
        for (const f of chunk) {
          const r = map.get(f.id) ?? { matters: 0, use: 0 };
          by.set(f.id, { ...by.get(f.id), [a.id]: { matters: r.matters / (MATTERS_LEVELS.length - 1), use: r.use / (USE_LEVELS.length - 1) } });
        }
      }
    }
  }
  const mean = (xs: number[]) => (xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : 0);
  const rows = o.features.map((f) => { const b = by.get(f.id) ?? {}; const v = Object.values(b);
    return { feature: f.id, importance: mean(v.map((x) => x.matters)), use: mean(v.map((x) => x.use)), byArchetype: b }; });
  return { rows, cost, calls };
}
