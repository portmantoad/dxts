// Browser contexts that match an ability profile's senses.
import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page, type Response } from 'playwright';
import type { AbilityProfile } from '@dxts/core/types.ts';
import { PlainError } from '@dxts/core/plain-error.ts';

// 200 % zoom on a 1280 px window is a 640 px CSS viewport at device scale 2.
export function cssViewport(ability: AbilityProfile): { width: number; height: number } {
  const { viewport, zoom } = ability.senses;
  return { width: Math.round(viewport.width / zoom), height: Math.round(viewport.height / zoom) };
}

// HOMUNCULUS_BROWSER_CHANNEL=chrome uses the installed Chrome (a working microphone, the Web Speech API's keys). Every
// launch has a fake microphone and camera.
// Always sandboxed: Playwright launches Chromium with --no-sandbox unless told, and its bundled build lags Chrome's
// security fixes. Pages off this machine open in the installed Chrome, which updates itself.
// Local apps stay on Playwright's Chromium: the fixtures and the attention fit were measured on it, and it takes about
// half the memory.
// `bundled`: calibration commands, pinned to Playwright's Chromium whatever the setting.
export function launchBrowser(o: { url?: string; args?: string[]; bundled?: boolean } = {}): Promise<Browser> {
  const channel = o.bundled ? undefined : browserChannel(o.url);
  return chromium.launch({ ...(channel ? { channel } : {}), chromiumSandbox: true, args: ['--use-fake-device-for-media-stream', ...(o.args ?? [])] })
    .catch((e: Error) => { throw sandboxed(e) ?? notInstalled(e) ?? e; });
}

// Chromium can't start inside a macOS sandbox that denies Mach port registration, as Claude Code's Bash sandbox does.
export function sandboxed(e: Error): Error | undefined {
  if (!/MachPortRendezvous|bootstrap_check_in/.test(e.message)) return undefined;
  return new PlainError('Chromium could not start: this shell is sandboxed (on macOS, Claude Code\'s sandbox blocks it). '
    + 'Use homunc\'s MCP tools, which run outside the sandbox, or add "homunc *" to sandbox.excludedCommands and run homunc as a plain command, without pipes or redirects.');
}

