import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { marksIn, scripted, search, SOLUTIONS, turn, type Step } from '../../../test/data/agents.ts';
import { drivePersona } from '../src/runners/direct.ts';
import { RunStore, type PersonaRunRecord } from '../src/runners/runs.ts';
import { loadFixtures, taskFor, type Fixture } from '@dxts/core/fixtures.ts';
import { REPO } from '@dxts/core/personas.ts';
import type { PatienceOptions } from '@dxts/core/types.ts';

const ARCHETYPE = join(REPO, 'fixtures/archetypes/returning-customer.yaml');
let records: string;
let store: RunStore;
let fixtures: Fixture[];

before(async () => {
  records = await mkdtemp(join(tmpdir(), 'homunculus-runs-'));
  store = new RunStore(REPO, records);
  fixtures = await loadFixtures();
});
after(async () => { await store?.close(); await rm(records, { recursive: true, force: true }); });

async function run(fixture: Fixture, ability: string, agent: Complete, variant: 'fixed' | 'broken' = 'fixed', seed = 's1', jargon = ['Orbit'], patience?: PatienceOptions) {
  const r = await store.startPersonaRun({ task: { ...fixture.task, startUrl: `/fixtures/${fixture.id}/${variant}.html` }, ability,
    archetype: ARCHETYPE, jargon, seed, ...(patience ? { patience } : {}) });
  await drivePersona(store, r.id, agent);
  return store.get(r.id) as PersonaRunRecord;
}

describe('a scripted agent finishes every fixed twin using marks alone', () => {
  for (const ability of ['typical', 'marguerite', 'typical-phone', 'marguerite-phone']) {
    it(`as ${ability}`, async () => {
      for (const f of fixtures.filter((x) => SOLUTIONS[x.id])) {
        const r = await run(f, ability, scripted(SOLUTIONS[f.id]!));
        assert.equal(r.summary!.outcome, 'success', `${f.id}: ${r.personaTurns!.map((t) => t.resolved).join(' → ')}`);
        assert.equal(r.summary!.leakingTurns, 0, 'no false alarms');
        assert.ok(r.summary!.seconds > 3, `${f.id}: ${r.summary!.seconds} s`);
        assert.ok(existsSync(join(r.dir, 'replay.html')) && existsSync(join(r.dir, 'turn-00.png')), 'replay and screenshots written');
        assert.ok(existsSync(join(records, `${r.id}.json`)), 'run record written');
      }
    });
  }
});

let r2Turns = 0;

