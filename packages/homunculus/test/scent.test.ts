import assert from 'node:assert/strict';
import { it } from 'node:test';
import { glance } from '@dxts/perceive/attention/glance.ts';
import { legibleUnits } from '@dxts/perceive/perceive/perceive.ts';
import type { PerceivedElement } from '@dxts/perceive/perceive/extract.ts';
import { runFindings } from '../src/report/findings.ts';
import type { PersonaRunRecord } from '../src/runners/runs.ts';
import { MODELS, SCENT_MODEL, scentScores } from '@dxts/perceive/scent/embed.ts';
import { GoalScent } from '@dxts/perceive/scent/scent.ts';
import { PageView } from '@dxts/perceive/view.ts';
import { Chances, mulberry32 } from '@dxts/core/chance.ts';
import { loadAbility } from '@dxts/core/personas.ts';
import { NEUTRAL_ARCHETYPE } from '../src/runners/runs.ts';
import { scentLines, scentLint } from '@dxts/perceive/scent/lint.ts';

const GOAL = 'My print arrived with a crease across it. I want them to send me a new copy of the damaged print, not a refund.';

it('scent: the pinned model scores labels in the goal\'s words above unrelated ones, the same every time', async () => {
  assert.match(MODELS[SCENT_MODEL]!.revision, /^[0-9a-f]{40}$/);
  const [damaged, gift, empty] = await scentScores(GOAL, ['Report a damaged print', 'Gift cards', '']);
  assert.ok(damaged! > 0.5 && gift! < 0.2, `damaged ${damaged}, gift cards ${gift}`);
  assert.equal(empty, 0);
  assert.deepEqual(await scentScores(GOAL, ['Report a damaged print']), [damaged]);
  const s = new GoalScent(GOAL);
  await s.prepare(['  Report a damaged print ']);
  assert.equal(s.of('Report a damaged print'), damaged);
  assert.equal(s.of('never prepared'), undefined);
});

// Two 16 px links on a 400 × 800 viewport: one at the centre, where the gist fixation lands, one far below.
const viewing = { distanceCm: 50, zoom: 1 };
const link = (id: number, text: string, y: number): PerceivedElement => {
  let x = 150;
  const words = text.split(' ').map((w) => { const b = { x, y, width: w.length * 8, height: 18 }; x += b.width + 4; return { text: w, box: b }; });
  return { id, selector: `#l${id}`, tag: 'a', role: 'link', kind: 'control', native: true, text, landmarks: [], words,
    box: { x: 150, y, width: x - 154, height: 18 }, font: { family: 'x', sizePx: 16, weight: 400, capHeightPx: 11.5, xHeightPx: 8 },
    color: 'rgb(26, 95, 180)', background: 'rgb(255, 255, 255)', filled: false } as unknown as PerceivedElement;
};

it('satisficeAt: a glance stops at the first fixation from which a good-enough control reads in full', () => {
  const near = link(0, 'Return', 391), far = link(1, 'Report damage', 700);
  const elements = [near, far];
  const base = { elements, viewport: { x: 0, y: 0, width: 400, height: 800 }, viewing, count: 5, newPage: true, previous: [], random: () => 0.5 };
  const reads = (el: PerceivedElement, f: { x: number; y: number }[]) => legibleUnits(el, elements, f, viewing, 1).length >= el.words.length;
  assert.equal(glance(base).length, 5, 'without it, the whole glance');
  const stopped = glance({ ...base, satisfice: { candidates: [near], reads } });
  assert.equal(stopped.length, 1, 'the gist fixation reads it, and the glance ends there');
  assert.equal(stopped[0]!.satisficed, 0);
  assert.equal(glance({ ...base, satisfice: { candidates: [far], reads: () => false } }).length, 5);
});

const run = (turns: object[]): PersonaRunRecord => ({
  id: 'r', task: { id: 'g', prompt: 'p', keyElements: ['#key'] }, summary: { outcome: 'gave_up', patienceMax: 6 },
  personaTurns: turns.map((t, i) => ({ n: i + 1, url: 'http://x/', clockAtEnd: i, damage: [], resolved: 'ok', ...t })),
} as unknown as PersonaRunRecord);
const key = (scent: number, legible: number, zone = legible ? 'legible' : 'missed') => ({ selector: '#key', element: 'a.key', zone, legible, words: 3,
  misunderstood: [], nearestFixationDeg: legible ? 0 : 4, fontPx: 16, contrast: 7, region: 'bottom', inFirstViewport: true, scent, label: 'Communication' });

