// Goals from a pitch alone, before there is any IA, screen or code.
// Goals have no start URL or success check yet. Everything is written unconfirmed.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { z } from 'zod';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { identityHits } from '@dxts/core/identity-lint.ts';
import { DescriptionDraftSchema, INIT_SYSTEM, MatchSchema } from '@dxts/core/init-schemas.ts';

const Id = z.string().regex(/^[a-z0-9-]+$/).describe('kebab-case');
export const PitchDraftSchema = z.object({
  archetypes: z.array(z.object({
    id: Id,
    name: z.string().describe('a short label for the report, such as "Returning client"'),
    bio: z.string().describe('one sentence for the report'),
    context: z.string().describe('one or two sentences on what they do and want here; no age, disability, gender or other demographics'),
    domainKnowledge: z.number().int().min(-2).max(2),
    familiar: z.array(z.string()).describe('words and ideas they already know'),
    unfamiliar: z.array(z.string()).describe('terms such an app might use that they wouldn\'t know'),
    software: z.array(z.string()).optional().describe('kinds of software they have used, whose icons they know: "image editor" (the eye for visibility, the padlock, crop)'),
    habits: z.array(z.object({ text: z.string(), lookFirst: z.enum(['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right']).optional() })),
    timePressure: z.number().int().min(1).max(2),
    goals: z.array(z.object({
      id: Id,
      prompt: z.string().describe("one or two sentences in the person's own words"),
      scentGoal: z.string().describe('100 to 200 words on the goal, in user language'),
      necessity: z.enum(['must', 'want', 'browse']),
      frequency: z.enum(['daily', 'weekly', 'monthly', 'rarely']).describe('how often this person does it'),
    })).min(1),
  })).min(1),
});
type Draft = z.infer<typeof PitchDraftSchema>;

export interface PitchDraft {
  archetypes: { id: string; file: string; goals: string[] }[];
  goals: { id: string; prompt: string; archetype: string; file: string }[];
  unserved: { id: string; prompt: string; who: string }[];
  identity: string[];
  models: string[];
}

export async function initFromPitch(o: { pitch: string; out: string; complete: Complete }): Promise<PitchDraft> {
  const draftCall = await o.complete({ system: INIT_SYSTEM, schema: PitchDraftSchema, user:
    `Here is the pitch for an app that doesn't exist yet: no screens, no code.\n\n${o.pitch}\n\n` +
    'Propose three to six archetypes: the kinds of people who would use it, on every side of it (for example the person who runs it and the people they serve). ' +
    'Give each two to five goals, in the person\'s own words, sharing no words with any interface (there is none yet). Cover the whole life of the work the pitch describes, ' +
    'including the times a person comes back. Say how often each goal happens.' });
  const draft: Draft = PitchDraftSchema.parse(draftCall.value);

  const newcomerCall = await o.complete({ system: INIT_SYSTEM, schema: DescriptionDraftSchema, user:
    `Here is how an app that doesn't exist yet is described.\n\n${o.pitch}\n\nList four to ten things a newcomer would come to it to do, each in their own words.` });
  const newcomers = DescriptionDraftSchema.parse(newcomerCall.value).goals;
  const drafted = draft.archetypes.flatMap((a) => a.goals.map((g) => ({ ...g, archetype: a.id })));
  const matchCall = await o.complete({ system: INIT_SYSTEM, schema: MatchSchema, user:
    `Goals drafted for an app:\n${drafted.map((g) => `- ${g.id}: ${g.prompt}`).join('\n')}\n\nGoals a newcomer might bring:\n${newcomers.map((g) => `- ${g.id}: ${g.prompt}`).join('\n')}\n\n` +
    'For each newcomer goal, name the drafted goal that would get them what they want, or null if none would. A goal on a related topic that ends somewhere else does not count.' });
  const serves = new Map(MatchSchema.parse(matchCall.value).matches.map((m) => [m.newcomer, m.serves]));
  const known = new Set(drafted.map((g) => g.id));

  await mkdir(join(o.out, 'archetypes'), { recursive: true });
  await mkdir(join(o.out, 'goals'), { recursive: true });
  const header = '# Drafted from the pitch (stage 1). Unconfirmed: delete what makes no sense, edit, and remove `unconfirmed` from what you keep.\n';
  const out: PitchDraft = { archetypes: [], goals: [], unserved: [], identity: [], models: [draftCall.model, newcomerCall.model, matchCall.model] };
  for (const a of draft.archetypes) {
    const file = join(o.out, 'archetypes', `${a.id}.yaml`);
    await writeFile(file, header + stringify({ id: a.id, report: { name: a.name, bio: a.bio, basis: `drafted from the pitch, ${new Date().toISOString().slice(0, 10)}` },
      context: a.context, domainKnowledge: a.domainKnowledge, knowledge: { familiar: a.familiar, unfamiliar: a.unfamiliar, habits: a.habits, ...(a.software?.length ? { software: a.software } : {}) },
      timePressure: a.timePressure, goals: a.goals.map((g) => g.id), source: 'pitch', unconfirmed: true }), { flag: 'wx' });
    out.archetypes.push({ id: a.id, file, goals: a.goals.map((g) => g.id) });
    out.identity.push(...identityHits({ context: a.context, habits: a.habits.map((h) => h.text).join(' ') }).map((h) => `${a.id}: ${h.field} "${h.word}" (${h.category})`));
    for (const g of a.goals) {
      const gf = join(o.out, 'goals', `${g.id}.yaml`);
      await writeFile(gf, header + `# for archetype ${a.id}; no start URL or success check until there is something to run it on\n` +
        stringify({ id: g.id, prompt: g.prompt, scentGoal: g.scentGoal, necessity: g.necessity, frequency: g.frequency, source: 'pitch', unconfirmed: true }), { flag: 'wx' });
      out.goals.push({ id: g.id, prompt: g.prompt, archetype: a.id, file: gf });
    }
  }
  for (const n of newcomers) {
    const s = serves.get(n.id);
    if (!s || !known.has(s)) out.unserved.push({ id: n.id, prompt: n.prompt, who: n.who });
  }
  await writeFile(join(o.out, 'newcomers.yaml'), '# What newcomers would come to do, from the pitch alone, and the drafted goal that serves each (null: none).\n' +
    stringify(newcomers.map((n) => ({ ...n, servedBy: serves.get(n.id) ?? null }))));
  return out;
}