describe('turn rules', () => {
  const perception = () => fixtures.find((f) => f.id === 'perception')!;

  it('the perceived-set rule: a mark that was never shown is a dead click', async () => {
    let n = 0;
    const r = await run(perception(), 'typical', async () => ({ value: turn(n++ === 0 ? { type: 'click', target: 999 } : { type: 'give_up', text: 'x' }) as never, model: 'x' }));
    const t = r.personaTurns![0]!;
    assert.match(t.resolved, /dead click: no mark \[999\]/);
    assert.deepEqual(t.damage.map((d) => d.event), ['dead_click']);
    assert.equal(r.summary!.outcome, 'gave_up');
  });

  it('done before the goal is a false success; a run that met the goal without saying so is flagged', async () => {
    const early = await run(perception(), 'typical', async () => ({ value: turn({ type: 'done', text: 'Done!' }) as never, model: 'x' }));
    assert.equal(early.summary!.outcome, 'false_success');
    const steps: Step[] = [{ click: 'Change email' }, { type: 'marguerite.new@example.test' }, { click: 'Save' }];
    const quiet = await run(perception(), 'typical', scripted(steps));
    assert.equal(quiet.summary!.outcome, 'gave_up');
    assert.equal(quiet.summary!.succeededWithoutNoticing, true);
  });

  it('reading a part of the page rather than a mark is a look there', async () => {
    let n = 0;
    const r = await run(perception(), 'typical', async () => ({ value: turn(n++ === 0 ? { type: 'read', text: 'the section in the middle' } : { type: 'give_up', text: 'x' }) as never, model: 'x' }));
    assert.equal(r.personaTurns![0]!.resolved, 'look at center');
    assert.deepEqual(r.personaTurns![0]!.damage.filter((d) => d.event === 'dead_click'), []);
  });

  it('the action and time budgets end a run', async () => {
    const f = { ...perception(), task: { ...perception().task, maxActions: 8 } };
    const r = await run(f, 'typical', async () => ({ value: turn({ type: 'wait' }) as never, model: 'x' }));
    assert.equal(r.summary!.outcome, 'out_of_budget');
    assert.equal(r.summary!.actions, 32, 'the backstop is 4 times the target');
    assert.equal((r.summary as { overTarget?: number }).overTarget, 4);
    const slow = { ...perception(), task: { ...perception().task, timeBudgetSec: 4 } };
    const t = await run(slow, 'typical', async () => ({ value: turn({ type: 'look', text: 'left' }) as never, model: 'x' }));
    assert.equal(t.summary!.outcome, 'out_of_budget', 'the time budget ends a run too');
    assert.ok(t.summary!.seconds >= 4 && t.summary!.actions < 5, `${t.summary!.actions} actions, ${t.summary!.seconds} s`);
  });

  it('expectations are checked against what becomes readable', async () => {
    const looked = new Map<number, number>(), state = { region: 0 };
    let clicked = false;
    const r = await run(perception(), 'typical', async ({ user }) => {
      if (clicked) return { value: turn({ type: 'give_up', text: 'x' }) as never, model: 'x' };
      const change = marksIn(user).find((m) => m.label === 'Change email');
      if (change) { clicked = true; return { value: turn({ type: 'click', target: change.mark }, { expectSee: ['Unicorns', 'save'] }) as never, model: 'x' }; }
      return { value: turn(search(marksIn(user), looked, state)) as never, model: 'x' };
    });
    const click = r.personaTurns!.find((t) => t.turn.action.type === 'click')!;
    assert.equal(click.expectationMet, true, '"Save" is readable in the next page\'s first glance');
    const r2 = await run(perception(), 'typical', async ({ user }) => {
      const t = r2Turns++ === 0 ? turn({ type: 'look', text: 'left' }, { expectSee: ['Unicorns'] }) : turn({ type: 'give_up', text: 'x' });
      void user;
      return { value: t as never, model: 'x' };
    });
    assert.equal(r2.personaTurns![0]!.expectationMet, false);
    assert.ok(r2.personaTurns![0]!.damage.some((d) => d.event === 'expectation_unmet'));
  });

  it('Patience runs out and the run is abandoned', async () => {
    const r = await run({ ...perception(), task: { ...perception().task, necessity: 'want' } }, 'marguerite', async () => ({ value: turn({ type: 'click', target: 999 }) as never, model: 'x' }));
    assert.equal(r.summary!.outcome, 'abandoned');
    assert.equal(r.summary!.patienceLeft, 0);
  });

  it('every call after the first carries the brief, recent turns and pages seen', async () => {
    const seen: string[] = [];
    let n = 0;
    await run(perception(), 'typical', async ({ user }) => {
      seen.push(user);
      return { value: turn(n++ === 0 ? { type: 'look', text: 'left' } : { type: 'give_up', text: 'x' }, { remark: 'Hmm, where is it?' }) as never, model: 'x' };
    });
    assert.match(seen[1]!, /What you want: Notices from this shop/);
    assert.match(seen[1]!, /Turn 1: you chose look "left"\. You said: "Hmm, where is it\?"/);
    assert.match(seen[1]!, /Pages you have seen: "Your account – Larkspur"/);
    assert.match(seen[1]!, /Details you can type if a page asks for them: name: Marguerite Laurent/);
  });

  it('the first observation is the same for the same seed', async () => {
    const first = async () => {
      let shown = '';
      await run(perception(), 'marguerite', async ({ user }) => { shown ||= user; return { value: turn({ type: 'give_up', text: 'x' }) as never, model: 'x' }; }, 'fixed', 'same-seed');
      return shown.slice(shown.indexOf('Page: "'));
    };
    assert.equal(await first(), await first());
  });

  it('the leak check flags planted leaks of each kind, and three leaking turns void the run', async () => {
    const remarks = ['Maybe the Orbit page has it.', 'I could try email.html directly.', 'Or http://localhost/settings.', 'x'];
    let n = 0;
    const r = await run(perception(), 'typical', async () => {
      const i = n++;
      return { value: turn(i < 3 ? { type: 'look', text: 'left' } : { type: 'give_up', text: 'x' }, { remark: remarks[i]! }) as never, model: 'x' };
    });
    const t = r.personaTurns!;
    assert.deepEqual(t[0]!.leaks, [{ kind: 'jargon', term: 'Orbit', field: 'remark' }]);
    assert.deepEqual(t[1]!.leaks?.map((l) => [l.kind, l.term]), [['url', 'email.html']]);
    assert.deepEqual(t[2]!.leaks?.map((l) => l.kind), ['url']);
    assert.equal(r.summary!.outcome, 'invalid', 'three leaking turns void the run');
    assert.equal(r.summary!.harness, true);
    assert.equal(t.length, 3, 'the run ends on the third leak');
    assert.ok(!t[0]!.reply.includes('Orbit') && !/leak/i.test(t[0]!.reply), 'the persona is never told');
  });

  it('a key label the persona has not read is a leak; once read, or when everyday or told, it is not', async () => {
    const comprehension = fixtures.find((f) => f.id === 'comprehension')!;
    let n = 0;
    const early = await run(comprehension, 'marguerite', async () => ({ value: turn(n++ === 0 ? { type: 'look', text: 'left' } : { type: 'give_up', text: 'x' },
      { remark: 'I bet the Orbit thing is for sharing.' }) as never, model: 'x' }), 'broken', 's1', []);
    assert.equal(early.personaTurns![0]!.shown.includes('Orbit'), false, 'not yet readable in the opening glance');
    assert.deepEqual(early.personaTurns![0]!.leaks?.map((l) => [l.kind, l.term]), [['key-label', 'Orbit']]);
    const looked = new Map<number, number>(), state = { region: 0 };
    const read = await run(comprehension, 'typical', async ({ user }) => {
      // A failed roll shows it as [unfamiliar term].
      const orbit = marksIn(user).find((m) => m.label === 'Orbit' || (m.label === '[unfamiliar term]' && /link/.test(m.kind)));
      if (orbit) return { value: turn({ type: 'click', target: orbit.mark }, { remark: 'Orbit might be it.' }) as never, model: 'x' };
      if (user.includes('Create invite link')) return { value: turn({ type: 'give_up', text: 'x' }) as never, model: 'x' };
      return { value: turn(search(marksIn(user), looked, state), { remark: 'Where is sharing?' }) as never, model: 'x' };
    }, 'broken');
    assert.ok(read.personaTurns!.some((t) => t.turn.remark === 'Orbit might be it.'), `the persona read and named Orbit: ${read.summary!.outcome} ${read.personaTurns!.map((t) => `${t.resolved} @${t.url.split('/').pop()}`).join(' → ')}`);
    assert.equal(read.summary!.leakingTurns, 0);
    const plain = await run(comprehension, 'marguerite', async () => ({ value: turn({ type: 'give_up', text: 'x' },
      { remark: 'Maybe I can invite people, or share the photos with my sister.' }) as never, model: 'x' }), 'fixed');
    assert.equal(plain.summary!.leakingTurns, 0);
  });

  it('a slider shows where its handle sits, and type sets it: a number, or a place along it', async () => {
    let n = 0, seen = '';
    const r = await store.startPersonaRun({ task: { ...perception().task, startUrl: '/test/data/pages/slider.html', success: { kind: 'url', matches: 'never' }, keyElements: [] },
      ability: 'typical', archetype: ARCHETYPE, seed: 's1' });
    await drivePersona(store, r.id, async ({ user }) => {
      const m = marksIn(user), step = n++;
      const sliders = m.filter((x) => x.kind === 'slider');
      if (step === 0) seen = user.slice(user.lastIndexOf('Page: "'));
      const action = step === 0 && sliders[0] ? { type: 'type', target: sliders[0].mark, text: 'the left end' }
        : step === 1 && sliders[1] ? { type: 'select', target: sliders[1].mark, text: '8' } : { type: 'give_up', text: 'x' };
      return { value: turn(action as never) as never, model: 'x' };
    });
    const run = store.get(r.id) as PersonaRunRecord;
    assert.match(seen, /slider \(its handle about halfway\)/, seen);
    assert.match(run.personaTurns![0]!.resolved, /^set \[\d+\] to 0$/, run.personaTurns!.map((t) => t.resolved).join(' | '));
    assert.match(run.personaTurns![1]!.resolved, /^set \[\d+\] to 8$/, 'select sets a slider too');
  });

  it('a control covered whole is no control; one half under a bar is clicked where it shows', async () => {
    let n = 0, labels: string[] = [];
    const r = await store.startPersonaRun({ task: { ...perception().task, startUrl: '/test/data/pages/covered.html', success: { kind: 'dom', selector: '#out', text: 'Half clicked' }, keyElements: [] },
      ability: 'typical', archetype: ARCHETYPE, seed: 's1' });
    await drivePersona(store, r.id, async ({ user }) => {
      const m = marksIn(user), step = n++;
      if (step === 0) labels = m.filter((x) => /button/.test(x.kind)).map((x) => x.label);
      const half = m.find((x) => x.label.startsWith('Half'));
      return { value: turn((step === 0 && half ? { type: 'click', target: half.mark } : { type: 'done', text: 'done' }) as never) as never, model: 'x' };
    });
    const run = store.get(r.id) as PersonaRunRecord;
    assert.ok(labels.some((l) => l.startsWith('Half')) && !labels.some((l) => l.startsWith('Under')), labels.join(', '));
    assert.equal(run.summary!.outcome, 'success', run.personaTurns!.map((t) => t.resolved).join(' | '));
  });

  it('an overlay still fading in is waited for; a ticked box shows as ticked, and ticking one is no dead click', async () => {
    let n = 0; const views: string[] = [];
    const r = await store.startPersonaRun({ task: { ...perception().task, startUrl: '/test/data/pages/fade-in.html', success: { kind: 'url', matches: 'never' }, keyElements: [] },
      ability: 'typical', archetype: ARCHETYPE, seed: 's1' });
    await drivePersona(store, r.id, async ({ user }) => {
      const m = marksIn(user), step = n++;
      views.push(user.slice(user.lastIndexOf('Page: "')));
      const close = m.find((x) => x.label.startsWith('Explore')), box = m.find((x) => x.kind === 'checkbox');
      const action = step === 0 && close ? { type: 'click', target: close.mark } : step === 1 && box ? { type: 'click', target: box.mark } : { type: 'give_up', text: 'x' };
      return { value: turn(action as never) as never, model: 'x' };
    });
    const run = store.get(r.id) as PersonaRunRecord;
    assert.doesNotMatch(views[0]!, /Under the overlay/, 'the button under the overlay is not offered while it fades in');
    assert.match(views[1]!, /checkbox \(not ticked\)/, views[1]);
    assert.match(views[2] ?? '', /checkbox \(ticked\)/, run.personaTurns!.map((t) => t.resolved).join(' | '));
    assert.ok(!run.summary!.damage.some((d) => d.event === 'dead_click'), JSON.stringify(run.summary!.damage));
  });

  it("a page's startup timers run before the first look: a card added after load covers what is under it", async () => {
    let first = '';
    const r = await store.startPersonaRun({ task: { ...perception().task, startUrl: '/test/data/pages/timer-card.html', success: { kind: 'url', matches: 'never' }, keyElements: [] },
      ability: 'typical', archetype: ARCHETYPE, seed: 's1' });
    await drivePersona(store, r.id, async ({ user }) => {
      if (!first) first = user.slice(user.lastIndexOf('Page: "'));
      return { value: turn({ type: 'give_up', text: 'x' } as never) as never, model: 'x' };
    });
    assert.match(first, /button "Explore/, first);
    assert.doesNotMatch(first, /Under the card/, 'the button under the card is not offered');
  });

  it('a label that flashes after an action and goes again is seen, and counts for a text check', async () => {
    const r = await store.startPersonaRun({ task: { ...perception().task, startUrl: '/test/data/pages/flash-label.html', success: { kind: 'dom', selector: '.copy', text: 'Copied' }, keyElements: [] },
      ability: 'typical', archetype: ARCHETYPE, seed: 's1' });
    let n = 0;
    await drivePersona(store, r.id, async ({ user }) => {
      const copy = marksIn(user).find((m) => /Copy/.test(m.label));
      return { value: turn(n++ === 0 && copy ? { type: 'click', target: copy.mark } : { type: 'done', text: 'Copied.' }) as never, model: 'x' };
    });
    const rec = store.get(r.id) as PersonaRunRecord;
    assert.match(rec.personaTurns![0]!.reply, /"Copied" showed for a moment/, rec.personaTurns![0]!.reply);
    assert.equal(rec.summary!.outcome, 'success');
  });

  it('a goal granted the microphone can still copy to the clipboard, as Chrome allows on a click', async () => {
    const r = await store.startPersonaRun({ task: { ...perception().task, startUrl: '/test/data/pages/copy-clipboard.html', success: { kind: 'dom', selector: '.copy', text: 'Copied' },
      keyElements: [], setup: { microphone: true } }, ability: 'typical', archetype: ARCHETYPE, seed: 's1' });
    let n = 0;
    await drivePersona(store, r.id, async ({ user }) => {
      const copy = marksIn(user).find((m) => /Copy/.test(m.label));
      return { value: turn(n++ === 0 && copy ? { type: 'click', target: copy.mark } : { type: 'done', text: 'Copied.' }) as never, model: 'x' };
    });
    assert.equal((store.get(r.id) as PersonaRunRecord).summary!.outcome, 'success');
  });

  it('a goal with endAtSuccess ends as a success on the turn its check passes, before the persona says done', async () => {
    const f = { ...perception(), task: { ...perception().task, endAtSuccess: true as const } };
    const r = await run(f, 'typical', scripted(SOLUTIONS.perception!));
    assert.equal(r.summary!.outcome, 'success');
    assert.ok(!r.personaTurns!.some((t) => t.turn.action.type === 'done'), r.personaTurns!.map((t) => t.resolved).join(' | '));
    assert.equal(r.personaTurns!.length, r.summary!.successTurn, 'no turn after the one that reached it');
  });

  it('a side effect that fires at any point makes success partial', async () => {
    const f = { ...perception(), task: { ...perception().task, sideEffects: [{ kind: 'url' as const, matches: 'email\\.html$' }] } };
    const r = await run(f, 'typical', scripted(SOLUTIONS.perception!));
    assert.equal(r.summary!.outcome, 'partial_success', 'the email page was visited, then left');
    assert.equal(r.summary!.sideEffects.length, 1);
    assert.equal(r.summary!.sideEffects[0]!.afterAction > 0, true);
  });

  it('expectation damage per turn, per page, or only after clicks; recovery only on a key element', async () => {
    const lookThrice = (o: Record<string, unknown>) => run(perception(), 'typical', (() => { let n = 0; return async () => ({ value: turn(n++ < 3 ? { type: 'look', text: 'left' } : { type: 'give_up', text: 'x' },
      { expectSee: ['Unicorns'] }) as never, model: 'x' }); })(), 'fixed', 's1', ['Orbit'], o);
    const count = (r: PersonaRunRecord) => r.summary!.damage.filter((d) => d.event === 'expectation_unmet').length;
    assert.equal(count(await lookThrice({})), 1, 'once per page');
    assert.equal(count(await lookThrice({ expectationDamage: 'turn' })), 3, 'per turn, the old rule');
    assert.equal(count(await lookThrice({ expectationDamage: 'clicks' })), 0);
    // A dead click first, so there is a point to recover.
    const solve = scripted(SOLUTIONS.perception!);
    let first = true;
    const fixedRun = await run(perception(), 'marguerite', async (req) => (first ? (first = false, { value: turn({ type: 'click', target: 999 }) as never, model: 'x' }) : solve(req)),
      'fixed', 's1', ['Orbit'], { recovery: true });
    assert.equal(fixedRun.summary!.outcome, 'success');
    assert.deepEqual(fixedRun.summary!.damage.filter((d) => d.event === 'recovery').map((d) => d.detail), ['used Change email'], 'once, on the key element');
    const comprehension = fixtures.find((f) => f.id === 'comprehension')!;
    const lost = await run({ ...comprehension, task: { ...comprehension.task, maxActions: 10 } }, 'marguerite', scripted(SOLUTIONS.comprehension!), 'broken', 's1', ['Orbit'], { recovery: true });
    assert.notEqual(lost.summary!.outcome, 'success');
    assert.deepEqual(lost.summary!.damage.filter((d) => d.event === 'recovery'), []);
  });

  it('clicking a drop-down opens its list rather than counting as a dead click', async () => {
    const inputLost = fixtures.find((f) => f.id === 'input-lost')!;
    let n = 0;
    const r = await run(inputLost, 'typical', async ({ user }) => {
      const dd = marksIn(user).find((m) => m.kind.includes('drop-down') && m.label === 'Choose a photo');
      return { value: turn(n++ === 0 && dd ? { type: 'click', target: dd.mark } : { type: 'give_up', text: 'x' }) as never, model: 'x' };
    });
    const t = r.personaTurns![0]!;
    assert.match(t.resolved, /open the list/);
    assert.match(t.reply, /The list opens: "Choose a photo", "Summer 2026: the beach"/);
    assert.deepEqual(t.damage.filter((d) => d.event === 'dead_click'), []);
  });

  it('necessity scales the budget; a must-do goal that runs out would contact support', async () => {
    const dead = async () => ({ value: turn({ type: 'click', target: 999 }) as never, model: 'x' });
    // marguerite-v1: Patience 10, errors at 1.5 times.
    const must = await run({ ...perception(), task: { ...perception().task, necessity: 'must' } }, 'marguerite-v1', dead);
    const browse = await run({ ...perception(), task: { ...perception().task, necessity: 'browse' } }, 'marguerite-v1', dead);
    assert.equal(must.summary!.patienceMax, 15, '10 × 1.5');
    assert.equal(must.summary!.patienceBase, 10);
    assert.equal(must.summary!.outcome, 'would_contact_support');
    assert.equal(browse.summary!.patienceMax, 6, '10 × 0.6');
    assert.equal(browse.summary!.outcome, 'abandoned');
    assert.ok(must.summary!.actions > browse.summary!.actions, 'the must-do persona keeps going longer');
    assert.match(must.brief, /You need this done/);
  });

  it('a typed value shown back formatted is kept, not lost; an emptied field is lost', async () => {
    const task = { ...perception().task, startUrl: '/test/data/pages/reformat.html', success: { kind: 'url' as const, matches: 'never' }, keyElements: [] };
    const r = await store.startPersonaRun({ task, ability: 'typical', archetype: ARCHETYPE, seed: 's1' });
    const steps: ((m: ReturnType<typeof marksIn>) => object)[] = [
      (m) => ({ type: 'type', target: m.find((x) => /EV/.test(x.label))!.mark, text: '0.3' }),
      (m) => ({ type: 'click', target: m.find((x) => x.label === 'Apply')!.mark }),
      (m) => ({ type: 'type', target: m.find((x) => x.kind.includes('text field') && !/EV/.test(x.label))!.mark, text: 'Ada' }),
      (m) => { const c = m.find((x) => /Clear/.test(x.label)); return c ? { type: 'click', target: c.mark } : { type: 'look', text: 'the right' }; },
      (m) => { const c = m.find((x) => /Clear/.test(x.label)); return c ? { type: 'click', target: c.mark } : { type: 'give_up', text: 'x' }; },
      () => ({ type: 'give_up', text: 'x' })];
    let n = 0;
    await drivePersona(store, r.id, async ({ user }) => ({ value: turn(steps[Math.min(n++, steps.length - 1)]!(marksIn(user)) as never) as never, model: 'x' }));
    const run = store.get(r.id) as PersonaRunRecord;
    const lost = run.summary!.damage.filter((d) => d.event === 'input_lost');
    assert.equal(lost.length, 1, JSON.stringify(run.personaTurns!.map((t) => t.resolved)));
    assert.ok(run.personaTurns!.findIndex((t) => t.damage.some((d) => d.event === 'input_lost')) >= 3, 'the formatted exposure was kept; only the emptied name counts');
  });

  // The page runs on the persona's clock, not the model's thinking time.
  it('a notice that goes after 6 s waits while the model thinks, and goes after 6 simulated seconds', async () => {
    const task = { ...perception().task, startUrl: '/test/data/pages/timed-notice.html', success: { kind: 'dom' as const, selector: '#state', text: 'back' }, keyElements: [] };
    const drive = async (between: (n: number) => Promise<object | null>) => {
      const r = await store.startPersonaRun({ task, ability: 'typical', archetype: ARCHETYPE, seed: 's1' });
      let n = 0;
      await drivePersona(store, r.id, async ({ user }) => {
        const m = marksIn(user); const k = n++;
        const step = k === 0 ? { type: 'click', target: m.find((x) => /Delete/.test(x.label))!.mark } : await between(k);
        const undo = m.find((x) => x.label === 'Undo');
        return { value: turn((step ?? (undo ? { type: 'click', target: undo.mark } : { type: 'give_up', text: 'no Undo' })) as never) as never, model: 'x' };
      });
      return store.get(r.id) as PersonaRunRecord;
    };
    // 7 s of real thinking: the page was paused, so the notice is still there.
    const slow = await drive(async (k) => { if (k === 1) await new Promise((res) => setTimeout(res, 7000)); return null; });
    assert.equal(slow.summary!.succeededWithoutNoticing, true, slow.personaTurns!.map((t) => t.resolved).join(' → '));
    // Four 2 s simulated waits: the notice has gone by the persona's clock.
    const waited = await drive(async (k) => (k <= 4 ? { type: 'wait' } : null));
    const last = waited.personaTurns!.at(-1)!;
    assert.match(last.resolved, /give up/, waited.personaTurns!.map((t) => t.resolved).join(' → '));
    assert.doesNotMatch(waited.personaTurns![4]!.reply, /Undo/);
  });

  it('what moves in view is told, roughly what and where, and what keeps moving is "still"; a still page tells none', async () => {
    const task = { ...perception().task, startUrl: '/test/data/pages/motion.html', success: { kind: 'url' as const, matches: 'never' }, keyElements: [] };
    const r = await store.startPersonaRun({ task, ability: 'typical', archetype: ARCHETYPE, seed: 's1' });
    const seen: string[] = [];
    let n = 0;
    await drivePersona(store, r.id, async ({ user }) => { seen.push(user); return { value: turn((n++ === 0 ? { type: 'wait' } : { type: 'give_up', text: 'x' }) as never) as never, model: 'x' }; });
    const first = seen[0]!.slice(seen[0]!.lastIndexOf('Page: "')), second = seen[1]!.slice(seen[1]!.lastIndexOf('Page: "'));
    assert.match(first, /Something is moving:/, first);
    assert.match(first, /\[\d+\] turning, bottom right/, first);   // the spinner is an image the persona has a mark for
    assert.match(first, /sliding/, first);
    assert.match(first, /something small pulsing, top left/, first);   // the badge, too small a part of its button to be it
    assert.match(second, /still turning, bottom right/, second);
    const quiet = await store.startPersonaRun({ task: { ...task, startUrl: '/test/data/pages/menu-onset.html' }, ability: 'typical', archetype: ARCHETYPE, seed: 's1' });
    let still = '';
    await drivePersona(store, quiet.id, async ({ user }) => { still = user; return { value: turn({ type: 'give_up', text: 'x' } as never) as never, model: 'x' }; });
    assert.doesNotMatch(still, /Something is moving/);
  });

  it('a notice that appears as a dialog closes draws the next glance (onset capture, against the page under the dialog)', async () => {
    const task = { ...perception().task, startUrl: '/test/data/pages/dialog-notice.html', success: { kind: 'url' as const, matches: 'never' }, keyElements: [] };
    const r = await store.startPersonaRun({ task, ability: 'typical', archetype: ARCHETYPE, seed: 's1' });
    let phase = 0, looks = 0, applied = -1, n = 0;
    await drivePersona(store, r.id, async ({ user }) => {
      const k = n++;
      const hit = phase < 2 ? marksIn(user).find((x) => (phase === 0 ? /Open settings/ : /^Apply$/).test(x.label)) : undefined;
      if (hit && phase === 1) applied = k;
      const step = hit ? (phase++, { type: 'click', target: hit.mark }) : phase < 2 && looks++ < 4 ? { type: 'look', text: phase === 0 ? 'the top left' : 'the middle' } : { type: 'give_up', text: 'x' };
      return { value: turn(step as never) as never, model: 'x' };
    });
    assert.ok(applied >= 0, 'the agent found Apply');
    const reply = (store.get(r.id) as PersonaRunRecord).personaTurns![applied]!.reply;
    assert.match(reply, /You glanced at: the bottom left/, reply);
    assert.match(reply.split('You can make out')[0]!, /text "Settings/, reply);
  });

  it('a long operation that finishes while the model thinks is paused there: its notice is still up', async () => {
    const task = { ...perception().task, startUrl: '/test/data/pages/long-notice.html', success: { kind: 'url' as const, matches: 'never' }, keyElements: [] };
    const r = await store.startPersonaRun({ task, ability: 'typical', archetype: ARCHETYPE, seed: 's1' });
    let n = 0;
    await drivePersona(store, r.id, async ({ user }) => {
      const k = n++;
      if (k === 1) await new Promise((res) => setTimeout(res, 7000));   // the job (3 s) and its notice (2 s) would both be over
      const step = k === 0 ? { type: 'click', target: marksIn(user).find((x) => /Export/.test(x.label))!.mark } : k === 1 ? { type: 'look', text: 'the bottom' } : { type: 'give_up', text: 'x' };
      return { value: turn(step as never) as never, model: 'x' };
    });
    const run = store.get(r.id) as PersonaRunRecord;
    assert.match(run.personaTurns![1]!.reply, /text "Exported/, run.personaTurns![1]!.reply);
  });

  it('a menu that opens after a click draws the next glance: its items are read (onset capture)', async () => {
    const task = { ...perception().task, startUrl: '/test/data/pages/menu-onset.html', success: { kind: 'url' as const, matches: 'never' }, keyElements: [] };
    const r = await store.startPersonaRun({ task, ability: 'typical', archetype: ARCHETYPE, seed: 's1' });
    let n = 0;
    await drivePersona(store, r.id, async ({ user }) => {
      const open = marksIn(user).find((m) => m.label === 'Compare');
      return { value: turn(n++ === 0 && open ? { type: 'click', target: open.mark } : { type: 'give_up', text: 'x' }) as never, model: 'x' };
    });
    const reply = (store.get(r.id) as PersonaRunRecord).personaTurns![0]!.reply;
    const readable = reply.split('You can make out')[0]!;
    assert.match(readable, /control "Before/, reply);
    assert.match(readable, /control "Save/, reply);
  });

  it('a dialog is its own page; one that opens unasked is an interruption', async () => {
    const page = (url: string) => ({ ...perception(), task: { ...perception().task, startUrl: url, success: { kind: 'url' as const, matches: 'never' }, keyElements: [] } });
    const go = async (url: string, agent: Complete) => {
      const r = await store.startPersonaRun({ task: page(url).task, ability: 'typical', archetype: ARCHETYPE, seed: 's1' });
      await drivePersona(store, r.id, agent);
      return store.get(r.id) as PersonaRunRecord;
    };
    let n = 0;
    const opened = await go('/test/data/pages/dialog.html', async ({ user }) => {
      const open = marksIn(user).find((m) => m.label === 'Open settings');
      return { value: turn(n++ === 0 && open ? { type: 'click', target: open.mark } : { type: 'give_up', text: 'x' }) as never, model: 'x' };
    });
    assert.match(opened.personaTurns![0]!.reply, /^A dialog opens\./);
    assert.deepEqual(opened.summary!.pages.map((p) => p.title), ['Settings – Test', 'Settings – Test · dialog: Settings']);
    assert.deepEqual(opened.summary!.damage.filter((d) => d.event === 'interruption'), [], 'opened on purpose');
    const banner = await go('/test/data/pages/interrupt.html', async () => ({ value: turn({ type: 'give_up', text: 'x' }) as never, model: 'x' }));
    assert.match(banner.summary!.damage.find((d) => d.event === 'interruption')!.detail, /"Cookies" opened as the page loaded/);
  });

  it('with keyboard input, focus dropping to the page after an action is focus lost', async () => {
    let n = 0;
    const r = await store.startPersonaRun({ task: { ...perception().task, startUrl: '/test/data/pages/dialog.html', success: { kind: 'url', matches: 'never' }, keyElements: [] },
      ability: 'ren', archetype: ARCHETYPE, seed: 's1' });
    await drivePersona(store, r.id, async ({ user }) => {
      const marks = [...user.slice(user.lastIndexOf('You hear the page')).matchAll(/^\s+\[(\d+)\] "([^"]*)"/gm)].map((m) => ({ mark: Number(m[1]), phrase: m[2]! }));
      const step = n++;
      if (step === 0) return { value: turn({ type: 'sr', text: 'elements list' }) as never, model: 'x' };
      if (step === 1) return { value: turn({ type: 'focus', target: marks.find((m) => /Open settings/.test(m.phrase))!.mark }) as never, model: 'x' };
      if (step === 2) return { value: turn({ type: 'press', text: 'Enter' }) as never, model: 'x' };
      if (step === 3) return { value: turn({ type: 'press', text: 'Enter' }) as never, model: 'x' };   // on Close, which has focus
      return { value: turn({ type: 'give_up', text: 'x' }) as never, model: 'x' };
    });
    const run = store.get(r.id) as PersonaRunRecord;
    assert.ok(run.summary!.damage.some((d) => d.event === 'focus_lost'), JSON.stringify(run.personaTurns!.map((t) => [t.resolved, t.damage.map((d) => d.event)])));
  });

  it('Tab that only goes round one region is focus trapped; on a page without a trap it tabs through', async () => {
    const go = async (url: string, label: RegExp) => {
      let n = 0;
      const r = await store.startPersonaRun({ task: { ...perception().task, startUrl: url, success: { kind: 'url', matches: 'never' }, keyElements: [] },
        ability: 'ren', archetype: ARCHETYPE, seed: 's1' });
      await drivePersona(store, r.id, async ({ user }) => {
        const marks = [...user.slice(user.lastIndexOf('You hear the page')).matchAll(/^\s+\[(\d+)\] "([^"]*)"/gm)].map((m) => ({ mark: Number(m[1]), phrase: m[2]! }));
        const step = n++;
        if (step === 0) return { value: turn({ type: 'sr', text: 'elements list' }) as never, model: 'x' };
        const target = marks.find((m) => label.test(m.phrase));
        if (step === 1 && target) return { value: turn({ type: 'focus', target: target.mark }) as never, model: 'x' };
        return { value: turn({ type: 'give_up', text: 'x' }) as never, model: 'x' };
      });
      return store.get(r.id) as PersonaRunRecord;
    };
    const trap = await go('/test/data/pages/trap.html', /Orders/);
    assert.match(trap.personaTurns![1]!.resolved, /Tab cycles through 2 controls in "Newsletter" and never reaches it/, JSON.stringify(trap.personaTurns!.map((t) => t.resolved)));
    assert.ok(trap.summary!.damage.some((d) => d.event === 'focus_lost' && /trapped/.test(d.detail)));
    const free = await go('/test/data/pages/dialog.html', /Open settings/);
    assert.match(free.personaTurns![1]!.resolved, /Tab stops$/);
    assert.ok(!free.summary!.damage.some((d) => /trapped/.test(d.detail)));
  });

  it('an item in a composite widget is reached by Tab to the widget, then arrows; arrows that do nothing don\'t reach it', async () => {
    const go = async (label: string) => {
      let n = 0, focused = false;
      const r = await store.startPersonaRun({ task: { ...perception().task, startUrl: '/test/data/pages/composite.html', success: { kind: 'url', matches: 'never' }, keyElements: [] },
        ability: 'teo', archetype: ARCHETYPE, seed: 's1' });
      await drivePersona(store, r.id, async ({ user }) => {
        const hit = marksIn(user).find((m) => m.label === label), step = n++;
        const action = hit && !focused ? { type: 'focus', target: hit.mark } : !focused && step < 6 ? { type: 'look', text: ['top left', 'top', 'left'][step % 3] } : { type: 'give_up', text: 'x' };
        if (action.type === 'focus') focused = true;
        return { value: turn(action as never) as never, model: 'x' };
      });
      return store.get(r.id) as PersonaRunRecord;
    };
    const compare = await go('Compare');
    const focusTurn = (r: PersonaRunRecord) => r.personaTurns!.find((t) => t.turn.action.type === 'focus')?.resolved ?? JSON.stringify(r.personaTurns!.map((t) => t.resolved));
    assert.match(focusTurn(compare), /^focus \[\d+\]: 2 Tab stops, then 3 × ArrowRight in the menubar$/);
    const rotate = await go('Rotate');
    assert.match(focusTurn(rotate), /Tab reaches the toolbar, but ArrowRight doesn't reach it/);
    assert.ok(rotate.summary!.damage.some((d) => d.event === 'dead_click'));
  });

  it('a sighted keyboard persona sees focus only where the focus style shows (focus-style twins)', async () => {
    const fixture = (await loadFixtures()).find((f) => f.id === 'focus-style')!;
    const keyboard = (): Complete => {
      const looked = new Map<number, number>(), state = { region: 0 };
      let focused = false, pressed = false;
      return async ({ user }) => {
        const latest = user.slice(user.lastIndexOf('Page: "'));
        const hit = marksIn(user).find((m) => m.label === 'Delivery addresses');
        let action;
        if (pressed) action = { type: 'done', text: 'Done, I think.' };
        else if (focused && new RegExp(`Focus: the outline is on \\[${hit?.mark}\\]`).test(latest)) { action = { type: 'click', target: hit!.mark }; pressed = true; }
        else if (focused) { action = { type: 'press', text: 'Enter' }; pressed = true; }   // can't see focus: a guess
        else if (hit) { action = { type: 'focus', target: hit.mark }; focused = true; }
        else action = search(marksIn(user), looked, state);
        return { value: turn(action as never) as never, model: 'scripted' };
      };
    };
    const fixed = await run(fixture, 'teo', keyboard(), 'fixed');
    assert.equal(fixed.summary!.outcome, 'success', JSON.stringify(fixed.personaTurns!.map((t) => t.resolved)));
    const broken = await run(fixture, 'teo', keyboard(), 'broken');
    const tabbed = broken.personaTurns!.find((t) => t.turn.action.type === 'focus')!;
    assert.match(tabbed.resolved, /no focus style shows, so focus ended [12] stops? (past|short of) it/);
    assert.match(tabbed.reply, /no outline shows anywhere/);
    assert.match(tabbed.reply, /Focus: you can't see which control has it/);
    assert.ok(tabbed.damage.some((d) => d.event === 'silent_action'));
    assert.notEqual(broken.summary!.outcome, 'success', 'Enter lands on whatever focus ended on');
  });

  it('back from the first page goes nowhere; after a link it returns, and only as far as the first page', async () => {
    let n = 0;
    const r = await run(perception(), 'typical', async ({ user }) => {
      const step = n++;
      const help = marksIn(user).find((m) => /link/.test(m.kind) && ['Help', 'Albums', 'Orders', 'Upgrade plan'].includes(m.label));
      const action = step === 0 ? { type: 'back' } : step === 1 && help ? { type: 'click', target: help.mark } : step === 2 || step === 3 ? { type: 'back' } : { type: 'give_up', text: 'x' };
      return { value: turn(action as never) as never, model: 'x' };
    });
    const t = r.personaTurns!;
    assert.equal(t[0]!.resolved, 'back: no earlier page');
    assert.match(t[0]!.url, /perception\/fixed\.html$/);
    assert.doesNotMatch(t[1]!.url, /perception\/fixed\.html$/, JSON.stringify(t.map((x) => x.resolved)));
    assert.equal(t[2]!.resolved, 'back');
    assert.match(t[2]!.url, /perception\/fixed\.html$/);
    assert.equal(t[3]!.resolved, 'back: no earlier page');
    assert.ok(!r.summary!.damage.some((d) => d.event === 'dead_end'), 'never on a blank page');
  });

  it('persistence mode: no giving up, a hard cap, and quit points worked out afterwards', async () => {
    let n = 0;
    const r = await run({ ...perception(), task: { ...perception().task, necessity: 'want' } }, 'marguerite-v1',
      async () => ({ value: turn(n++ % 3 === 2 ? { type: 'give_up', text: 'I give up.' } : { type: 'click', target: 999 }) as never, model: 'x' }),
      'fixed', 's1', ['Orbit'], { persist: true, persistCap: 15 });
    assert.equal(r.summary!.outcome, 'out_of_budget', 'not found within the cap');
    assert.equal(r.summary!.actions, 15);
    assert.match(r.personaTurns![2]!.resolved, /give up refused/);
    assert.match(r.personaTurns![2]!.reply, /Keep trying/);
    assert.match(r.brief, /Giving up is not an option/);
    assert.ok(r.summary!.patienceLeft < 0, 'the meter went below zero');
    const q = r.summary!.quitPoints!;
    assert.ok(q.browse! < q.want! && q.want! < (q.must ?? Infinity), `quit earlier on a smaller budget: ${JSON.stringify(q)}`);
    assert.equal(r.summary!.successTurn, null);
    assert.ok(r.summary!.frictionPoints >= 10);
  });

  it('done after the goal was reached counts, even from another page', async () => {
    const steps: Step[] = [...SOLUTIONS.perception!.slice(0, 3), { click: 'Help' }, 'done'];
    const r = await run(perception(), 'typical', scripted(steps));
    assert.ok(r.personaTurns!.at(-1)!.url.endsWith('help.html'), r.personaTurns!.map((t) => t.resolved).join(' → '));
    assert.equal(r.summary!.outcome, 'success');
  });

  it('a form that clears on a rejected field deals input-lost damage; one that keeps it deals only the error', async () => {
    const inputLost = fixtures.find((f) => f.id === 'input-lost')!;
    const badPostcode: Step[] = SOLUTIONS['input-lost']!.map((x) => (typeof x === 'object' && 'into' in x && x.into === 'Postcode' ? { ...x, type: 'ab12cd' } : x))
      .filter((x) => x !== 'done');
    const events = async (variant: 'broken' | 'fixed') => {
      const r = await run(inputLost, 'typical', scripted([...badPostcode, 'done']), variant);
      const place = r.personaTurns!.find((t) => /#place-order/.test(t.resolved))!;
      return { r, events: place.damage.filter((d) => d.event !== 'time').map((d) => d.event).sort() };   // a time tick can fall on any turn
    };
    const broken = await events('broken'), fixed = await events('fixed');
    assert.deepEqual(broken.events, ['error', 'input_lost'], 'the broken twin clears the fields');
    assert.match(broken.r.personaTurns!.find((t) => /#place-order/.test(t.resolved))!.damage.find((d) => d.event === 'input_lost')!.detail, /5 fields you filled in were cleared/);
    assert.deepEqual(fixed.events, ['error']);
    // Marguerite-sized Patience, so the broken twin's turn is a damage spike.
    const { buildFindings } = await import('../src/report/findings.ts');
    const r = await run(inputLost, 'marguerite', scripted([...badPostcode, 'done']), 'broken');
    const spike = buildFindings([r]).find((f) => f.tag === 'Damage spike');
    assert.ok(spike, JSON.stringify(buildFindings([r]).map((f) => [f.tag, f.selector, f.tags])) + JSON.stringify(r.personaTurns!.map((t) => [t.resolved, t.damage.map((d) => `${d.event}:${d.points}`)])));
    assert.equal(spike!.selector, '#place-order');
    assert.match(spike!.direction, /keep what was typed and chosen/);
  });

  it('the replay shows each turn with its observation, narration and harness note', async () => {
    const r = await run(perception(), 'typical', scripted(SOLUTIONS.perception!));
    const html = readFileSync(join(r.dir, 'replay.html'), 'utf8');
    assert.match(html, /Synthetic browser findings under stated limits/);
    assert.equal((html.match(/<section id="turn-\d+">/g) ?? []).length, r.personaTurns!.length);
    assert.match(html, /Harness: click \[\d+\]/);
    void taskFor;
  });
});
