// The iOS simulator through homunculus's XCUITest driver (native/ios/HomuncPilot/Driver).
// One long UI test that takes commands from a folder in its own container. Booting, building and starting the driver
// take a minute or more, so a device is made once and launches the app afresh for each run.
// Needs Xcode (DEVELOPER_DIR, if xcode-select points at the command-line tools) and a booted or bootable iPhone.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { REPO } from '@dxts/core/personas.ts';
import type { Device, NativeNode, NativeRole, NativeSnapshot } from './device.ts';

const run = promisify(execFile);
export const DRIVER_PROJECT = join(REPO, 'native/ios/HomuncPilot/HomuncPilot.xcodeproj');
const RUNNER_BUNDLE = 'dev.homunculus.pilot.driver.xctrunner';

const env = () => ({ ...process.env, DEVELOPER_DIR: process.env.DEVELOPER_DIR ?? (existsSync('/Applications/Xcode.app') ? '/Applications/Xcode.app/Contents/Developer' : undefined) } as NodeJS.ProcessEnv);
const xcrun = async (...args: string[]) => (await run('xcrun', args, { env: env(), maxBuffer: 64 << 20 })).stdout.trim();

// XCUIElement.ElementType's raw values, as the driver sends them.
const TYPES: Record<number, NativeRole> = {
  7: 'alert', 8: 'alert', 9: 'button', 10: 'checkbox', 12: 'checkbox', 14: 'button', 16: 'button', 17: 'button',
  19: 'keyboard', 20: 'key', 21: 'navbar', 22: 'tabbar', 24: 'toolbar', 26: 'list', 27: 'cell', 32: 'list', 33: 'slider',
  40: 'switch', 41: 'switch', 42: 'link', 43: 'image', 44: 'image', 45: 'searchbox', 46: 'scroll', 48: 'text',
  49: 'textbox', 50: 'textbox', 52: 'textbox', 75: 'cell', 80: 'tab',
};

interface RawNode { type: number; frame: number[]; label?: string; id?: string; value?: string; placeholder?: string; focus?: boolean; enabled?: boolean; selected?: boolean; children?: RawNode[] }

export function nodeFromXcui(r: RawNode): NativeNode {
  const [x, y, width, height] = r.frame.map(Number) as [number, number, number, number];
  return {
    role: TYPES[r.type] ?? 'other', label: r.label ?? '', ...(r.id ? { id: r.id } : {}), ...(r.value ? { value: r.value } : {}),
    ...(r.placeholder ? { placeholder: r.placeholder } : {}), frame: { x, y, width, height }, enabled: r.enabled !== false,
    ...(r.selected ? { selected: true } : {}), ...(r.focus ? { focused: true } : {}), children: (r.children ?? []).map(nodeFromXcui),
  };
}

export async function buildDriver(derived = join(REPO, 'runs', 'native-build', 'ios')): Promise<string> {
  const products = join(derived, 'Build', 'Products');
  if (existsSync(products) && readdirSync(products).some((f) => f.endsWith('.xctestrun'))) return products;
  await mkdir(derived, { recursive: true });
  await run('xcodebuild', ['build-for-testing', '-project', DRIVER_PROJECT, '-scheme', 'HomuncPilotDriver', '-destination', 'generic/platform=iOS Simulator',
    '-derivedDataPath', derived, '-quiet'], { env: env(), maxBuffer: 64 << 20 });
  return products;
}

/**
 * An iPhone of the phone profile's class (iPhone 17, 18 Pro), on the newest runtime that has one, booted: its udid.
 * `name`, or HOMUNCULUS_IOS_DEVICE, picks another.
 */
export async function bootPhone(name = (process.env.DXTS_IOS_DEVICE ?? process.env.HOMUNCULUS_IOS_DEVICE)): Promise<string> {
  const devices = JSON.parse(await xcrun('simctl', 'list', 'devices', 'available', '-j')).devices as Record<string, { name: string; udid: string; state: string }[]>;
  const runtimes = Object.keys(devices).filter((k) => /iOS/.test(k) && devices[k]!.length).sort().reverse();
  if (!runtimes.length) throw new Error('no iOS simulator runtime installed (Xcode, Settings, Components)');
  const all = runtimes.flatMap((r) => devices[r]!);
  const phone = (name ? all.find((d) => d.name === name || d.udid === name) : undefined) ?? all.find((d) => /^iPhone \d+( Pro)?$/.test(d.name)) ?? all.find((d) => /iPhone/.test(d.name));
  if (!phone) throw new Error(`no iPhone simulator${name ? ` named ${name}` : ''}`);
  if (phone.state !== 'Booted') await xcrun('simctl', 'boot', phone.udid);
  await xcrun('simctl', 'bootstatus', phone.udid, '-b');
  return phone.udid;
}

export class IosDevice implements Device {
  readonly platform = 'ios' as const;
  private dir = '';
  private n = 0;
  private runner?: ChildProcess;
  private log = '';

