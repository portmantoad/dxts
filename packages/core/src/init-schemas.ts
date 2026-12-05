import { z } from 'zod';

export const Id = z.string().regex(/^[a-z0-9-]+$/).describe('kebab-case');

export const DescriptionDraftSchema = z.object({
  goals: z.array(z.object({
    id: Id,
    prompt: z.string().describe("one or two sentences in a newcomer's own words"),
    who: z.string().describe('who would want this, in a few words'),
  })).min(1),
});

export const MatchSchema = z.object({
  matches: z.array(z.object({
    newcomer: z.string().describe("the newcomer goal's id"),
    serves: z.string().nullable().describe('the id of the drafted goal that gets them what they want, or null if none does'),
    why: z.string(),
  })),
});

export const INIT_SYSTEM = 'You draft usability test plans for a web app: who uses it and what they come to do. Write goals as the people themselves would say them, never in the interface\'s words. Draft only what the material supports, and say so when you cannot.';
