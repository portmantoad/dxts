import assert from 'node:assert/strict';
import { it } from 'node:test';
import { decisionPersona, draw, goalWords, turnOptions, typingOptions, type Ask } from '@dxts/core/runners/decision-persona.ts';
import { TurnSchema } from '@dxts/core/brief.ts';

const BRIEF = `About you: someone.
What you want: Change the email your receipts go to, to sam.new@example.test. You moved to a new address.
Details you can type if a page asks for them: email: sam.new@example.test; postcode: AB1 2CD.`;
const SHOWN = `${BRIEF}

Page: "Larkspur" · on this page 2.0 s
You can read:
  [1] link "Account" (navigation, top)
  [2] text field "Email" (filled white, middle)
  [3] text "Your … settings" (grey, middle)
  [4] slider (its handle about halfway) (filled orange, bottom right)
  [5] gear button (grey, top right)
You can make out, but not read:
  [6] a button (grey), bottom
  [7] a block of text, about 6 words (grey), left
You feel: fine (Patience 12/12)`;

it('offers each mark\'s action, a closer look at what can\'t be read, and the page\'s own moves', () => {
  const keys = turnOptions(SHOWN, false).map((o) => o.key);
  for (const k of ['click 1', 'type 2', 'read 3', 'set 4 the middle', 'click 5', 'look 6', 'click 6', 'look 7', 'scroll down', 'look top left', 'back']) assert.ok(keys.includes(k), k);
  assert.ok(!keys.includes('done') && !keys.includes('give up'), 'stopping is asked apart');
  assert.ok(!keys.includes('click 7'), 'a block of text is no button');
  assert.ok(turnOptions(SHOWN, true).some((o) => o.key === 'tap 1' && /^Tap/.test(o.says)), 'on a phone, a tap');
  const opened = turnOptions(`${BRIEF}\n\nYour last turns:\n- Turn 1: you chose click [2]. You said: "x"\n\nThe list opens: "Choose a paper", "Gloss", "Matte". Use select with the option you want.\n${SHOWN.slice(BRIEF.length)}`, false);
  assert.deepEqual(opened.filter((o) => o.action.type === 'select').map((o) => o.action), [{ type: 'select', target: 2, text: 'Choose a paper' }, { type: 'select', target: 2, text: 'Gloss' }, { type: 'select', target: 2, text: 'Matte' }]);
});

it('types the details the brief gives, or what they want, and expects the goal\'s words', () => {
  const t = typingOptions(BRIEF);
  assert.equal(t.email, 'sam.new@example.test');
  assert.equal(t['want 1'], 'Change the email your receipts go to, to sam.new@example.test.');
  assert.equal(t['"sam.new@example.test"'], 'sam.new@example.test', 'a value written into the goal');
  assert.deepEqual(goalWords(BRIEF), ['receipts', 'example', 'address']);
  assert.equal(draw({ a: 0.2, b: 0.8 }, 0.1), 'a');
  assert.equal(draw({ a: 0.2, b: 0.8 }, 0.5), 'b');
});

