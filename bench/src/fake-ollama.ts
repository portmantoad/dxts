// A stand-in Ollama with canned replies, so an app built on a local model runs a whole playtest with no model and next
// to no memory.
import { createServer, type Server } from 'node:http';

export interface FakeOllama { url: string; close(): Promise<void>; requests: { path: string; body?: unknown }[] }

export const FAKE_REPLIES = [
  'What are you noticing right now?',
  'Stay with that for a moment. What is it like?',
  'Where do you feel it most?',
  'Let that be there. What happens next?',
];

export function fakeOllama(o: { port?: number; models?: string[]; replies?: string[]; chunkDelayMs?: number } = {}): Promise<FakeOllama> {
  const models = o.models ?? ['qwen3.5:4b'], replies = o.replies ?? FAKE_REPLIES, delay = o.chunkDelayMs ?? 40;
  const requests: FakeOllama['requests'] = [];
  let turn = 0;
  const server: Server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', async () => {
      const path = (req.url ?? '').split('?')[0]!;
      let body: Record<string, unknown> | undefined;
      try { body = raw ? JSON.parse(raw) : undefined; } catch { body = undefined; }
      requests.push({ path, ...(body ? { body } : {}) });
      const json = (x: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(x)); };
      const model = (body?.model as string | undefined) ?? models[0]!;
      if (path === '/api/version') return json({ version: '0.12.0-fake' });
      if (path === '/api/tags' || path === '/api/ps') return json({ models: models.map((name) => ({ name, model: name, size: 1, digest: 'fake', details: { family: 'fake' } })) });
      if (path === '/api/show') return json({ modelfile: '', parameters: '', template: '', details: { family: 'fake' } });
      if (path !== '/api/chat' && path !== '/api/generate') return json({ error: `fake ollama: no ${path}` }, 404);
      // an empty message list is a warm-up ping: answer without spending a reply
      const messages = (body?.messages as unknown[] | undefined) ?? [];
      const text = messages.length ? replies[turn++ % replies.length]! : '';
      const done = { model, created_at: new Date().toISOString(), done: true, done_reason: 'stop', prompt_eval_count: 10, eval_count: text.split(' ').length };
      if (body?.stream === false) return json({ ...done, message: { role: 'assistant', content: text }, response: text });
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      for (const w of text.split(/(?<= )/)) {
        res.write(`${JSON.stringify({ model, created_at: new Date().toISOString(), message: { role: 'assistant', content: w }, response: w, done: false })}\n`);
        await new Promise((r) => setTimeout(r, delay));
      }
      res.end(`${JSON.stringify({ ...done, message: { role: 'assistant', content: '' }, response: '' })}\n`);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port ?? 11434, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ url: `http://127.0.0.1:${addr.port}`, requests, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}
