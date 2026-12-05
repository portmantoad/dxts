// A whole persona run played by a decision model, which chooses from fixed options and writes nothing; the hybrid
// (`think`) hands a language model the turns that take thought.
// Experimental; sighted personas only (mouse or touch).
import type { Complete } from './complete.ts';
import { TurnSchema, type Turn } from '../brief.ts';
import { LOOK_REGIONS, seededUniform } from './decision-api.ts';

export type Ask = (state: string, questions: Record<string, { instructions: string; options: Record<string, string> }>) =>
  Promise<{ answers: Record<string, Record<string, number>>; model: string; cost: number }>;

const ENDPOINT = 'https://openrouter.ai/api/alpha/decisions';
export function openRouterAsk(o: { apiKey: string; model: string; fetcher?: typeof fetch; retryMs?: number }): Ask {
  const fetcher = o.fetcher ?? fetch;
  return async (state, questions) => {
    const body = JSON.stringify({ model: o.model, state, questions: Object.fromEntries(Object.entries(questions).map(([k, q]) => [k, { type: 'choice', instructions: q.instructions, criteria: q.options }])) });
    // up to five tries, 2 s to 32 s apart: the endpoint answers "server overloaded" under load
    let res: Response;
    for (let attempt = 0; ; attempt++) {
      res = await fetcher(ENDPOINT, { method: 'POST', headers: { Authorization: `Bearer ${o.apiKey}`, 'Content-Type': 'application/json' }, body });
      if (res.ok || attempt >= 5 || !(res.status === 429 || res.status >= 500)) break;
      await new Promise((r) => setTimeout(r, (o.retryMs ?? 2000) * 2 ** attempt));
    }
    if (!res.ok) throw new Error(`decisions ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const j = await res.json() as { model?: string; answers?: Record<string, { probabilities?: Record<string, number> }>; usage?: { cost?: number } };
    const answers = Object.fromEntries(Object.keys(questions).map((k) => {
      const p = j.answers?.[k]?.probabilities;
      if (!p) throw new Error(`decisions: no probabilities for ${k} (${JSON.stringify(j).slice(0, 200)})`);
      return [k, p];
    }));
    return { answers, model: j.model ?? o.model, cost: j.usage?.cost ?? 0 };
  };
}

export interface Option { key: string; says: string; action: Turn['action'] }

const CLICKABLE = /^(button|link|clickable area|checkbox|radio|switch|tab|menu item|option|drop-down|toggle|.* (button|link)|.*icon)/;
export function turnOptions(shown: string, phone: boolean): Option[] {
  const out: Option[] = [];
  const tap = phone ? 'tap' : 'click';
  let readable = true;
  for (const line of shown.split('\n')) {
    if (/^You can make out, but not read/.test(line)) readable = false;
    if (/^You can read/.test(line)) readable = true;
    const m = line.match(/^\s*\[(\d+)\] (.*)$/);
    if (!m) continue;
    const n = Number(m[1]), what = m[2]!, desc = what.replace(/^a /, '');
    if (!readable) {
      out.push({ key: `look ${n}`, says: `Look closer at [${n}] ${desc}`, action: { type: 'look', target: n } });
      if (/button|link|checkbox|image|area/.test(desc)) out.push({ key: `${tap} ${n}`, says: `${tap[0]!.toUpperCase()}${tap.slice(1)} [${n}] without reading it (${desc})`, action: { type: 'click', target: n } });
      continue;
    }
    if (/^text field|^search box|^text box|^field/.test(what)) out.push({ key: `type ${n}`, says: `Type into [${n}] ${what}`, action: { type: 'type', target: n, text: '' } });
    else if (/^slider/.test(what)) {
      for (const where of ['the left end', 'the middle', 'the right end']) out.push({ key: `set ${n} ${where}`, says: `Move [${n}] ${what} to ${where}`, action: { type: 'type', target: n, text: where } });
    } else if (CLICKABLE.test(what)) out.push({ key: `${tap} ${n}`, says: `${tap[0]!.toUpperCase()}${tap.slice(1)} [${n}] ${what}`, action: { type: 'click', target: n } });
    else if (/^text|^heading/.test(what) && /…/.test(what)) out.push({ key: `read ${n}`, says: `Read [${n}] ${what} in full`, action: { type: 'read', target: n, text: 'all' } });
  }
  // offer each item of a just-opened native drop-down, or the model reopens the list
  const opened = shown.match(/The list opens: (.*?)\. Use select/)?.[1];
  const list = [...shown.matchAll(/you chose click \[(\d+)\]/g)].at(-1)?.[1];
  if (opened && list) for (const [, item] of opened.matchAll(/"([^"]*)"/g)) {
    if (item) out.push({ key: `select ${list} ${item}`, says: `Pick "${item}" in the list [${list}]`, action: { type: 'select', target: Number(list), text: item } });
  }
  out.push({ key: 'scroll down', says: phone ? 'Swipe down the page to see more' : 'Scroll down to see more', action: { type: 'scroll', text: 'down' } });
  out.push({ key: 'scroll up', says: phone ? 'Swipe back up' : 'Scroll back up', action: { type: 'scroll', text: 'up' } });
  for (const r of LOOK_REGIONS) out.push({ key: `look ${r}`, says: `Look over the ${r} of the screen`, action: { type: 'look', text: r } });
  out.push({ key: 'back', says: 'Go back to the previous page', action: { type: 'back' } });
  // stopping is asked apart: a small give-up chance drawn every turn ends runs early
  return out;
}

export function typingOptions(brief: string): Record<string, string> {
  const out: Record<string, string> = {};
  const want = brief.match(/^What you want: (.*)$/m)?.[1]?.trim();
  if (want) {
    out.want = want;
    want.split(/(?<=[.!?])\s+/).filter((s) => s.length > 3).forEach((s, i, all) => { if (all.length > 1) out[`want ${i + 1}`] = s; });
  }
  if (want) {
    const literals = want.match(/[\w.+-]+@[\w-]+\.[\w.-]+|\+?\d[\d ()-]{6,}\d|\b[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}\b|"[^"]+"|“[^”]+”|\b\d+(?:[.,]\d+)?(?: ?[a-z%£$€]+)?\b/g) ?? [];
    for (const l of new Set(literals.map((x) => x.replace(/^["“]|["”]$/g, '').replace(/[.,;:!?]+$/, '').trim()))) if (l) out[`"${l}"`] = l;
  }
  const details = brief.match(/^Details you can type if a page asks for them: (.*)\.$/m)?.[1];
  for (const d of details?.split('; ') ?? []) { const [k, ...v] = d.split(': '); if (k && v.length) out[k] = v.join(': '); }
  return out;
}

const STOP = new Set('about after again also and are because been before being but can could does doing done each from have having here into just like make more most much need only other over same should some such than that their them then there these they this those through very want what when where which while will with without would your yours today'.split(' '));
export function goalWords(brief: string): string[] {
  const want = brief.match(/^What you want: (.*)$/m)?.[1] ?? '';
  const words = [...new Set(want.toLowerCase().match(/[a-z]{4,}/g) ?? [])].filter((w) => !STOP.has(w));
  return words.sort((a, b) => b.length - a.length).slice(0, 3);
}

export function draw<K extends string>(p: Record<K, number>, u: number): K {
  const entries = Object.entries(p) as [K, number][];
  const total = entries.reduce((t, [, x]) => t + x, 0) || 1;
  let left = u * total;
  for (const [k, x] of entries) { if (left < x) return k; left -= x; }
  return entries.at(-1)![0];
}

export const STOP_AT = 0.6, SHARPEN = 2;

const OWN_WORDS = 'own words';
export type Write = (situation: string, field: string) => Promise<string>;

export const MISS_AT = 0.5, REPEATS = 3;
const ACTS = /^(click|tap|type|set|select) /;

interface RunState { title?: string; thought?: string; moves: string[]; seen: Set<string>; followUp?: boolean }
export type Why = 'first sight' | 'new page' | 'a miss' | 'the same move again' | 'looking around' | 'stopping' | 'following up';

export function decisionPersona(o: { ask: Ask; write?: Write; think?: Complete }): Complete {
  let cost = 0, turns = 0, written = 0, thought = 0;
  const why: Record<string, number> = {};
  const runs = new Map<string, RunState>();
  const complete: Complete = async (req) => {
    if (req.schema !== (TurnSchema as unknown)) throw new Error('the decision runner plays persona turns only (not reviews, first clicks by a language model, or drafting)');
    if (/You use a screen reader|You use the keyboard, not a mouse|accessibility snapshot/.test(req.user)) throw new Error('the decision runner plays sighted personas with a mouse or touch only, so far');
    const phone = /You are on your phone/.test(req.user);
    const first = !/^Your last turns:/m.test(req.user);    // store.memoryFor's header, from the second turn on
    const run: RunState = (req.run && runs.get(req.run)) || { moves: [], seen: new Set() };
    if (req.run) runs.set(req.run, run);
    const title = [...req.user.matchAll(/^Page: "(.*)" · on this page/gm)].at(-1)?.[1];
    const thinkThrough = async (reason: Why) => {
      const r = await o.think!(req);
      const turn = r.value as Turn;
      thought++; why[reason] = (why[reason] ?? 0) + 1;
      run.thought = [turn.remark, turn.expectation].filter(Boolean).join(' ');
      run.title = title;
      if (title !== undefined) run.seen.add(title);
      // a look or read chosen on stopping or after a miss gets its answer from the language model too, or the decision
      // model may scroll it away
      run.followUp = (reason === 'stopping' || reason === 'a miss') && (turn.action.type === 'read' || turn.action.type === 'look');
      // its own move counts as the first since the thought, so a miss after it, or the same click again, is caught
      const a = turn.action;
      run.moves = [a.type === 'select' ? `select ${a.target} ${a.text}` : `${a.type === 'click' && phone ? 'tap' : a.type} ${a.target ?? a.text ?? ''}`];
      return r;
    };
    if (o.think && (first || run.followUp || (title !== undefined && !run.seen.has(title)))) {
      turns++;
      return thinkThrough(first ? 'first sight' : run.followUp ? 'following up' : 'new page');
    }
    if (title !== undefined) run.title = title;
    const state = run.thought ? `${req.user}\n\nWhat they last thought, in their words: "${run.thought}"` : req.user;
    const options = turnOptions(req.user, phone);
    const typing = typingOptions(req.user);
    const yesNo = { yes: 'Yes', no: 'No' };
    const questions: Parameters<Ask>[1] = {
      act: { instructions: 'What does this person do next, as they are and with what they can see, to get what they want?', options: Object.fromEntries(options.map((x) => [x.key, x.says])) },
      done: { instructions: 'Has this person now got what they wanted, so they would stop here?', options: yesNo },
      quit: { instructions: 'Would this person give up now, rather than try anything else?', options: yesNo },
      ...(first ? {} : { met: { instructions: 'Is what they see now what they hoped for after their last action?', options: { yes: 'Yes', partly: 'Partly', no: 'No' } } }),
    };
    const { answers, model } = await o.ask(state, questions).then((a) => { cost += a.cost; return a; });
    turns++;
    // Stop when the model is fairly sure; else draw from the spread sharpened (each probability squared), so a run
    // keeps to its likely course. Seeded by what the person was shown.
    const sure = (a: Record<string, number> | undefined) => (a ? (a.yes ?? 0) / ((a.yes ?? 0) + (a.no ?? 0) || 1) : 0);
    const stop = sure(answers.done) >= STOP_AT ? 'done' : sure(answers.quit) >= STOP_AT ? 'give up' : undefined;
    const sharp = Object.fromEntries(Object.entries(answers.act!).map(([k, x]) => [k, x ** SHARPEN]));
    const key = stop ?? draw(sharp, seededUniform(req.user));
    if (o.think) {
      const met = answers.met, total = met ? Object.values(met).reduce((t, x) => t + x, 0) || 1 : 1;
      const acted = ACTS.test(run.moves.at(-1) ?? '');
      const missed = acted && met !== undefined && (met.no ?? 0) / total >= MISS_AT;
      const cycling = !stop && run.moves.length >= 3 && run.moves.at(-1) === run.moves.at(-3) && run.moves.at(-2) === key && key !== run.moves.at(-1);
      const again = !stop && ((ACTS.test(key) && run.moves.includes(key)) || cycling);
      const around = !stop && !ACTS.test(key) && run.moves.length >= REPEATS - 1 && run.moves.slice(-(REPEATS - 1)).every((m) => m === key);
      const reason: Why | undefined = stop ? 'stopping' : missed ? 'a miss' : again ? 'the same move again' : around ? 'looking around' : undefined;
      if (reason) return thinkThrough(reason);
      run.moves.push(key);
    }
    const chosen = stop === 'done' ? { says: 'Stop: what they wanted is done', action: { type: 'done', text: 'I think that\'s done.' } as Turn['action'] }
      : stop ? { says: 'Give up', action: { type: 'give_up', text: 'I can\'t see how to do this.' } as Turn['action'] }
      : options.find((x) => x.key === key)!;
    const action = { ...chosen.action };
    if (action.type === 'type' && action.text === '') {
      const keys = Object.keys(typing);
      const field = chosen.says.replace(/^Type into /, '');
      const options = { ...typing, ...(o.write ? { [OWN_WORDS]: 'Something else, in their own words (such as an entry corrected after an error)' } : {}) };
      const pick = Object.keys(options).length > 1
        ? draw((await o.ask(state, { text: { instructions: `They are about to type into ${field}. What do they type?`, options } }).then((a) => { cost += a.cost; return a; })).answers.text!, seededUniform(`${req.user}/text`))
        : Object.keys(options)[0];
      if (pick === OWN_WORDS && o.write) { action.text = await o.write(req.user, field); written++; }
      else action.text = (pick ? typing[pick] : undefined) ?? typing.want ?? '';
    }
    const met = !first && answers.met ? draw(answers.met, seededUniform(`${req.user}/met`)) as 'yes' | 'partly' | 'no' : 'n/a';
    const p = stop ? sure(stop === 'done' ? answers.done : answers.quit) : (answers.act![key] ?? 0) / (Object.values(answers.act!).reduce((t, x) => t + x, 0) || 1);
    const did = chosen.says + (action.type === 'type' ? `: "${action.text}"` : '');
    const value: Turn = { reaction: '', expectationMet: met, remark: did, action, expectation: '', expectSee: goalWords(req.user), confidence: Math.round(p * 100) / 100 };
    return { value: TurnSchema.parse(value) as never, model };
  };
  return Object.assign(complete, { spent: () => ({ cost, turns, written, thought, why: { ...why } }) });
}
