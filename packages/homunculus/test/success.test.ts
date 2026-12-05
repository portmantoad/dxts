import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { checkSuccess } from '../src/director/success.ts';

let browser: Browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

describe('state success checks', () => {
  it('reads the app\'s stored state; a throw or a falsy value is not success', async () => {
    const page = await browser.newPage();
    await page.setContent('<p>an app</p>');
    await page.evaluate(() => { (window as unknown as { store: unknown }).store = { stages: [{ stage: 'xerox', generations: 3 }] }; });
    const three = { kind: 'state' as const, expression: 'window.store.stages.some((s) => s.stage === "xerox" && s.generations >= 3)' };
    assert.equal(await checkSuccess(page, three), true);
    assert.equal(await checkSuccess(page, { kind: 'state', expression: 'window.store.stages.length > 1' }), false);
    assert.equal(await checkSuccess(page, { kind: 'state', expression: 'window.nothing.here' }), false, 'a throw is a fail');
    await page.close();
  });
});

// What the page sent is the outcome, whichever control was used.
describe('api success checks', () => {
  it('pass on a request the page sent, by URL, method, every body pattern and an answer below 400', async () => {
    const { createServer } = await import('node:http');
    const { logRequests } = await import('../src/director/requests.ts');
    const server = createServer((req, res) => {
      if (req.url === '/') { res.setHeader('content-type', 'text/html'); res.end('<p>an app</p>'); return; }
      req.resume(); req.on('end', () => { res.statusCode = req.url === '/broken' ? 500 : 200; res.end('{}'); });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const context = await browser.newContext();
    try {
      logRequests(context);
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${(server.address() as { port: number }).port}/`);
      const chat = { kind: 'api' as const, request: '/api/chat$', method: 'POST', body: ['Body ?& ?sensations|stay with the body', 'quiet'] };
      assert.equal(await checkSuccess(page, chat), false, 'nothing sent yet');
      const send = (path: string, body: object) => page.evaluate(([p, b]) => fetch(p!, { method: 'POST', body: b }).then((r) => r.status), [path, JSON.stringify(body)]);
      await send('/api/chat', { system: 'Focus: Emotions & feeling tone.', intention: 'mostly stay quiet' });
      assert.equal(await checkSuccess(page, chat), false, 'one pattern missing');
      await send('/broken', { system: 'Focus: Body & sensations. Keep quiet.' });
      assert.equal(await checkSuccess(page, { ...chat, request: '/broken$' }), false, 'a 500 is not success');
      assert.equal(await checkSuccess(page, { ...chat, request: '/broken$', status: 500 }), true, 'unless that status is asked for');
      await send('/api/chat', { system: 'Focus: Emotions.', intention: 'Stay with the body, and stay QUIET' });
      assert.equal(await checkSuccess(page, chat), true, 'by the intention route');
      assert.equal(await checkSuccess(page, { ...chat, method: 'GET' }), false);
      const { requestsOf, whyNot } = await import('../src/director/requests.ts');
      const log = requestsOf(page)!;
      assert.match(whyNot(log, { ...chat, body: ['Body', 'Spacious'] }), /closest of 2 sent to \/api\/chat\$ lacked "Spacious"/);
      assert.match(whyNot(log, { ...chat, request: '/broken$' }), /answered 500/);
      assert.equal(whyNot(log, { ...chat, request: '/nowhere$' }), 'nothing was sent to /nowhere$');
      const nolog = await browser.newPage();
      await assert.rejects(checkSuccess(nolog, chat), /request log/);
      await nolog.close();
    } finally {
      await context.close();
      server.close();
    }
  });
});