  private constructor(readonly app: string, readonly udid: string, private readonly products: string) {}

  static async start(o: { app: string; appPath?: string; device?: string }): Promise<IosDevice> {
    const products = await buildDriver();
    const udid = await bootPhone(o.device);
    const appPath = o.appPath ?? (o.app === 'dev.homunculus.pilot' ? join(products, 'Debug-iphonesimulator', 'HomuncPilot.app') : undefined);
    if (appPath) await xcrun('simctl', 'install', udid, appPath);
    const d = new IosDevice(o.app, udid, products);
    await d.startDriver();
    return d;
  }

  private async startDriver(): Promise<void> {
    const started = Date.now() - 1000;
    const xctestrun = readdirSync(this.products).find((f) => f.endsWith('.xctestrun'))!;
    this.runner = spawn('xcodebuild', ['test-without-building', '-xctestrun', join(this.products, xctestrun), '-destination', `id=${this.udid}`],
      { env: { ...env(), TEST_RUNNER_HOMUNC_APP: this.app }, stdio: ['ignore', 'pipe', 'pipe'] });
    this.runner.stdout!.on('data', (d) => { this.log = (this.log + d).slice(-20_000); });
    this.runner.stderr!.on('data', (d) => { this.log = (this.log + d).slice(-20_000); });
    // The runner's container exists once xcodebuild has installed it (a new one each time); the driver writes `ready`
    // in it. Not xcodebuild's "started" line, which a pipe may hold back.
    await this.until(async () => {
      try { this.dir = join(await xcrun('simctl', 'get_app_container', this.udid, RUNNER_BUNDLE, 'data'), 'tmp', 'homunc-driver'); } catch { return false; }
      // a ready from an earlier start doesn't count: its stale answers would be read as this start's
      const ready = join(this.dir, 'ready');
      return existsSync(ready) && statSync(ready).mtimeMs >= started;
    }, 300_000, 'the driver to be ready');
  }

  private async until(ok: () => boolean | Promise<boolean>, ms: number, what: string): Promise<void> {
    for (const end = Date.now() + ms; Date.now() < end;) {
      if (await ok()) return;
      if (this.runner?.exitCode !== null && this.runner?.exitCode !== undefined) throw new Error(`the iOS driver stopped while waiting for ${what}:\n${this.log.slice(-2000)}`);
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(`timed out waiting for ${what}:\n${this.log.slice(-2000)}`);
  }

  private async send(cmd: Record<string, unknown>, ms = 60_000): Promise<Record<string, unknown>> {
    const i = this.n++;
    const path = join(this.dir, `cmd-${i}.json`);
    await writeFile(`${path}.part`, JSON.stringify(cmd));
    await rename(`${path}.part`, path);
    const out = join(this.dir, `out-${i}.json`);
    await this.until(() => existsSync(out), ms, `the answer to ${cmd.do}`);
    const answer = JSON.parse(await readFile(out, 'utf8')) as Record<string, unknown>;
    if (answer.error) throw new Error(`iOS driver, ${cmd.do}: ${answer.error}`);
    return answer;
  }

  // Dynamic Type by body text: 17 pt by default, 33 at accessibility-large, 53 at the largest
  async textSize(scale: number): Promise<void> {
    const sizes: [number, string][] = [[1, 'large'], [1.18, 'extra-extra-large'], [1.65, 'accessibility-medium'], [1.94, 'accessibility-large'], [2.35, 'accessibility-extra-large'], [3.1, 'accessibility-extra-extra-extra-large']];
    const size = sizes.reduce((best, s) => (Math.abs(s[0] - scale) < Math.abs(best[0] - scale) ? s : best))[1];
    await xcrun('simctl', 'ui', this.udid, 'content_size', size);
  }

  async launch(): Promise<void> { await this.send({ do: 'launch', bundle: this.app }); }

  async snapshot(): Promise<NativeSnapshot> {
    const s = await this.send({ do: 'snapshot' }) as { tree: RawNode; screenshot: string; screen: { width: number; height: number; scale: number } };
    return { root: nodeFromXcui(s.tree), screenshot: s.screenshot, screen: s.screen };
  }

  async tap(x: number, y: number): Promise<void> { await this.send({ do: 'tap', x, y }); }
  async type(text: string): Promise<void> { await this.send({ do: 'type', text }); }
  async swipe(x: number, y: number, dx: number, dy: number): Promise<void> { await this.send({ do: 'swipe', x, y, dx, dy }); }
  async back(): Promise<void> { const s = await this.send({ do: 'screen' }) as { width: number; height: number }; await this.swipe(1, s.height / 2, s.width * 0.7, 0); }

  async close(): Promise<void> {
    if (!this.runner || this.runner.exitCode !== null) return;
    await this.send({ do: 'stop' }, 10_000).catch(() => {});
    await new Promise((r) => { this.runner!.once('close', r); setTimeout(r, 10_000); });
  }
}
