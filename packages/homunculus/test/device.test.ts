import assert from 'node:assert/strict';
import { it } from 'node:test';
import { inputText, nodesFromUiautomator, roleOfClass } from '../src/device/android.ts';
import { nativeTarget } from '../src/device/device.ts';
import { nodeFromXcui } from '../src/device/ios.ts';
import { nativeExtract, sizeFromLine } from '../src/device/native-extract.ts';
import { nativeCheck } from '../src/device/native-run.ts';

// types: 2 application, 21 navigation bar, 48 static text, 49 text field, 9 button, 19 keyboard
const BOOKING = nodeFromXcui({ type: 2, frame: [0, 0, 402, 874], label: 'HomuncPilot', children: [
  { type: 21, frame: [0, 62, 402, 54], id: 'Book', children: [{ type: 9, frame: [8, 66, 90, 44], label: 'This week\'s classes' }, { type: 48, frame: [170, 75, 62, 22], label: 'Book' }] },
  { type: 48, frame: [16, 130, 300, 28], label: 'Morning flow, Tuesday 7:00' },
  { type: 49, frame: [16, 174, 370, 34], id: 'name', placeholder: 'Your name' },
  { type: 49, frame: [16, 224, 370, 34], id: 'mobile', placeholder: 'Mobile, e.g. 07700 900123', value: '07700 900123' },
  { type: 48, frame: [16, 274, 370, 80], label: 'Cancellation policy. You can cancel up to 12 hours before a class.' },
  { type: 9, frame: [16, 370, 42, 13], id: 'reserve', label: 'Reserve' },
  { type: 9, frame: [16, 600, 42, 13], id: 'later', label: 'Under the keys' },
  { type: 1, frame: [0, 520, 402, 354], label: 'inputView', children: [
    { type: 9, frame: [10, 525, 120, 30], label: 'I\'m' },
    { type: 19, frame: [0, 560, 402, 314], children: [{ type: 20, frame: [300, 820, 90, 44], label: 'Done' }] }] },
] });

it('reads the iOS driver\'s tree: roles, frames, identifiers, values', () => {
  assert.equal(BOOKING.children[0]!.role, 'navbar');
  const mobile = BOOKING.children[3]!;
  assert.deepEqual([mobile.role, mobile.id, mobile.value, mobile.frame.width], ['textbox', 'mobile', '07700 900123', 370]);
  assert.equal(BOOKING.children[7]!.children[1]!.children[0]!.role, 'key');
  assert.deepEqual(nativeTarget('ios-app://dev.homunculus.pilot'), { platform: 'ios', app: 'dev.homunculus.pilot' });
  assert.equal(nativeTarget('http://localhost:3000/'), undefined);
});

it('makes a screen the persona\'s elements: the title, controls with their words, nothing under the keyboard', () => {
  const x = nativeExtract({ root: BOOKING, screenshot: '', screen: { width: 402, height: 874, scale: 3 } }, { app: 'dev.homunculus.pilot', platform: 'ios' });
  assert.equal(x.title, 'Book');
  assert.equal(x.url, 'ios-app://dev.homunculus.pilot/Book');
  const by = (sel: string) => x.elements.find((e) => e.selector === sel);
  assert.equal(by('text:Book')?.role, 'heading', 'the navigation bar\'s title');
  assert.deepEqual([by('#reserve')?.kind, by('#reserve')?.text, by('#reserve')?.box.height], ['control', 'Reserve', 13]);
  assert.equal(by('#name')?.text, 'Your name', 'an empty field shows its placeholder');
  assert.equal(by('#mobile')?.text, '07700 900123');
  assert.equal(x.viewport.height, 520, 'the visible area ends at the keyboard');
  assert.ok(by('#later')!.box.y >= x.viewport.height, 'under the keyboard: kept, out of view');
  assert.ok(!x.elements.some((e) => e.text === 'Done' || e.text === 'I\'m'), 'the keys and the suggestion bar are the keyboard\'s, not marks');
  assert.deepEqual(x.keyboard, { x: 0, y: 520, width: 402, height: 354 });
  assert.ok(by('#reserve')!.font.sizePx < 12, 'a 13 pt frame: small text');
});

