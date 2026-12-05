// An impression test (experimental): a reviewer with no context sees one screenshot, answers a five-second test and
// picks five product reaction cards.
// Reaction cards: Benedek and Miner 2002. Shuffled per run so answers compare and praise competes with criticism.
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { seedFrom } from '@dxts/core/chance.ts';

export const REACTION_CARDS = ['Accessible', 'Advanced', 'Annoying', 'Appealing', 'Approachable', 'Attractive', 'Boring', 'Business-like', 'Busy', 'Calm',
  'Clean', 'Clear', 'Collaborative', 'Comfortable', 'Compatible', 'Compelling', 'Complex', 'Comprehensive', 'Confident', 'Confusing', 'Connected',
  'Consistent', 'Controllable', 'Convenient', 'Creative', 'Customizable', 'Cutting edge', 'Dated', 'Desirable', 'Difficult', 'Disconnected', 'Disruptive',
  'Distracting', 'Dull', 'Easy to use', 'Effective', 'Efficient', 'Effortless', 'Empowering', 'Energetic', 'Engaging', 'Entertaining', 'Enthusiastic',
  'Essential', 'Exceptional', 'Exciting', 'Expected', 'Familiar', 'Fast', 'Flexible', 'Fragile', 'Fresh', 'Friendly', 'Frustrating', 'Fun',
  'Gets in the way', 'Hard to use', 'Helpful', 'High quality', 'Impersonal', 'Impressive', 'Incomprehensible', 'Inconsistent', 'Ineffective', 'Innovative',
  'Inspiring', 'Integrated', 'Intimidating', 'Intuitive', 'Inviting', 'Irrelevant', 'Low maintenance', 'Meaningful', 'Motivating', 'Not secure',
  'Not valuable', 'Novel', 'Old', 'Optimistic', 'Ordinary', 'Organized', 'Overbearing', 'Overwhelming', 'Patronizing', 'Personal', 'Poor quality',
  'Powerful', 'Predictable', 'Professional', 'Relevant', 'Reliable', 'Responsive', 'Rigid', 'Satisfying', 'Secure', 'Simplistic', 'Slow',
  'Sophisticated', 'Stable', 'Sterile', 'Stimulating', 'Straight forward', 'Stressful', 'Time-consuming', 'Time-saving', 'Too technical', 'Trustworthy',
  'Unapproachable', 'Unattractive', 'Uncontrollable', 'Unconventional', 'Understandable', 'Undesirable', 'Unpredictable', 'Unrefined', 'Usable',
  'Useful', 'Valuable'];

export const Impression = z.object({
  whatIsIt: z.string().describe('what this is, in one sentence, as you would tell a friend'),
  whoFor: z.string().describe('who you think it is for'),
  noticedFirst: z.string().describe('what your eye went to first'),
  firstAction: z.string().describe('what you would do first on this screen, and why'),
  cards: z.array(z.string()).describe('exactly five words from the list, the ones that fit best'),
  cardsWhy: z.string().describe('one sentence on why those five'),
  trust: z.number().int().min(1).max(5).describe('if this screen asked you to pay or hand over details, how sure would you be: 1 not at all, 5 completely'),
  trustWhy: z.string().describe('what makes you more or less sure'),
  offPutting: z.array(z.string()).describe('anything confusing, off-putting, or trying too hard; empty if nothing'),
  comesAcross: z.string().describe('two or three plain sentences: how the whole thing comes across, honestly'),
});
export type ImpressionAnswer = z.infer<typeof Impression>;

const SYSTEM = 'You are taking part in a first-impression test of a screen from a web app. You have never seen this app and know nothing about it beyond the image. '
  + 'Answer as a thoughtful member of the public would after a few seconds of looking, not as a designer giving a critique. Be honest: say what you would really think, '
  + 'including if it puts you off, looks dated, or tries too hard. Praise only what you would actually notice.';

export interface ImpressionRun { screen: string; seed: number; model: string; answer: ImpressionAnswer; offList: string[] }