it('findings: a skimmer who took a good-enough link read first is drawn by a competing link', () => {
  const r = run([{ keys: [key(0.65, 0)], target: 'a.other', turn: { action: { type: 'click' } },
    scent: { target: { label: 'Return an unwanted print', scent: 0.49 }, satisficed: { element: 'a.other', label: 'Return an unwanted print', scent: 0.49 } } }]);
  const [f] = runFindings(r);
  assert.equal(f!.tag, 'Navigation: competing link');
  assert.match(f!.why, /Return an unwanted print.*0\.49.*before reading this one \(0\.65\)/);
  // Good enough to take on its own (COMPETES), though below the key and the glance didn't stop at it.
  const good = run([{ keys: [key(0.65, 0)], target: 'a.other', turn: { action: { type: 'click' } }, scent: { target: { label: 'Reprint a photo', scent: 0.59 } } }]);
  assert.equal(runFindings(good)[0]!.tag, 'Navigation: competing link');
  const weak = run([{ keys: [key(0.65, 0)], target: 'a.other', turn: { action: { type: 'click' } }, scent: { target: { label: 'Gift cards', scent: 0.09 } } }]);
  assert.equal(runFindings(weak)[0]!.tag, 'Perception: never fixated');
});

it('findings: a key read and passed over, its label far from the goal, is weak scent', () => {
  const r = run([{ keys: [key(0.06, 3)], target: 'a.other', turn: { action: { type: 'click' } }, scent: { target: { label: 'Order history', scent: 0.04 } } }]);
  const [f] = runFindings(r);
  assert.equal(f!.tag, 'Navigation: weak scent');
  assert.match(f!.why, /0\.06/);
  const strong = run([{ keys: [key(0.5, 3)], target: 'a.other', turn: { action: { type: 'click' } }, scent: { target: { label: 'Order history', scent: 0.04 } } }]);
  assert.equal(runFindings(strong)[0]!.tag, 'Navigation: other');
});

it('findings: a key made out, never read, with none of the words the persona looked for, is weak scent', () => {
  const turn = (expectSee: string[]) => ({ keys: [key(0.06, 0, 'detected')], target: 'a.other', turn: { action: { type: 'look' }, expectSee } });
  const [f] = runFindings(run([turn(['Email preferences', 'Notifications'])]));
  assert.equal(f!.tag, 'Navigation: weak scent');
  assert.match(f!.why, /looking for "Email preferences", "Notifications"; none is in its label, which scores 0\.06/);
  // It would have been recognised, so not reading it is about seeing.
  assert.equal(runFindings(run([turn(['communications'])]))[0]!.tag, 'Perception: missed');
});

it('scent lint: a link read before the key and good enough to take competes; a weak key is weak; no key lists the draws', async () => {
  const extract = { elements: [link(0, 'Gift cards', 300), link(1, 'Reprint a photo', 450), link(2, 'Report a damaged print', 700)] } as never;
  const r = await scentLint(extract, new GoalScent(GOAL), '#l2');
  assert.equal(r.key?.label, 'Report a damaged print');
  assert.equal(r.weak, false);
  assert.deepEqual(r.competitors.map((c) => [c.label, c.before]), [['Reprint a photo', true]]);
  assert.match(scentLines(r)[0]!, /^competing link: "Reprint a photo" 0\.\d\d, read before it; "Report a damaged print"/);
  const weak = await scentLint(extract, new GoalScent(GOAL), '#l0');
  assert.equal(weak.weak, true);
  assert.ok(weak.competitors.some((c) => c.label === 'Reprint a photo' && c.above && !c.before));
  // A key below 0.3 isn't weak when the page's best label is under twice it.
  const fixed = { prepare: async () => {}, of: (t: string) => ({ 'Invite people': 0.24, 'Upload photos': 0.44, Orbit: -0.02 })[t] ?? 0 } as unknown as GoalScent;
  const page = { elements: [link(0, 'Upload photos', 300), link(1, 'Invite people', 450)] } as never;
  assert.equal((await scentLint(page, fixed, '#l1')).weak, false);
  assert.equal((await scentLint({ elements: [link(0, 'Upload photos', 300), link(1, 'Orbit', 450)] } as never, fixed, '#l1')).weak, true);
  assert.match(scentLines(await scentLint(extract, new GoalScent(GOAL)))[0]!, /^would draw a skimmer .*"Report a damaged print"/);
});

