import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { homedir } from 'node:os';
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, it } from 'node:test';
import { chromium, type Browser } from 'playwright';
import { browserChannel, fenceLocal, launchBrowser, outsidePaths, seedStorage } from '@dxts/perceive/browser/session.ts';

const ALLOWED = '/tmp/homunculus-fence/samples';

const PAGE = `<!doctype html><title>files</title><script>
window.results = (async () => {
  const get = (q) => fetch('/api/ls?dir=' + encodeURIComponent(q)).then((r) => r.status);
  const post = (p) => fetch('/api/save', { method: 'POST', body: JSON.stringify({ path: p, project: { stack: [] } }) }).then((r) => r.status);
  const ws = new WebSocket('ws://' + location.host + '/ws');
  await new Promise((ok) => ws.onopen = ok);
  ws.send(JSON.stringify({ type: 'export', project: { source: { path: '~/Pictures/me.jpg' } }, path: '${ALLOWED}/out.png' }));
  ws.send(JSON.stringify({ type: 'export', project: { source: { path: '${ALLOWED}/kodim23.png' } }, path: '${ALLOWED}/out.png' }));
  await new Promise((ok) => setTimeout(ok, 300));
  return { home: await get('~'), root: await get('/'), up: await get('${ALLOWED}/../..'), inside: await get('${ALLOWED}/kodak'),
    saveOut: await post('~/Documents/x.project'), saveIn: await post('${ALLOWED}/x.project'), folder: localStorage.getItem('app.folder.export'),
    reveal: await fetch('/api/reveal', { method: 'POST', body: JSON.stringify({ path: '${ALLOWED}/x.png' }) }).then((r) => r.status) };
})();
</script>`;

let server: Server, browser: Browser;
const seen: string[] = [];
let url = '';

// The page sends one unmasked text frame at a time: enough framing to read it.
function frames(buf: Buffer): string[] {
  const out: string[] = [];
  let i = 0;
  while (i + 2 <= buf.length) {
    let len = buf[i + 1]! & 0x7f, at = i + 2;
    if (len === 126) { len = buf.readUInt16BE(at); at += 2; }
    const mask = buf.subarray(at, at + 4); at += 4;
    out.push(Buffer.from(buf.subarray(at, at + len).map((b, j) => b ^ mask[j % 4]!)).toString());
    i = at + len;
  }
  return out;
}

before(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE); return; }
      seen.push(`${req.method} ${decodeURIComponent(req.url ?? '')} ${body}`);
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
  });
  server.on('upgrade', (req, socket) => {
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.on('data', (d: Buffer) => { for (const f of frames(d)) seen.push(`WS ${f}`); });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  browser = await chromium.launch();
});

after(async () => { await browser?.close(); server?.close(); });

it('outsidePaths: absolute and ~ paths outside the folders, after resolving ..', () => {
  assert.deepEqual(outsidePaths({ a: ['~', '/', `${ALLOWED}/x`, `${ALLOWED}/../y`, 'plain', 'µm/px'], b: { c: `${homedir()}/Pictures` } }, [ALLOWED]),
    ['~', '/', `${ALLOWED}/../y`, `${homedir()}/Pictures`]);
  assert.deepEqual(outsidePaths(['/api/blob/267c9057', '/thumbs/a.png', '/tmp/x', '/Users', '/../Users/x', '//etc/hosts'], [ALLOWED]),
    ['/tmp/x', '/Users', '/../Users/x', '//etc/hosts']);
});

