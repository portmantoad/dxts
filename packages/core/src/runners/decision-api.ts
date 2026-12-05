// The decision model client: takes a situation and fixed options and returns a probability for each, with no text.
// Experimental, opt-in only: the page text goes to the model's host.
export const DECISION_MODEL = 'microsoft/microsoft-decision-1';
const ENDPOINT = 'https://openrouter.ai/api/alpha/decisions';

export interface DecisionAnswer { probabilities: Record<string, number>; model: string; cost: number }
export type Decide = (state: string, instructions: string, options: Record<string, string>) => Promise<DecisionAnswer>;

export function openRouterDecide(o: { apiKey: string; model?: string; fetcher?: typeof fetch }): Decide {
  const model = o.model ?? DECISION_MODEL, fetcher = o.fetcher ?? fetch;
  return async (state, instructions, options) => {
    const res = await fetcher(ENDPOINT, { method: 'POST', headers: { Authorization: `Bearer ${o.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, state, questions: { choice: { type: 'choice', instructions, criteria: options } } }) });
    if (!res.ok) throw new Error(`decisions ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const j = await res.json() as { model?: string; answers?: { choice?: { probabilities?: Record<string, number> } }; usage?: { cost?: number } };
    const probabilities = j.answers?.choice?.probabilities;
    if (!probabilities) throw new Error(`decisions: no probabilities in the answer (${JSON.stringify(j).slice(0, 200)})`);
    return { probabilities, model: j.model ?? model, cost: j.usage?.cost ?? 0 };
  };
}

export const GIVE_UP = 'give_up';
export const FIRST_CLICK_QUESTION = 'Which one thing on this screen does this person tap or click first, to get what they want?';

export function markOptions(observation: string): Record<string, string> {
  const options: Record<string, string> = {};
  for (const line of observation.split('\n')) { const m = line.match(/^\s*\[(\d+)\] (.*)$/); if (m) options[m[1]!] = m[2]!; }
  options[GIVE_UP] = 'Nothing here looks right: give up';
  return options;
}

export function seededUniform(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  let t = (h + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), 1 | t); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const LOOK_REGIONS = ['top left', 'top', 'top right', 'left', 'middle', 'right', 'bottom left', 'bottom', 'bottom right'];

export type Rate = (state: string, questions: Record<string, string>, levels: string[]) => Promise<{ scores: Record<string, { score: number; probabilities: number[] }>; model: string; cost: number }>;
export function openRouterRate(o: { apiKey: string; model?: string; fetcher?: typeof fetch }): Rate {
  const model = o.model ?? DECISION_MODEL, fetcher = o.fetcher ?? fetch;
  return async (state, questions, levels) => {
    const res = await fetcher(ENDPOINT, { method: 'POST', headers: { Authorization: `Bearer ${o.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, state, questions: Object.fromEntries(Object.entries(questions).map(([k, q]) => [k, { type: 'score', instructions: q, criteria: levels }])) }) });
    if (!res.ok) throw new Error(`decisions ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const j = await res.json() as { model?: string; answers?: Record<string, { score?: number; probabilities?: Record<string, number> }>; usage?: { cost?: number } };
    const scores = Object.fromEntries(Object.keys(questions).map((k) => {
      const a = j.answers?.[k];
      if (typeof a?.score !== 'number') throw new Error(`decisions: no score for ${k}`);
      return [k, { score: a.score, probabilities: levels.map((_, i) => a.probabilities?.[String(i)] ?? 0) }];
    }));
    return { scores, model: j.model ?? model, cost: j.usage?.cost ?? 0 };
  };
}