it('competing headings: a click under another heading that scores above the key\'s is tagged; the lint finds the heading', async () => {
  const heading = { label: 'Delivery and addresses', scent: 0.48 };
  const k = { ...key(0.61, 0), heading: { label: 'Changes and refunds', scent: 0.18 } };
  const r = run([{ keys: [k], target: 'a.book', turn: { action: { type: 'click' } }, scent: { target: { label: 'Your address book', scent: 0.27, heading } } }]);
  const [f] = runFindings(r);
  assert.equal(f!.tag, 'Navigation: competing heading');
  assert.match(f!.why, /"Your address book" under "Delivery and addresses" \(scent 0\.48\); this one is under "Changes and refunds" \(0\.18\)/);
  const weak = run([{ keys: [k], target: 'a.book', turn: { action: { type: 'click' } }, scent: { target: { label: 'Your address book', scent: 0.27, heading: { label: 'Questions people ask', scent: 0.01 } } } }]);
  assert.notEqual(runFindings(weak)[0]!.tag, 'Navigation: competing heading');
  const h = (id: number, text: string, y: number) => ({ ...link(id, text, y), kind: 'heading', role: 'heading', tag: 'h2' }) as PerceivedElement;
  const stub = { prepare: async () => {}, of: (t: string) => ({ 'Delivery and addresses': 0.48, 'Your address book': 0.27, 'Changes and refunds': 0.18, 'Change where an order is sent': 0.61, 'Questions people ask': 0.01 })[t] ?? 0 } as unknown as GoalScent;
  const page = (top: string) => ({ elements: [h(0, top, 100), link(1, 'Your address book', 150), h(2, 'Changes and refunds', 300), link(3, 'Change where an order is sent', 350)] }) as never;
  const lint = await scentLint(page('Delivery and addresses'), stub, '#l3');
  assert.deepEqual(lint.headings.map((x) => [x.label, x.before, x.above]), [['Delivery and addresses', true, true]]);
  assert.match(scentLines(lint).join('\n'), /competing heading: "Delivery and addresses" 0\.48, read before and scores above "Changes and refunds" 0\.18, over "Change where an order is sent"/);
  assert.deepEqual((await scentLint(page('Questions people ask'), stub, '#l3')).headings, []);
});

it('expectSee by meaning: a label matched to a sought phrase is recognised from as far as a sought word', async () => {
  // A few degrees below the gist fixation: too far to read, near enough to recognise.
  const elements = [link(0, 'Return', 391), link(1, 'Preferences', 470)];
  const extract = { url: 'http://x/', title: 'x', viewport: { width: 400, height: 800 }, scroll: { x: 0, y: 0 }, document: { width: 400, height: 800 }, elements };
  const ability = await loadAbility('typical');
  const seen = (meant?: Set<number>) => {
    const view = new PageView(ability, NEUTRAL_ARCHETYPE, [], viewing, new Chances(7), mulberry32(7), extract);
    view.glance({ newPage: true, count: 1, flustered: false, seeking: ['Settings'], ...(meant ? { meant } : {}) });
    return view.observation('fine').text;
  };
  assert.doesNotMatch(seen(), /"Preferences"/, 'no word of "Settings" in it: a shape');
  assert.match(seen(new Set([1])), /"Preferences"/);
});

it('the scent pull: a label partly read that matches the goal draws the next fixations to finish it', () => {
  // "Reprint" sits under the gist fixation; the rest of its label and the unrelated link are out of reach.
  const near = link(0, 'Reprint a photo of the garden', 391), other = link(1, 'Terms of use and privacy', 600);
  near.words.forEach((w, i) => { w.box.x = 160 + i * 140; });   // so one fixation can't read them all
  near.box = { x: 160, y: 391, width: 800, height: 18 };
  const elements = [near, other];
  const base = { elements, viewport: { x: 0, y: 0, width: 1000, height: 800 }, viewing, count: 4, newPage: true, previous: [] };
  const legible = (el: PerceivedElement, p: { x: number; y: number }) => legibleUnits(el, elements, [p], viewing, 1).length > 0;
  const onNear = (scent: boolean) => {
    let n = 0;
    for (let seed = 0; seed < 40; seed++) {
      let x = seed * 7919 % 2147483647;
      const random = () => ((x = (x * 48271) % 2147483647) / 2147483647);
      const fx = glance({ ...base, random, ...(scent ? { scent: { of: new Map([[0, 0.9], [1, 0.05]]), legible } } : {}) });
      n += fx.slice(1).filter((f) => f.elementId === 0).length;
    }
    return n;
  };
  const without = onNear(false), withPull = onNear(true);
  assert.ok(withPull > without * 1.3, `fixations on the matching label: ${withPull} with the pull, ${without} without`);
});