// Each Playwright version needs its own Chromium build, so a fresh install or an upgrade usually needs one download.
export function notInstalled(e: Error): Error | undefined {
  if (!/Executable doesn't exist/.test(e.message)) return undefined;
  const pkg = createRequire(import.meta.url).resolve('playwright/package.json');
  return new PlainError(`Playwright's Chromium isn't installed for the Playwright this tool uses. Install it with:\n\n`
    + `  node "${join(dirname(pkg), 'cli.js')}" install chromium\n\n`
    + '`dxts doctor` checks this and the rest of the setup.');
}

// Waits for the page to settle: a single-page app is otherwise read before it has drawn anything.
export async function openSettled(page: Page, url: string, settleMs = 300): Promise<Response | null> {
  const res = await page.goto(url);
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
  if (settleMs) await page.waitForTimeout(settleMs);
  return res;
}

const CHROME = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/opt/google/chrome/chrome'];
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/;

export function browserChannel(url?: string): string | undefined {
  if ((process.env.DXTS_BROWSER_CHANNEL ?? process.env.HOMUNCULUS_BROWSER_CHANNEL)) return (process.env.DXTS_BROWSER_CHANNEL ?? process.env.HOMUNCULUS_BROWSER_CHANNEL);
  let host: string | undefined;
  try { if (url && /^https?:/.test(url)) host = new URL(url).hostname; } catch {}
  return host && !LOCAL_HOST.test(host) && CHROME.some((p) => existsSync(p)) ? 'chrome' : undefined;
}

// The engine is Chromium, so it reports Chrome on Android; an app that sniffs for iOS sees an Android phone.
export const phoneUserAgent = (version: string) =>
  `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Mobile Safari/537.36`;

// Chromium's grant denies every permission it doesn't name, so granting a microphone alone makes every clipboard copy
// fail (Chrome allows it on a click).
export const MICROPHONE_GRANT = ['microphone', 'clipboard-write'];

// minScale: screenshots for people to read, sharp on a high-density screen whatever the profile's own density
export function contextFor(browser: Browser, ability: AbilityProfile, o: { minScale?: number } = {}): Promise<BrowserContext> {
  const phone = ability.senses.device?.kind === 'phone';
  return browser.newContext({
    viewport: cssViewport(ability),
    // a phone's text size scales its CSS px as zoom does a desktop's, on top of its own density
    deviceScaleFactor: Math.max(o.minScale ?? 0, (ability.senses.device?.scale ?? 1) * ability.senses.zoom),
    hasTouch: ability.senses.viewport.touch,
    ...(phone ? { isMobile: true, userAgent: phoneUserAgent(browser.version()) } : {}),
    reducedMotion: 'reduce',
    // The virtual screen reader is injected as a script; a real one isn't page script, so the page's CSP doesn't bind it.
    ...(ability.senses.vision === 'screenReader' ? { bypassCSP: true } : {}),
  });
}

// Another local port may serve someone's real data: requests and websockets to any other local server (localhost,
// 127.0.0.1, ::1 or *.localhost on another port) are refused. Other origins pass.
// `paths`: no request or websocket message may name an absolute or ~ path outside these folders.
// `block`: app paths with effects outside the browser (a "Show in Finder").
export async function fenceLocal(context: BrowserContext, startUrl: string, paths?: string[], block?: string[]): Promise<void> {
  let start: URL;
  try { start = new URL(startUrl); } catch { return; }
  const local = (h: string) => LOCAL_HOST.test(h);
  const port = (u: URL) => u.port || (/^(https|wss):$/.test(u.protocol) ? '443' : '80');
  const elsewhere = (u: URL) => local(u.hostname) && (port(u) !== port(start) || !local(start.hostname));
  await context.route('**/*', (route) => {
    let u: URL;
    try { u = new URL(route.request().url()); } catch { return route.continue(); }
    if (elsewhere(u)) return route.abort('blockedbyclient');
    // A page from another site is off the test. Fonts, scripts and images from elsewhere still load.
    if (route.request().isNavigationRequest() && /^https?:$/.test(u.protocol) && u.host !== start.host) return route.abort('blockedbyclient');
    if (block && u.host === start.host && block.some((b) => u.pathname.startsWith(b))) {
      return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ detail: 'not available in this test' }) });
    }
    if (paths && u.host === start.host) {
      const body = route.request().postData();
      let json: unknown = null;
      try { json = body ? JSON.parse(body) : null; } catch { /* not JSON */ }
      const outside = outsidePaths([...u.searchParams.values(), json], paths);
      if (outside.length) return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ detail: `outside the test folders: ${outside[0]}` }) });
    }
    return route.continue();
  });
  await context.routeWebSocket(() => true, (ws) => {
    const u = new URL(ws.url());
    if (elsewhere(u)) { void ws.close({ code: 1008, reason: 'blocked' }); return; }
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      if (paths && typeof m === 'string') {
        let json: unknown = null;
        try { json = JSON.parse(m); } catch { /* not JSON */ }
        if (outsidePaths([json], paths).length) return;
      }
      server.send(m);
    });
  });
}

// An absolute path names a file only if its first folder is on the disk, so an app route such as /api/blob/… passes.
let diskTop: Set<string> | undefined;
export function outsidePaths(value: unknown, allowed: string[]): string[] {
  diskTop ??= new Set(readdirSync('/'));
  const home = homedir();
  const full = (p: string) => resolve(p.replace(/^~(?=\/|$)/, home));
  const roots = allowed.map(full);
  const out: string[] = [];
  const visit = (v: unknown): void => {
    if (typeof v === 'string') {
      if (!/^(\/|~(\/|$))/.test(v)) return;
      const p = full(v);
      const first = p.split(sep)[1];
      if (v.startsWith('/') && first && !diskTop!.has(first)) return;
      if (!roots.some((r) => p === r || p.startsWith(r + sep))) out.push(v);
    } else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') Object.values(v).forEach(visit);
  };
  visit(value);
  return out;
}

// Set before the page's scripts run on the first load; later loads keep what the page changed.
export async function seedStorage(context: BrowserContext, items: Record<string, string>, kind: 'local' | 'session' = 'local'): Promise<void> {
  await context.addInitScript(([it, k]: [Record<string, string>, string]) => {
    try {
      const store = k === 'session' ? sessionStorage : localStorage;
      if (store.getItem('homunculus.seeded')) return;
      for (const [key, v] of Object.entries(it)) store.setItem(key, v);
      store.setItem('homunculus.seeded', '1');
    } catch { /* storage blocked */ }
  }, [items, kind] as [Record<string, string>, string]);
}

// A goal's window (a side panel, say) over the profile's, at the profile's zoom.
export function withWindow(ability: AbilityProfile, win?: { width: number; height: number }): AbilityProfile {
  return win ? { ...ability, senses: { ...ability.senses, viewport: { ...ability.senses.viewport, width: win.width, height: win.height } } } : ability;
}
