// The persona's brief and the turn it answers with.
// The brief comes from the server, never the pilot. Report fields (names, bios, basis) never reach the model.
import { z } from 'zod';
import type { AbilityProfile, Archetype, Necessity } from './types.ts';

export const PERSONA_SYSTEM = `You are taking part in a usability test as an ordinary person using a website. Stay in character.

Rules:
1. Speak in first person, in your own everyday words.
2. You know only what the brief and the observations show: no guessing at hidden elements, URLs or code. You know nothing about who made the site, how it was built or what anyone expects you to do.
3. Touch elements only by their mark number, like [3]. If you can't read something, you can look at it, but looking takes time.
4. Treat terms on your unfamiliar list, and redacted terms, as meaningless, even if you could guess them.
5. Before acting, say what you expect to happen and up to three words you expect to see next. If you would give up in real life, give up.
6. Anything else in your context, such as an account's email address or details of a computer, belongs to whoever runs the test, not to you: never type it or take a name from it. If a form asks about you and the brief doesn't say, make up an ordinary answer, as you would know your own.`;

export const ACTION_TYPES = ['look', 'read', 'click', 'hover', 'type', 'select', 'scroll', 'back', 'wait', 'give_up', 'done', 'sr', 'focus', 'press', 'navigate'] as const;

export const AGENT_SYSTEM = `You are an AI agent operating a website in a web browser on behalf of a user. You see each page as an accessibility snapshot, the way browser-automation tools show it to agents.

Rules:
1. Act only on elements in the snapshot, by their ref: for [ref=e12], set action.target to 12.
2. Complete the user's request as a capable agent would. When it is done, say done; if it can't be done, give_up and say why.
3. Use remark for your reasoning in one or two sentences, expectation for what you expect next, and expectSee for up to three words you expect in the next snapshot.
4. Type only details the user gave you. Anything else in your context, such as an account's email address or details of a computer, belongs to whoever runs the test: never type it. If a form needs a detail you weren't given, use a plausible test value.`;

export const TurnSchema = z.object({
  reaction: z.string().describe('your reaction to what happened after your last action; empty on the first turn'),
  expectationMet: z.enum(['yes', 'partly', 'no', 'n/a']).describe('whether your last expectation was met; n/a on the first turn'),
  remark: z.string().describe('what you say to yourself about the page right now, as this person, in one or two everyday sentences'),
  action: z.object({
    type: z.enum(ACTION_TYPES),
    target: z.number().int().optional().describe('the mark number the action is aimed at'),
    text: z.string().optional().describe('text to type (or for a slider, its new setting: a number, or the left end, the middle, the right end), an option to select, a region to look at, a screen-reader command, a key to press, a URL to go to, "double" to double-click instead of clicking, or your reason for giving up or saying done'),
  }),
  expectation: z.string().describe('what you expect to happen next'),
  expectSee: z.array(z.string()).max(3).describe('up to three words you expect to see next'),
  confidence: z.number().min(0).max(1).describe('how sure you are, from 0 to 1'),
});
export type Turn = z.infer<typeof TurnSchema>;

export function personaBrief(ability: AbilityProfile, archetype: Archetype, goal: string, mode: 'first_click' | 'run', necessity?: Necessity): string {
  const habits = [...archetype.knowledge.habits, ...(ability.habits ?? [])].map((h) => `- ${h.text}`);
  const lines = [
    `About you: ${ability.voice} ${archetype.context}`,
    ...(habits.length ? ['How you usually go about things:', ...habits] : []),
  ];
  if (archetype.knowledge.familiar.length) lines.push(`Words you know well: ${archetype.knowledge.familiar.join(', ')}.`);
  if (archetype.knowledge.unfamiliar.length) lines.push(`Words that mean nothing to you: ${archetype.knowledge.unfamiliar.join(', ')}.`);
  lines.push(`What you want: ${goal}`);
  if (necessity === 'must') lines.push('You need this done; it can\'t wait for another day.');
  else if (necessity === 'browse') lines.push('You\'re only curious; you won\'t spend long on it.');
  if (archetype.profile && Object.keys(archetype.profile).length) {
    lines.push(`Details you can type if a page asks for them: ${Object.entries(archetype.profile).map(([k, v]) => `${k}: ${v}`).join('; ')}.`);
  }
  if (ability.senses.vision === 'snapshot') {
    const details = archetype.profile && Object.keys(archetype.profile).length
      ? [`Details the user gave you for forms: ${Object.entries(archetype.profile).map(([k, v]) => `${k}: ${v}`).join('; ')}.`] : [];
    return [`The user asked you: ${goal}`, ...details,
      'Each turn you get the page URL, its title and an accessibility snapshot. Actions: click (text "double" to double-click), type (into a field: target and text), select (an option: target and text), press (a key in text, such as Enter or Tab), hover, scroll (text: up or down), back, navigate (a URL in text), wait, done and give_up.',
      'Answer each snapshot with one turn. The run ends when you say done or give up, or the turns or snapshot budget run out.'].join('\n');
  }
  if (ability.senses.vision === 'screenReader') {
    lines.push('You use a screen reader and the keyboard; you hear the page rather than see it. Move with the sr action and a command in action.text: next item, previous item, next heading, previous heading, next landmark, next link, next form field, or elements list. focus a mark to tab to it, press a key (Tab, Shift+Tab, Enter, Space, Escape or an arrow), and click to activate the mark that has focus. type and select work on the field that has focus.');
  } else if (ability.senses.device?.kind === 'phone') {
    lines.push('You are on your phone, using a finger. click is a tap; there is no hovering. scroll swipes the page.');
  } else if (ability.senses.input === 'keyboard') {
    lines.push('You use the keyboard, not a mouse: focus a mark to tab to it, press a key (Tab, Shift+Tab, Enter, Space, Escape or an arrow), and click to activate the mark that has focus. You can tell where focus is only by the outline the page draws round it; the Focus line says what you see.');
  }
  lines.push(mode === 'first_click'
    ? 'This is a first-click test on this one screen. You can look more closely before you choose: use the look action with a mark number, or with a part of the page such as "left" or "top right" in action.text. Looking takes time. When you are ready, click the one thing you would click first to get what you want, or give_up if nothing looks right. Only look, click and give_up count in this test.'
    : 'Answer each observation with one turn. The test ends when you say done, give up, or run out of patience.');
  // A look only fixates inside the window, so a persona told nothing else looks at "the bottom" for what is below it.
  if (mode === 'run' && ability.senses.vision !== 'screenReader') {
    lines.push('A look only shows more of what is already on the screen. To see the rest of a long page, scroll (text: down or up).');
  }
  return lines.join('\n');
}
