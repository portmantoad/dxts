import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import { launchBrowser, openSettled } from '@dxts/perceive/browser/session.ts';

it('openSettled waits for a page that draws after a fetch', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/items.json') { setTimeout(() => { res.setHeader('content-type', 'application/json'); res.end('["Keep","Drop"]'); }, 400); return; }
    res.setHeader('content-type', 'text/html');
    res.end('<!doctype html><main id="m"></main><script>fetch("/items.json").then((r) => r.json()).then((xs) => { m.innerHTML = xs.map((x) => `<button>${x}</button>`).join(""); });</script>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const browser = await launchBrowser({ bundled: true });
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const early = await browser.newPage();
    await early.goto(url);
    assert.equal(await early.locator('button').count(), 0, 'read at load, the page has drawn nothing yet');
    const page = await browser.newPage();
    await openSettled(page, url);
    assert.deepEqual(await page.locator('button').allInnerTexts(), ['Keep', 'Drop']);
  } finally { await browser.close(); server.close(); }
});