it('plays a turn from the probabilities: the drawn action, the typed text, and expectation met only after the first turn', async () => {
  const asked: string[][] = [];
  const ask: Ask = async (_state, questions) => {
    asked.push(Object.keys(questions));
    if (questions.text) assert.match(questions.text.instructions, /type into \[2\] text field "Email"/);
    return { answers: { act: { 'type 2': 0.97, done: 0.03 }, done: { no: 1 }, quit: { no: 1 }, text: { email: 1 }, met: { no: 1 } }, model: 'microsoft/microsoft-decision-1', cost: 0.00003 };
  };
  const play = decisionPersona({ ask });
  const one = await play({ system: 's', user: SHOWN, schema: TurnSchema });
  assert.deepEqual(one.value.action, { type: 'type', target: 2, text: 'sam.new@example.test' });
  assert.equal(one.value.expectationMet, 'n/a');
  assert.deepEqual(asked.slice(0, 2), [['act', 'done', 'quit'], ['text']], 'what to type is asked once the field is chosen');
  const two = await play({ system: 's', user: `${BRIEF}\n\nYour last turns:\n- Turn 1: you chose click [1].\n\n${SHOWN.slice(BRIEF.length)}`, schema: TurnSchema });
  assert.equal(two.value.expectationMet, 'no');
  assert.deepEqual(asked[2], ['act', 'done', 'quit', 'met']);
  const done = decisionPersona({ ask: async () => ({ answers: { act: { 'click 1': 1 }, done: { yes: 0.7, no: 0.3 }, quit: { yes: 0.9, no: 0.1 } }, model: 'm', cost: 0 }) });
  assert.equal((await done({ system: 's', user: SHOWN, schema: TurnSchema })).value.action.type, 'done', 'done before giving up');
  const goOn = decisionPersona({ ask: async () => ({ answers: { act: { 'click 1': 1 }, done: { yes: 0.5, no: 0.5 }, quit: { yes: 0.55, no: 0.45 } }, model: 'm', cost: 0 }) });
  assert.deepEqual((await goOn({ system: 's', user: SHOWN, schema: TurnSchema })).value.action, { type: 'click', target: 1 }, 'not sure enough to stop');
  assert.equal(one.model, 'microsoft/microsoft-decision-1');
  await assert.rejects(play({ system: 's', user: `${BRIEF}\nYou use a screen reader and the keyboard.`, schema: TurnSchema }), /sighted/);
  const fields: string[] = [];
  const own = decisionPersona({ ask: async (_s, q) => ({ answers: (q.text ? { text: { 'own words': 0.9, email: 0.1 } } : { act: { 'type 2': 1 }, done: { no: 1 }, quit: { no: 1 } }) as Record<string, Record<string, number>>, model: 'm', cost: 0 }),
    write: async (_s, field) => { fields.push(field); return 'AB1 2CD'; } });
  assert.equal((await own({ system: 's', user: SHOWN, schema: TurnSchema })).value.action.text, 'AB1 2CD');
  assert.match(fields[0]!, /\[2\] text field "Email"/);
});

it('the hybrid thinks on a page\'s first sight, after a miss, on the same move again and before stopping', async () => {
  const thought: string[] = [];
  let answers: Record<string, Record<string, number>> = { act: { 'click 1': 1 }, done: { no: 1 }, quit: { no: 1 }, met: { yes: 1 } };
  const states: string[] = [];
  const play = decisionPersona({
    ask: async (state) => { states.push(state); return { answers, model: 'decision', cost: 0 }; },
    think: (async (req: { user: string }) => { thought.push(req.user); return { value: { reaction: '', expectationMet: 'n/a', remark: 'Settings should be under Account.', action: { type: 'click', target: 1 }, expectation: 'a settings page', expectSee: ['settings'], confidence: 0.6 }, model: 'opus' }; }) as never,
  });
  const later = (n: number, title = 'Larkspur') => `${BRIEF}\n\nYour last turns:\n- Turn ${n}: you chose click [1].\n\n${SHOWN.slice(BRIEF.length).replace('Page: "Larkspur"', `Page: "${title}"`)}`;
  const turn = (user: string) => play({ system: 's', user, schema: TurnSchema, run: 'r1' });
  assert.equal((await turn(SHOWN)).model, 'opus', 'first sight');
  answers = { ...answers, act: { 'scroll down': 1 } };
  assert.equal((await turn(later(1))).model, 'decision', 'the same page: a move');
  assert.match(states.at(-1)!, /What they last thought, in their words: "Settings should be under Account. a settings page"/);
  assert.equal((await turn(later(2))).model, 'decision');
  assert.equal((await turn(later(3))).model, 'opus', 'a third look or scroll running');
  answers = { ...answers, act: { 'click 1': 1 } };
  assert.equal((await turn(later(4))).model, 'opus', 'a click made again since the last thought');
  assert.equal((await turn(later(5, 'Settings'))).model, 'opus', 'a new page');
  answers = { ...answers, act: { 'click 5': 1 }, met: { yes: 0.3, partly: 0.3, no: 0.4 } };
  assert.equal((await turn(later(6, 'Settings'))).model, 'decision', 'a likely miss under the bar');
  answers = { ...answers, act: { 'scroll down': 1 }, met: { yes: 0.3, partly: 0.2, no: 0.5 } };
  assert.equal((await turn(later(7, 'Settings'))).model, 'opus', 'a miss after a click');
  answers = { ...answers, act: { 'look 6': 1 }, met: { yes: 1 } };
  assert.equal((await turn(later(8, 'Settings'))).model, 'decision');
  answers = { ...answers, act: { 'look 7': 1 }, met: { yes: 0.3, partly: 0.2, no: 0.5 } };
  assert.equal((await turn(later(9, 'Settings'))).model, 'decision', 'after a look, a miss is searching');
  answers = { ...answers, met: { yes: 1 }, done: { yes: 0.9, no: 0.1 } };
  assert.equal((await turn(later(10, 'Settings'))).model, 'opus', 'before stopping');
  assert.deepEqual((play as unknown as { spent: () => { why: Record<string, number> } }).spent().why, { 'first sight': 1, 'looking around': 1, 'the same move again': 1, 'new page': 1, 'a miss': 1, stopping: 1 });
});