const maskedSystem = (mask: string) => 'You are taking part in a first-impression test of a screen from a web app. You have never seen this app and know nothing about it beyond the image. '
  + `You are this person:\n${mask}\nAnswer as they would after a few seconds of looking, from their situation and in their own terms, not as a designer giving a critique. `
  + 'Be honest: say what they would really think, including if it puts them off, looks dated, or tries too hard. Praise only what they would actually notice.';

export async function impression(o: { png: string; screen: string; seed: number; complete: Complete; mask?: string }): Promise<ImpressionRun> {
  const cards = [...REACTION_CARDS].sort((a, b) => seedFrom(`${o.seed}/${a}`, 'cards') - seedFrom(`${o.seed}/${b}`, 'cards'));
  const user = `Look at this screen. Then answer the questions.\n\nFor the five words, choose only from this list:\n${cards.join(', ')}`;
  const { value, model } = await o.complete({ system: o.mask ? maskedSystem(o.mask) : SYSTEM, user, images: [(await readFile(o.png)).toString('base64')], schema: Impression });
  const answer = Impression.parse(value);
  const known = new Map(REACTION_CARDS.map((c) => [c.toLowerCase(), c]));
  const offList = answer.cards.filter((c) => !known.has(c.toLowerCase().trim()));
  answer.cards = answer.cards.map((c) => known.get(c.toLowerCase().trim()) ?? c);
  return { screen: o.screen, seed: o.seed, model, answer, offList };
}

export function impressionMarkdown(runs: ImpressionRun[], intent: { hoped: string[]; feared: string[]; summary: string }): string {
  const L = ['# First impressions', '', `${runs.length} runs by a reviewer with no context (${[...new Set(runs.map((r) => r.model))].join(', ')}). The design meant: ${intent.summary}`, ''];
  const tally = new Map<string, number>();
  for (const r of runs) for (const c of r.answer.cards) tally.set(c, (tally.get(c) ?? 0) + 1);
  const words = [...tally].sort((a, b) => b[1] - a[1]);
  const mark = (w: string) => (intent.hoped.includes(w) ? ' (hoped)' : intent.feared.includes(w) ? ' **(feared)**' : '');
  L.push('## The words, all screens', '', words.map(([w, n]) => `${w} ${n}${mark(w)}`).join(' · '), '');
  const hopedHit = intent.hoped.filter((w) => tally.has(w)), fearedHit = intent.feared.filter((w) => tally.has(w));
  L.push(`Hoped-for words chosen: ${hopedHit.length ? hopedHit.map((w) => `${w} (${tally.get(w)})`).join(', ') : 'none'}. Never chosen: ${intent.hoped.filter((w) => !tally.has(w)).join(', ') || 'none'}.`);
  L.push(`Feared words chosen: ${fearedHit.length ? fearedHit.map((w) => `${w} (${tally.get(w)})`).join(', ') : 'none'}.`, '');
  const trust = runs.map((r) => r.answer.trust);
  L.push(`Trust, if asked to pay: mean ${(trust.reduce((a, b) => a + b, 0) / trust.length).toFixed(1)} of 5 (${trust.join(', ')}).`, '');
  for (const screen of [...new Set(runs.map((r) => r.screen))]) {
    const rs = runs.filter((r) => r.screen === screen);
    L.push(`## ${screen}`, '');
    for (const r of rs) {
      const a = r.answer;
      L.push(`**Run ${r.seed + 1}.** ${a.whatIsIt} *For:* ${a.whoFor}`, '',
        `- First noticed: ${a.noticedFirst}`, `- Would do first: ${a.firstAction}`,
        `- Words: ${a.cards.map((c) => `${c}${mark(c)}`).join(', ')}${r.offList.length ? ` (not on the list: ${r.offList.join(', ')})` : ''}. ${a.cardsWhy}`,
        `- Trust ${a.trust}/5: ${a.trustWhy}`,
        `- Off-putting: ${a.offPutting.length ? a.offPutting.join('; ') : 'nothing'}`,
        `- How it comes across: ${a.comesAcross}`, '');
    }
  }
  return L.join('\n');
}
