import assert from 'node:assert/strict';
import { it } from 'node:test';
import { FAKE_REPLIES, fakeOllama } from '../src/fake-ollama.ts';

it('lists its model, answers a chat in a stream and whole, and a warm-up ping spends no reply', async () => {
  const f = await fakeOllama({ port: 0, chunkDelayMs: 0 });
  try {
    assert.deepEqual(((await (await fetch(`${f.url}/api/tags`)).json()) as { models: { name: string }[] }).models.map((m) => m.name), ['qwen3.5:4b']);
    assert.match(((await (await fetch(`${f.url}/api/version`)).json()) as { version: string }).version, /fake/);
    const ping = await (await fetch(`${f.url}/api/chat`, { method: 'POST', body: JSON.stringify({ model: 'qwen3.5:4b', messages: [], stream: false }) })).json() as { message: { content: string } };
    assert.equal(ping.message.content, '');
    const lines = (await (await fetch(`${f.url}/api/chat`, { method: 'POST', body: JSON.stringify({ model: 'qwen3.5:4b', messages: [{ role: 'user', content: 'hi' }], stream: true }) })).text()).trim().split('\n').map((l) => JSON.parse(l) as { message: { content: string }; done: boolean });
    assert.equal(lines.map((l) => l.message.content).join(''), FAKE_REPLIES[0]);
    assert.ok(lines.at(-1)!.done && lines.slice(0, -1).every((l) => !l.done));
    const whole = await (await fetch(`${f.url}/api/chat`, { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'and?' }], stream: false }) })).json() as { message: { content: string } };
    assert.equal(whole.message.content, FAKE_REPLIES[1]);
    assert.equal((await fetch(`${f.url}/api/pull`, { method: 'POST' })).status, 404);
  } finally { await f.close(); }
});
