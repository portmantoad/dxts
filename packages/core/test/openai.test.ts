import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { after, before, it } from 'node:test';
import { z } from 'zod';
import { ModelError, openaiCompatibleComplete } from '@dxts/core/runners/openai.ts';

let server: Server;
let base: string;
let last: { url?: string; headers?: Record<string, unknown>; body?: { model: string; messages: { role: string; content: unknown }[]; response_format: { json_schema: { schema: { properties: object } } } } };
let reply: { status: number; body: unknown } = { status: 200, body: {} };

before(async () => {
  server = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      last = { url: req.url!, headers: req.headers, body: JSON.parse(data) };
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((ok) => server.listen(0, ok));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
});
after(() => server?.close());

const Answer = z.object({ choice: z.string(), confidence: z.number() });
const complete = () => openaiCompatibleComplete({ baseUrl: base, model: 'local-model', apiKey: 'test-key' });

it('sends the system prompt, images then text, and the schema; returns the parsed answer and the model that answered', async () => {
  reply = { status: 200, body: { model: 'local-model-2026', choices: [{ message: { content: '```json\n{"choice":"[3]","confidence":0.7}\n```' }, finish_reason: 'stop' }] } };
  const r = await complete()({ system: 'Be a persona.', user: 'What do you click?', images: ['AAAA'], schema: Answer });
  assert.deepEqual(r, { value: { choice: '[3]', confidence: 0.7 }, model: 'local-model-2026' });
  assert.equal(last.url, '/v1/chat/completions');
  assert.equal(last.headers!.authorization, 'Bearer test-key');
  assert.equal(last.body!.model, 'local-model');
  assert.deepEqual(last.body!.messages[0], { role: 'system', content: 'Be a persona.' });
  assert.deepEqual((last.body!.messages[1]!.content as { type: string }[]).map((c) => c.type), ['image_url', 'text']);
  assert.deepEqual(Object.keys(last.body!.response_format.json_schema.schema.properties).sort(), ['choice', 'confidence']);
});

it('a refusal, a schema mismatch, a rate limit and a bad key each end the call with a clear error', async () => {
  reply = { status: 200, body: { choices: [{ message: { content: null, refusal: 'I cannot help with that.' } }] } };
  await assert.rejects(complete()({ system: '', user: '', schema: Answer }), /declined: I cannot help/);
  reply = { status: 200, body: { choices: [{ message: { content: '{"choice": 3}' } }] } };
  await assert.rejects(complete()({ system: '', user: '', schema: Answer }), /didn't match the schema/);
  reply = { status: 429, body: { error: 'slow down' } };
  await assert.rejects(complete()({ system: '', user: '', schema: Answer }), (e: ModelError) => e.status === 429 && /rate limited/.test(e.message));
  reply = { status: 401, body: {} };
  await assert.rejects(complete()({ system: '', user: '', schema: Answer }), /not signed in/);
});

it('HOMUNCULUS_OPENAI_BASE_URL picks the adapter, and it needs an exact model id', async () => {
  const { defaultComplete } = await import('@dxts/core/runners/choose.ts');
  assert.throws(() => defaultComplete({ HOMUNCULUS_OPENAI_BASE_URL: base }), /needs HOMUNCULUS_MODEL/);
  reply = { status: 200, body: { model: 'm-1', choices: [{ message: { content: '{"choice":"a","confidence":1}' } }] } };
  const r = await defaultComplete({ HOMUNCULUS_OPENAI_BASE_URL: base, HOMUNCULUS_MODEL: 'm-1' })({ system: '', user: '', schema: Answer });
  assert.equal(r.model, 'm-1');
});

it('on OpenRouter the adapter takes the OpenRouter key when it has none of its own', async () => {
  const { openaiKey } = await import('@dxts/core/runners/choose.ts');
  const or = 'https://openrouter.ai/api/v1';
  assert.equal(openaiKey({ HOMUNCULUS_OPENAI_BASE_URL: or, HOMUNCULUS_OPENROUTER_API_KEY: 'or-key' }), 'or-key');
  assert.equal(openaiKey({ HOMUNCULUS_OPENAI_BASE_URL: or, HOMUNCULUS_OPENAI_API_KEY: 'own', HOMUNCULUS_OPENROUTER_API_KEY: 'or-key' }), 'own');
  assert.equal(openaiKey({ HOMUNCULUS_OPENAI_BASE_URL: 'https://api.openai.com/v1', HOMUNCULUS_OPENROUTER_API_KEY: 'or-key' }), undefined, 'never sent to another host');
});
