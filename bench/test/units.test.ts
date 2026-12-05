import assert from 'node:assert/strict';
import { it } from 'node:test';
import { contrastRatio, parseColor } from '@dxts/core/contrast.ts';
import { VIEWING, viewingFor } from '../src/calibrate/ueyes.ts';
import { sharedContentWords } from '@dxts/core/text-lint.ts';
import { regionsFrom, regionsPhrase } from '@dxts/perceive/view.ts';

it('contrast: black on white is 21:1, white on white 1:1', () => {
  assert.equal(contrastRatio([0, 0, 0], [255, 255, 255]), 21);
  assert.equal(contrastRatio([255, 255, 255], [255, 255, 255]), 1);
});

it('contrast: the fixture greys and blue land where the comments say', () => {
  assert.ok(Math.abs(contrastRatio([0xa4, 0xa4, 0xa4], [255, 255, 255]) - 2.5) < 0.05);
  assert.ok(Math.abs(contrastRatio([0x1a, 0x5f, 0xb4], [255, 255, 255]) - 6.3) < 0.1);
});

it('parseColor reads rgb, rgba and the space-separated form', () => {
  assert.deepEqual(parseColor('rgb(1, 2, 3)'), { rgb: [1, 2, 3], alpha: 1 });
  assert.deepEqual(parseColor('rgba(1, 2, 3, 0.5)'), { rgb: [1, 2, 3], alpha: 0.5 });
  assert.deepEqual(parseColor('rgb(1 2 3 / 50%)'), { rgb: [1, 2, 3], alpha: 0.5 });
});

it("parseColor reads the forms Chrome computes besides rgb, as Chrome draws them", () => {
  // the expected values are Chrome's own pixels for each colour
  assert.deepEqual(parseColor('color(srgb 0.558824 0.219608 0.329412)'), { rgb: [143, 56, 84], alpha: 1 });
  assert.deepEqual(parseColor('oklch(0.6 0.15 30)'), { rgb: [202, 87, 71], alpha: 1 });
  assert.deepEqual(parseColor('color(display-p3 1 0 0)'), { rgb: [255, 0, 0], alpha: 1 });
  assert.equal(parseColor('color(srgb 0.497843 0.278627 0.35 / 0.5)').alpha, 0.5);
  assert.throws(() => parseColor('lab(50 20 30)'), /unparsed colour/);
});

it('UEyes screenshots: a phone screen fits the monitor height at either size; a web page is one pixel a CSS px', () => {
  assert.equal(viewingFor(1280, 800), VIEWING);
  assert.ok(Math.abs(viewingFor(1080, 1920).pxMm! - 0.1654) < 0.001);
  assert.ok(Math.abs(viewingFor(540, 960).pxMm! * 540 - viewingFor(1080, 1920).pxMm! * 1080) < 0.01, 'both phone sizes show alike');
});

it('prompt lint catches a shared content word across inflections', () => {
  assert.deepEqual(sharedContentWords('Go to settings, then change your email', 'Change email'), ['chang', 'email']);
  assert.deepEqual(sharedContentWords('You want receipts sent to your new address', 'Change email'), []);
  assert.deepEqual(sharedContentWords('I keep getting charged', 'Charges'), ['charg']);
});

it('a look names one or more parts of the page, in order', () => {
  assert.deepEqual(regionsFrom('the navigation links on the left and top'), ['left', 'top']);
  assert.deepEqual(regionsFrom('the top left corner'), ['top-left']);
  assert.deepEqual(regionsFrom('Upper right, then the footer'), ['top-right', 'bottom']);
  assert.deepEqual(regionsFrom('the middle of the page'), ['center']);
  assert.deepEqual(regionsFrom('my albums'), []);
  assert.equal(regionsPhrase(['left', 'top-right']), 'the left and the top right');
});

it('a failed icon is described by the text beside it, not by its selector', async () => {
  const { PageView } = await import('@dxts/perceive/view.ts');
  const word = (text: string, x: number, y: number) => ({ text, box: { x, y, width: 40, height: 16 } });
  const el = (selector: string, x: number, y: number, words: ReturnType<typeof word>[]) => ({ selector, box: { x, y, width: words.length ? 40 : 16, height: 16 }, words });
  const extract = { url: 'x', title: 't', viewport: { width: 800, height: 600 }, scroll: { x: 0, y: 0 }, document: { width: 800, height: 600 },
    elements: [el('#label', 100, 100, [word('Email', 100, 100)]), el('#far', 600, 100, [word('Help', 600, 100)]), el('#icon', 150, 100, []), el('#lone', 400, 500, [])] };
  const view = Object.assign(Object.create(PageView.prototype), { extract, viewport: { x: 0, y: 0, width: 800, height: 600 } });
  assert.equal(view.describeTerm('#icon', 'icon:#icon'), 'an icon next to "Email"');
  assert.equal(view.describeTerm('#lone', 'icon:#lone'), 'an icon, bottom');
  assert.equal(view.describeTerm('#label', 'Orbit'), '"Orbit"');
});

it('a URL the persona read and then quotes at the end of a sentence is not a leak', async () => {
  const { LeakCheck } = await import('@dxts/core/leak.ts');
  const leak = new LeakCheck({ jargon: [], told: '' });
  leak.perceive('Send this link: https://larkspur.example.test/i/7Q2M-KX4D');
  const turn = (remark: string) => ({ reaction: '', expectationMet: 'n/a' as const, remark, action: { type: 'done' as const }, expectation: '', expectSee: [], confidence: 1 });
  assert.deepEqual(leak.check(turn('I can read it: https://larkspur.example.test/i/7Q2M-KX4D.')), []);
  assert.equal(leak.check(turn('Or try https://larkspur.example.test/admin.')).length, 1, 'one never seen still is');
});

it('a key label of several words leaks only as the phrase; one of one word, by that word', async () => {
  const { LeakCheck } = await import('@dxts/core/leak.ts');
  const turn = (remark: string) => ({ reaction: '', expectationMet: 'n/a' as const, remark, action: { type: 'look' as const }, expectation: '', expectSee: [], confidence: 1 });
  const leak = new LeakCheck({ jargon: [], told: 'Parcels should come to the new place.' });
  leak.keyLabel('Delivery addresses');
  leak.keyLabel('Orbit');
  assert.deepEqual(leak.check(turn('I hope for something about addresses or delivery.')), [], 'how a person describes the goal');
  assert.deepEqual(leak.check(turn('There should be a Delivery addresses link.')).map((l) => l.term), ['Delivery addresses']);
  assert.deepEqual(leak.check(turn('Maybe Orbit is it.')).map((l) => l.term), ['Orbit']);
  leak.perceive('Delivery addresses');
  assert.deepEqual(leak.check(turn('I read Delivery addresses.')), [], 'once read, it may be named');
});

it('an everyday word about pictures is no leak, even as a whole key label; a distinctive one still is', async () => {
  const { LeakCheck } = await import('@dxts/core/leak.ts');
  const turn = (remark: string) => ({ reaction: '', expectationMet: 'n/a' as const, remark, action: { type: 'look' as const }, expectation: '', expectSee: [], confidence: 1 });
  const leak = new LeakCheck({ jargon: [], told: 'I want to see the whole thing exactly as it will come out.' });
  leak.keyLabel('Full');
  leak.keyLabel('Bypass this step');
  assert.deepEqual(leak.check(turn('I want the full size, not the quick preview.')), []);
  assert.deepEqual(leak.check(turn('Maybe a Bypass this step switch.')).map((l) => l.term), ['Bypass this step']);
});
