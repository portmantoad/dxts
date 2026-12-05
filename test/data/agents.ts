// Scripted personas for tests: they see only the observation text, as a model would.
import type { Turn } from '@dxts/core/brief.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';

export const turn = (action: Turn['action'], extra: Partial<Turn> = {}): Turn => ({
  reaction: '', expectationMet: 'n/a', remark: 'Let me see.', action, expectation: 'progress', expectSee: [], confidence: 0.5, ...extra,
});

// [n] kind "label" (traits)
export function marksIn(user: string): { mark: number; kind: string; label: string }[] {
  const latest = user.slice(user.lastIndexOf('Page: "'));
  return [...latest.matchAll(/^\s+\[(\d+)\] ([^"(\n]+?)(?: "([^"]*)")? \(/gm)].map((m) => ({ mark: Number(m[1]), kind: m[2]!.trim(), label: m[3] ?? '' }));
}

export type Step = { click: string } | { type: string; into?: string } | { select: string; option: string } | 'done';

export function search(marks: ReturnType<typeof marksIn>, looked: Map<number, number>, state: { region: number }): Turn['action'] {
  const vague = marks.find((m) => (looked.get(m.mark) ?? 0) < 2 && /link|button/.test(m.kind) && (!m.label || m.label.includes('…')));
  if (vague) { looked.set(vague.mark, (looked.get(vague.mark) ?? 0) + 1); return { type: 'look', target: vague.mark }; }
  const looks = ['middle', 'left', 'right', 'bottom', 'top'];
  if (state.region < looks.length) return { type: 'look', text: looks[state.region++]! };
  state.region = 0;
  return { type: 'scroll', text: 'down' };
}

export function scripted(steps: Step[]): Complete {
  let i = 0;
  let looked = new Map<number, number>();
  const state = { region: 0 };
  let clicked = false, retries = 0, keyboard = false;
  return async ({ user }) => {
    const before = user.slice(Math.max(0, user.lastIndexOf('Page: "') - 400), user.lastIndexOf('Page: "'));
    if (clicked && /Nothing happened\./.test(before) && retries < 3) { i--; retries++; } else if (clicked) retries = 0;
    if (/keyboard comes up/.test(before)) keyboard = true;
    if (/keyboard goes away/.test(before)) keyboard = false;
    clicked = false;
    const step = steps[i];
    const marks = marksIn(user);
    let action: Turn['action'];
    if (step === 'done') action = { type: 'done', text: 'I did it.' };
    else if (step && 'click' in step) {
      const hit = marks.find((m) => m.label === step.click);
      if (hit) { action = { type: 'click', target: hit.mark }; i++; clicked = true; looked = new Map(); state.region = 0; }
      else if (keyboard) { action = { type: 'press', text: 'Done' }; keyboard = false; }
      else action = search(marks, looked, state);
    } else if (step && 'type' in step) {
      const field = marks.find((m) => m.kind.includes('text field') && (!step.into || m.label === step.into));
      if (field) { action = { type: 'type', target: field.mark, text: step.type }; i++; }
      else if (keyboard) { action = { type: 'press', text: 'Done' }; keyboard = false; }
      else action = search(marks, looked, state);
    } else if (step && 'select' in step) {
      const field = marks.find((m) => m.kind.includes('drop-down') && m.label === step.select);
      if (field) { action = { type: 'select', target: field.mark, text: step.option }; i++; }
      else action = search(marks, looked, state);
    } else action = { type: 'give_up', text: 'Lost.' };
    return { value: turn(action) as never, model: 'scripted' };
  };
}

export const SOLUTIONS: Record<string, Step[]> = {
  perception: [{ click: 'Change email' }, { type: 'marguerite.new@example.test' }, { click: 'Save' }, 'done'],
  position: [{ click: 'Cancel subscription' }, { click: 'Yes, cancel' }, 'done'],
  comprehension: [{ click: 'Invite people' }, { click: 'Create invite link' }, 'done'],
  'input-lost': [{ select: 'Choose a photo', option: 'The garden: the roses' }, { select: 'Choose a size', option: 'Large, 30 × 40 cm' },
    { select: 'Choose a paper', option: 'Matte' }, { type: '4 Mill Lane, Hollins', into: 'House and street' },
    { type: 'AB1 2CD', into: 'Postcode' }, { click: 'Place order' }, 'done'],
};


// A fresh agent per run: a run's first call carries no turn history.
export function perRun(make: () => Complete): Complete {
  let current = make();
  return async (req) => {
    if (!/Turn 1: you chose/.test(req.user)) current = make();
    return current(req);
  };
}