it('the path fence refuses requests and drops websocket messages that name other folders; the rest pass', async () => {
  const context = await browser.newContext();
  try {
    await fenceLocal(context, url, [ALLOWED], ['/api/reveal']);
    await seedStorage(context, { 'app.folder.export': ALLOWED });
    const page = await context.newPage();
    await page.goto(url);
    const r = await page.evaluate(() => (window as unknown as { results: Promise<Record<string, unknown>> }).results);
    assert.deepEqual(r, { home: 403, root: 403, up: 403, inside: 200, saveOut: 403, saveIn: 200, folder: ALLOWED, reveal: 403 });
    assert.equal(seen.filter((s) => s.startsWith('GET /api/ls')).length, 1, seen.join('\n'));
    assert.equal(seen.filter((s) => s.startsWith('POST /api/save')).length, 1);
    const ws = seen.filter((s) => s.startsWith('WS '));
    assert.equal(ws.length, 1, ws.join('\n'));
    assert.match(ws[0]!, /kodim23/);
  } finally { await context.close(); }
});

it('a page from another site is blocked, so a persona cannot leave the app for the real web; the app loads', async () => {
  const site = createServer((_, res) => { res.setHeader('content-type', 'text/html'); res.end('<a href="https://www.gov.uk/">GOV.UK</a>'); });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
  const context = await browser.newContext();
  try {
    await fenceLocal(context, `${base}/`);
    const page = await context.newPage();
    assert.equal((await page.goto(`${base}/`))?.status(), 200);
    await assert.rejects(page.goto('https://www.gov.uk/'), /ERR_BLOCKED_BY_CLIENT/);
  } finally { await context.close(); site.close(); }
});

it('every launch is sandboxed; a page off this machine opens in the installed Chrome, a local one in Playwright\'s', async () => {
  const set = process.env.HOMUNCULUS_BROWSER_CHANNEL;
  delete process.env.HOMUNCULUS_BROWSER_CHANNEL;
  try {
    const chrome = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/opt/google/chrome/chrome'].some((p) => existsSync(p));
    assert.equal(browserChannel('http://localhost:8772/'), undefined);
    assert.equal(browserChannel('http://app.localhost/'), undefined);
    assert.equal(browserChannel('fixtures'), undefined);
    assert.equal(browserChannel('https://example.com/'), chrome ? 'chrome' : undefined);
    process.env.HOMUNCULUS_BROWSER_CHANNEL = 'chromium';
    assert.equal(browserChannel('https://example.com/'), 'chromium', 'the setting wins');
  } finally { if (set) process.env.HOMUNCULUS_BROWSER_CHANNEL = set; else delete process.env.HOMUNCULUS_BROWSER_CHANNEL; }
  const b = await launchBrowser({ bundled: true, args: ['--homunculus-sandbox-check'] });
  try {
    const pid = execSync('ps -Ao pid,command', { encoding: 'utf8' });
    const ours = pid.split('\n').filter((l) => l.includes('--homunculus-sandbox-check'));
    assert.ok(ours.length, 'the browser process is running');
    assert.ok(ours.every((l) => !l.includes('--no-sandbox')), 'no launch asks for --no-sandbox');
  } finally { await b.close(); }
});

it('says what to do when a sandbox stops Chromium starting', async () => {
  const { sandboxed } = await import('@dxts/perceive/browser/session.ts');
  const e = sandboxed(new Error('browserType.launch: … FATAL:base/apple/mach_port_rendezvous_mac.cc:159] Check failed: kr == KERN_SUCCESS. bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer.1: Permission denied (1100)'));
  assert.match(e!.message, /sandboxed.*MCP tools.*excludedCommands/);
  assert.equal(sandboxed(new Error('net::ERR_CONNECTION_REFUSED')), undefined);
});

it('says how to install Chromium when Playwright has no build for its version, as a plain error', async () => {
  const { notInstalled } = await import('@dxts/perceive/browser/session.ts');
  const { PlainError } = await import('@dxts/core/plain-error.ts');
  const e = notInstalled(new Error("browserType.launch: Executable doesn't exist at /Users/x/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell"));
  assert.ok(e instanceof PlainError);
  assert.match(e.message, /node ".*playwright[/\\]cli\.js" install chromium/);
  assert.match(e.message, /dxts doctor/);
  assert.equal(notInstalled(new Error('net::ERR_CONNECTION_REFUSED')), undefined);
});