it('checks success on the tree', () => {
  assert.equal(nativeCheck({ kind: 'screen', id: 'reserve' }, BOOKING, ''), true);
  assert.equal(nativeCheck({ kind: 'screen', id: 'booked' }, BOOKING, ''), false);
  assert.equal(nativeCheck({ kind: 'screen', text: 'cancel up to 12' }, BOOKING, ''), true);
  assert.equal(nativeCheck({ kind: 'all', checks: [{ kind: 'screen', id: 'name' }, { kind: 'url', matches: '/Book$' }] }, BOOKING, 'ios-app://x/Book'), true);
  assert.throws(() => nativeCheck({ kind: 'dom', selector: '#x' }, BOOKING, ''), /screen/);
});

it('reads UIAutomator\'s dump in dp, a clickable row named by its texts', () => {
  const xml = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">
<node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="x" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[0,0][1080,2400]">
<node index="0" text="" resource-id="x:id/row" class="android.view.View" package="x" content-desc="" checkable="false" checked="false" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[0,300][1080,468]">
<node index="0" text="Morning flow" resource-id="" class="android.widget.TextView" package="x" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[42,320][500,380]" />
</node>
<node index="1" text="07700 900123" resource-id="x:id/mobile" class="android.widget.EditText" package="x" content-desc="" hint="Mobile" checkable="false" checked="false" clickable="true" enabled="true" focusable="true" focused="true" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[42,600][1038,726]" />
<node index="2" text="" resource-id="x:id/news" class="android.widget.Switch" package="x" content-desc="Newsletter" checkable="true" checked="true" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[42,800][300,900]" />
</node></hierarchy>`;
  const root = nodesFromUiautomator(xml, 2.625);
  const [row, field, sw] = root.children;
  assert.deepEqual([row!.role, row!.label, row!.id, Math.round(row!.frame.y)], ['button', 'Morning flow', 'row', 114]);
  assert.deepEqual([field!.role, field!.value, field!.placeholder, field!.focused], ['textbox', '07700 900123', 'Mobile', true]);
  assert.deepEqual([sw!.role, sw!.value, sw!.label], ['switch', '1', 'Newsletter']);
  assert.equal(roleOfClass('android.widget.ImageButton', true, false), 'button');
  assert.equal(inputText('Ada Lovelace & co'), 'Ada%sLovelace%s\\&%sco');
});

it('keeps what was never on screen, its colours unmeasured until it shows, then remembered', () => {
  const root = nodeFromXcui({ type: 2, frame: [0, 0, 100, 200], children: [
    { type: 48, frame: [10, 20, 60, 20], label: 'Top' }, { type: 9, frame: [10, 400, 60, 20], id: 'below', label: 'Below' }] });
  const bmp = { width: 100, height: 200, rgb: new Uint8Array(100 * 200 * 3).fill(255) };
  const remember = new Map();
  const shot = (r: typeof root) => nativeExtract({ root: r, screenshot: '', screen: { width: 100, height: 200, scale: 1 } }, { app: 'a', platform: 'ios', bmp, remember });
  const x = shot(root);
  const below = x.elements.find((e) => e.selector === '#below')!;
  assert.deepEqual([below.unmeasured, below.font.sizePx > 0, x.document.height], [true, true, 420]);
  assert.equal(x.elements.find((e) => e.selector === 'text:Top')!.unmeasured, undefined);
  root.children[1]!.frame.y = 100;                     // scrolled into view: measured
  assert.equal(shot(root).elements.find((e) => e.selector === '#below')!.unmeasured, undefined);
  root.children[1]!.frame.y = 400;                     // and away again: remembered
  assert.equal(shot(root).elements.find((e) => e.selector === '#below')!.unmeasured, undefined);
});

it('sizes text from its OCR line by its letters, as measured on the pilots', () => {
  const near = (got: number, want: number) => assert.ok(Math.abs(got - want) / want < 0.1, `${got.toFixed(1)} for ${want}`);
  near(sizeFromLine('Reserve', 10.56), 11);            // iOS, 11 pt: caps only
  near(sizeFromLine('Morning flow', 20), 17);          // iOS headline, 17 pt: a descender
  near(sizeFromLine('Reserve', 9.72), 11);             // Android, 11 sp
  assert.ok(sizeFromLine('one more', 8) > sizeFromLine('One more', 8), 'x-height letters only: a smaller box for the same size');
});
