import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, it } from 'node:test';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { drivePersona } from '../src/runners/direct.ts';
import { RunStore } from '../src/runners/runs.ts';
import { loadFixtures } from '@dxts/core/fixtures.ts';
import { REPO } from '@dxts/core/personas.ts';
import { lookClip } from '@dxts/perceive/eyes.ts';
import { turn } from '../../../test/data/agents.ts';

let records: string;
let store: RunStore;
before(async () => { records = await mkdtemp(join(tmpdir(), 'homunculus-pictures-')); store = new RunStore(REPO, records); });
after(async () => { await store?.close(); await rm(records, { recursive: true, force: true }); });

async function lookThenGiveUp(seesPictures: boolean): Promise<{ user: string; images: string[] }[]> {
  const f = (await loadFixtures()).find((x) => x.id === 'perception')!;
  const run = await store.startPersonaRun({ task: { ...f.task, startUrl: '/fixtures/perception/fixed.html', maxActions: 4, ...(seesPictures ? { seesPictures: true as const } : {}) }, ability: 'typical', seed: 's1' });
  const calls: { user: string; images: string[] }[] = [];
  const steps = [{ type: 'look', text: 'middle' }, { type: 'look', text: 'top' }, { type: 'give_up', text: 'No.' }];
  const fake: Complete = (async ({ user, images }) => {
    calls.push({ user, images: images ?? [] });
    return { value: turn(steps[calls.length - 1] as never) as never, model: 'fake' };
  }) as Complete;
  await drivePersona(store, run.id, fake);
  return calls;
}

it('a look shows the model a picture of where it looked, with the next call only', async () => {
  const calls = await lookThenGiveUp(true);
  assert.equal(calls.length, 3);
  assert.equal(calls[0]!.images.length, 0, 'nothing before the first look');
  assert.equal(calls[1]!.images.length, 1, 'the look at the middle');
  assert.match(calls[1]!.user, /comes with this as a picture/);
  const png = Buffer.from(calls[1]!.images[0]!, 'base64');
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  assert.ok(w >= 480 && h >= 320 && w < 1280 * 2, `a crop, not the whole screen: ${w} × ${h}`);
  assert.equal(calls[2]!.images.length, 1, 'the second look has its own');
});

it('without the flag, no call carries a picture', async () => {
  const calls = await lookThenGiveUp(false);
  assert.ok(calls.every((c) => c.images.length === 0));
  assert.doesNotMatch(calls[1]!.user, /as a picture/);
});

it('the crop covers the fixations and stays inside the viewport', () => {
  const v = { x: 0, y: 100, width: 1280, height: 800 };
  const c = lookClip([{ x: 20, y: 120 }], 50, v);
  assert.deepEqual(c, { x: 0, y: 100, width: 480, height: 320 });
  const wide = lookClip([{ x: 100, y: 500 }, { x: 1200, y: 520 }], 50, v);
  assert.ok(wide.x >= 0 && wide.x + wide.width <= 1280 && wide.width >= 1100 + 200 - 1 - 100);
});