it('the hybrid follows up its own look on stopping, once, and knows a page it has seen', async () => {
  let action: { type: 'look' | 'click'; target?: number } = { type: 'look', target: 3 };
  let done = { yes: 0.9, no: 0.1 };
  const play = decisionPersona({
    ask: async () => ({ answers: { act: { 'click 1': 1 }, done, quit: { no: 1 }, met: { yes: 1 } }, model: 'decision', cost: 0 }),
    think: (async () => ({ value: { reaction: '', expectationMet: 'n/a', remark: 'Hm.', action, expectation: '', expectSee: [], confidence: 0.5 }, model: 'opus' })) as never,
  });
  const at = (n: number, title: string) => `${BRIEF}\n\nYour last turns:\n- Turn ${n}: you chose click [1].\n\n${SHOWN.slice(BRIEF.length).replace('Page: "Larkspur"', `Page: "${title}"`)}`;
  const turn = (user: string) => play({ system: 's', user, schema: TurnSchema, run: 'r2' });
  assert.equal((await turn(SHOWN)).model, 'opus');
  assert.equal((await turn(at(1, 'Larkspur'))).model, 'opus', 'stopping');
  done = { yes: 0.1, no: 0.9 };
  assert.equal((await turn(at(2, 'Larkspur'))).model, 'opus', 'its look on stopping gets its answer');
  assert.equal((await turn(at(3, 'Larkspur'))).model, 'decision', 'once');
  action = { type: 'click', target: 2 };
  assert.equal((await turn(at(4, 'Settings'))).model, 'opus', 'a new page');
  assert.equal((await turn(at(5, 'Larkspur'))).model, 'decision', 'a page seen before');
});

it('the hybrid thinks when two moves take turns', async () => {
  let act = 'look bottom';
  const play = decisionPersona({
    ask: async () => ({ answers: { act: { [act]: 1 }, done: { no: 1 }, quit: { no: 1 }, met: { yes: 1 } }, model: 'decision', cost: 0 }),
    think: (async () => ({ value: { reaction: '', expectationMet: 'n/a', remark: 'Hm.', action: { type: 'click', target: 1 }, expectation: '', expectSee: [], confidence: 0.5 }, model: 'opus' })) as never,
  });
  const at = (n: number) => `${BRIEF}\n\nYour last turns:\n- Turn ${n}: you chose click [1].\n\n${SHOWN.slice(BRIEF.length)}`;
  const turn = (user: string) => play({ system: 's', user, schema: TurnSchema, run: 'r3' });
  await turn(SHOWN);
  const models: string[] = [];
  for (let n = 1; n <= 4; n++) { act = n % 2 ? 'look bottom' : 'scroll down'; models.push((await turn(at(n))).model); }
  assert.deepEqual(models, ['decision', 'decision', 'decision', 'opus'], 'look, swipe, look, then swipe again: a thought');
});
