import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { choiceSec, Clock, KLM, pointingSec, readingSec, speechSec, typingSec } from '@dxts/core/clock.ts';
import { flusteredAttention, Patience } from '@dxts/core/patience.ts';
import { serve, type Served } from '@dxts/perceive/browser/serve.ts';
import { contextFor } from '@dxts/perceive/browser/session.ts';
import { loadFixtures, taskFor, type Fixture } from '@dxts/core/fixtures.ts';
import { loadAbility, REPO } from '@dxts/core/personas.ts';

const close = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a}, want ${b}`);

it('reproduces the spec\'s operator times', () => {
  // D = 300, W = 20 along the movement: log2(16) = 4
  close(pointingSec({ x: 0, y: 10 }, { x: 290, y: 0, width: 20, height: 20 }, 'mouse'), 0.2 + 0.18 * 4, 'mouse, Fitts');
  close(pointingSec({ x: 0, y: 10 }, { x: 290, y: 0, width: 20, height: 20 }, 'touch'), 0.2 + 0.1 * 4, 'touch, Fitts');
  close(pointingSec({ x: 10, y: 0 }, { x: 0, y: 290, width: 100, height: 20 }, 'mouse'), 0.2 + 0.18 * 4, 'W is the extent along the movement');
  close(choiceSec(3), 0.4, 'Hick, n = 3');
  close(typingSec(10), 2.8, 'ten keystrokes');
  close(readingSec(240, 'normal'), 60, 'normal reading, 240 wpm');
  close(readingSec(450, 'skim'), 60, 'skimming, 450 wpm');
  close(readingSec(180, 'thorough'), 60, 'thorough reading, 180 wpm');
  close(speechSec(300), 60, 'a screen reader at 300 wpm');
  assert.equal(KLM.decide, 1.35);
});

it('the clock logs where the time went', () => {
  const c = new Clock();
  c.add(KLM.decide, 'decide');
  c.add(0.7, 'point: Change email');
  c.add(0.25, 'fixation');
  c.add(-1, 'ignored');
  close(c.seconds, 2.3, 'total');
  assert.deepEqual(c.totals(), { decide: 1.35, point: 0.7, fixation: 0.25, ignored: 0 });
});

it('Patience drains with time, faster under time pressure, and not at all for the baseline', () => {
  const p = new Patience({ max: 10, secondsPerPatience: 20 });
  assert.equal(p.tick(45), 2);
  assert.equal(p.tick(45), 0, 'no double counting');
  assert.equal(p.tick(60), 1);
  const hurried = new Patience({ max: 10, secondsPerPatience: 20, timePressure: 2 });
  assert.equal(hurried.tick(45), 4);
  const baseline = new Patience({ max: 99, secondsPerPatience: 0 });
  assert.equal(baseline.tick(10_000), 0);
});

it('damage follows the table; error and wait damage scale with temperament, rounded up', () => {
  const p = new Patience({ max: 20, secondsPerPatience: 0, errorMultiplier: 1.5, waitMultiplier: 2 });
  assert.equal(p.damage('error', 'validation message', 1), 3);
  assert.equal(p.damage('input_lost', 'form cleared', 2), 6);
  assert.equal(p.damage('dead_click', 'nothing changed', 3), 1);
  assert.equal(p.wait(2, 4), 0, 'two seconds is free');
  assert.equal(p.wait(3.9, 4), 0, 'not a full two seconds over');
  assert.equal(p.wait(7, 5), 4, 'two full steps over, doubled');
  assert.equal(p.current, 20 - 3 - 6 - 1 - 4);
  assert.deepEqual(p.log.map((e) => e.event), ['error', 'input_lost', 'dead_click', 'wait']);
});

it('bands, flustered state and the feeling line', () => {
  const at = (n: number) => { const p = new Patience({ max: 10, secondsPerPatience: 0 }); p.current = n; return p; };
  assert.equal(at(8).band, 'fine');
  assert.equal(at(7).band, 'annoyed');
  assert.equal(at(5).band, 'frustrated');
  assert.equal(at(5).flustered, true);
  assert.equal(at(6).flustered, false);
  assert.equal(at(2).band, 'about to give up');
  assert.equal(at(0).band, 'gave up');
  assert.equal(at(0).exhausted, true);
  assert.equal(at(10).feeling(), 'fine (Patience 10/10)');
  assert.equal(at(4).feeling(), "you're frustrated (Patience 4/10)");
  const p = new Patience({ max: 3, secondsPerPatience: 0 });
  p.damage('input_lost', 'x', 0);
  assert.equal(p.current, 0, 'never below zero');
  assert.deepEqual(flusteredAttention(8, 'thorough'), { fixations: 7, mode: 'normal' });
  assert.deepEqual(flusteredAttention(1, 'normal'), { fixations: 1, mode: 'skim' });
});

it('recovery gives one point back, never above the maximum, and never after quitting', () => {
  const p = new Patience({ max: 10, secondsPerPatience: 0 });
  assert.equal(p.recover('x', 0), 0, 'already full');
  p.damage('error', 'x', 1);
  assert.equal(p.recover('used Save', 2), 1);
  assert.equal(p.current, 9);
  assert.deepEqual(p.log.at(-1), { event: 'recovery', points: -1, detail: 'used Save', at: 2, left: 9 });
  p.damage('input_lost', 'x', 3); p.damage('input_lost', 'x', 3); p.damage('input_lost', 'x', 3);
  assert.equal(p.current, 0);
  assert.equal(p.recover('x', 4), 0, 'a persona who quit stays quit');
});

describe_knownGood();

function describe_knownGood() {
  let server: Served;
  let browser: Browser;
  let fixtures: Fixture[];
  before(async () => { server = await serve(REPO); browser = await chromium.launch(); fixtures = await loadFixtures(); });
  after(async () => { await browser?.close(); await server?.close(); });

  // System response is measured in a run and logged separately, so it is left out here.
  async function pathTime(fixture: Fixture): Promise<{ seconds: number; log: string[] }> {
    const ability = await loadAbility('marguerite');
    const context = await contextFor(browser, ability);
    const clock = new Clock();
    try {
      const page = await context.newPage();
      await page.goto(taskFor(fixture, 'fixed', server.url).startUrl);
      const vp = page.viewportSize()!;
      let pointer = { x: vp.width / 2, y: vp.height / 2 };
      let hand: 'mouse' | 'keyboard' = 'mouse';
      for (const step of fixture.solution) {
        clock.add(KLM.decide, 'decide');
        const selector = 'click' in step ? step.click : 'fill' in step ? step.fill : step.select;
        const box = (await page.locator(selector).boundingBox())!;
        if (hand === 'keyboard') { clock.add(KLM.homing, 'homing: to the mouse'); hand = 'mouse'; }
        clock.add(pointingSec(pointer, box, ability.senses.input), `point: ${selector}`);
        pointer = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        if ('select' in step) {
          clock.add(choiceSec(await page.locator(step.select).locator('option').count()), `choose: ${step.select}`);
          await page.selectOption(step.select, step.value);
        } else if ('fill' in step) {
          clock.add(KLM.homing, 'homing: to the keyboard'); hand = 'keyboard';
          clock.add(typingSec(step.value.length), `type: ${step.value.length} characters`);
          await page.fill(step.fill, step.value);
        } else {
          await page.click(step.click);
          await page.waitForLoadState('load');
        }
      }
      return { seconds: Number(clock.seconds.toFixed(3)), log: clock.log.map((e) => `${e.what} ${e.seconds}`) };
    } finally { await context.close(); }
  }

  it('the known-good path through each fixed twin has a reproducible simulated time', async () => {
    for (const fixture of fixtures) {
      const a = await pathTime(fixture), b = await pathTime(fixture);
      assert.deepEqual(a, b, `${fixture.id}: same path, same time`);
      assert.ok(a.seconds > 1 && a.seconds < 30, `${fixture.id}: ${a.seconds} s`);
    }
    const email = await pathTime(fixtures.find((f) => f.id === 'perception')!);
    assert.ok(email.log.some((l) => l.startsWith('type: 27 characters 7.56')), 'typing the new address: 27 keystrokes');
  });
}

it('in persistence mode Patience is a meter: it goes below zero, the persona never runs out, and feels at worst about to give up', () => {
  const p = new Patience({ max: 4, secondsPerPatience: 0, persist: true });
  for (let i = 0; i < 6; i++) p.damage('dead_click', 'x', i);
  assert.equal(p.current, -2);
  assert.equal(p.exhausted, false);
  assert.equal(p.band, 'about to give up');
  assert.equal(p.feeling(), "you're about to give up (Patience 0/4)");
  assert.equal(p.log.reduce((n, d) => n + d.points, 0), 6, 'every point is logged');
});

it('a profile with its own reading speed reads each mode at the same ratio to it', () => {
  assert.equal(readingSec(80, 'normal', 80), 60);
  assert.equal(readingSec(60, 'thorough', 80), 60);   // 180/240 of normal: 60 wpm
  assert.equal(readingSec(240, 'normal'), 60);
});
