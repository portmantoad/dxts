// The Android emulator through adb: the tree from UIAutomator's dump, the screen from screencap, touch and keys from
// `input`.
// Nothing is installed on the device but the app.
// Needs the Android SDK's platform-tools and emulator (ANDROID_HOME, else Homebrew's android-commandlinetools).
import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { REPO } from '@dxts/core/personas.ts';
import type { Device, NativeNode, NativeRole, NativeSnapshot } from './device.ts';

const run = promisify(execFile);
export const SDK = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? '/opt/homebrew/share/android-commandlinetools';
const AVD = 'homunc-phone';
const env = () => ({ ...process.env, ANDROID_HOME: SDK, ANDROID_SDK_ROOT: SDK,
  JAVA_HOME: process.env.JAVA_HOME ?? '/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home' } as NodeJS.ProcessEnv);
const adbPath = () => join(SDK, 'platform-tools', 'adb');

export function roleOfClass(cls: string, clickable: boolean, checkable: boolean): NativeRole {
  const c = cls.split('.').at(-1) ?? cls;
  if (/EditText|AutoCompleteTextView/.test(c)) return 'textbox';
  if (/Switch|ToggleButton/.test(c)) return 'switch';
  if (/CheckBox|RadioButton|CheckedTextView/.test(c) || (checkable && !/Button/.test(c))) return 'checkbox';
  if (/SeekBar|Slider/.test(c)) return 'slider';
  if (/Button/.test(c)) return 'button';
  if (/Toolbar|ActionBar/.test(c)) return 'navbar';
  if (/RecyclerView|ListView|GridView/.test(c)) return 'list';
  if (/ScrollView/.test(c)) return 'scroll';
  if (/TabLayout|NavigationBarView|BottomNavigationView/.test(c)) return 'tabbar';
  if (clickable) return 'button';
  if (/TextView/.test(c)) return 'text';
  if (/ImageView/.test(c)) return 'image';
  return 'other';
}

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]?.replace(/&quot;/g, '"').replace(/&apos;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') ?? '';

/** In dp (pixels ÷ `scale`). Compose's text in a clickable view is the view's label. */
export function nodesFromUiautomator(xml: string, scale: number): NativeNode {
  const root: NativeNode = { role: 'other', label: '', frame: { x: 0, y: 0, width: 0, height: 0 }, enabled: true, children: [] };
  const stack: NativeNode[] = [root];
  for (const m of xml.matchAll(/<node\b([^>]*?)(\/?)>|<\/node>/g)) {
    if (m[0] === '</node>') { stack.pop(); continue; }
    const tag = ` ${m[1]}`;
    const b = attr(tag, 'bounds').match(/\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/)?.slice(1).map(Number) ?? [0, 0, 0, 0];
    const clickable = attr(tag, 'clickable') === 'true', checkable = attr(tag, 'checkable') === 'true';
    const rid = attr(tag, 'resource-id');
    // the platform's action bar is a plain view group, known by its id
    const role = /:id\/(action_bar|toolbar)$/.test(rid) ? 'navbar' : roleOfClass(attr(tag, 'class'), clickable, checkable);
    const text = attr(tag, 'text'), desc = attr(tag, 'content-desc'), hint = attr(tag, 'hint');
    const id = rid.startsWith('android:') ? undefined : rid.split('/').at(-1);
    const field = role === 'textbox';
    const node: NativeNode = {
      role, label: field ? (desc || hint) : text || desc, ...(id ? { id } : {}),
      ...(field && text && text !== hint ? { value: text } : {}), ...(hint ? { placeholder: hint } : {}),
      ...(role === 'switch' || role === 'checkbox' ? { value: attr(tag, 'checked') === 'true' ? '1' : '0' } : {}),
      frame: { x: b[0]! / scale, y: b[1]! / scale, width: (b[2]! - b[0]!) / scale, height: (b[3]! - b[1]!) / scale },
      enabled: attr(tag, 'enabled') !== 'false', ...(attr(tag, 'selected') === 'true' ? { selected: true } : {}),
      ...(attr(tag, 'focused') === 'true' ? { focused: true } : {}), children: [],
    };
    stack.at(-1)!.children.push(node);
    if (m[2] !== '/') stack.push(node);
  }
  // an unnamed clickable container takes its texts' words: a Compose row or card is one tappable thing
  const name = (n: NativeNode): string => n.label || n.children.map(name).filter(Boolean).join(' ');
  const fill = (n: NativeNode) => { if (n.role === 'button' && !n.label) n.label = name(n); n.children.forEach(fill); };
  fill(root);
  return root.children.length === 1 ? root.children[0]! : root;
}

// characters `input text` can't take as they are: a space is %s; the shell's own are escaped
export function inputText(text: string): string {
  return text.replace(/([\\"'`$&|;<>()*?!#~{}[\]])/g, '\\$1').replace(/ /g, '%s');
}

export class AndroidDevice implements Device {
  readonly platform = 'android' as const;
  private scale = 1;
  private size = { width: 0, height: 0 };
  private tmp = '';

  private constructor(readonly app: string, private readonly serial: string) {}

  private async adb(...args: string[]): Promise<string> {
    return (await run(adbPath(), ['-s', this.serial, ...args], { env: env(), maxBuffer: 64 << 20, encoding: 'latin1' })).stdout;
  }

  static async start(o: { app: string; appPath?: string }): Promise<AndroidDevice> {
    const serial = await bootEmulator();
    const d = new AndroidDevice(o.app, serial);
    d.tmp = await mkdtemp(join(tmpdir(), 'homunc-android-'));
    const density = Number((await d.adb('shell', 'wm', 'density')).match(/(\d+)\s*$/m)?.[1] ?? 160);
    d.scale = density / 160;
    const [w, h] = ((await d.adb('shell', 'wm', 'size')).match(/(\d+)x(\d+)\s*$/m) ?? []).slice(1).map(Number);
    d.size = { width: w! / d.scale, height: h! / d.scale };
    // the pilot app is built from native/android (no Gradle)
    const apk = o.appPath ?? (o.app === 'dev.homunculus.pilot' ? (await run(join(REPO, 'native', 'android', 'build.sh'), [], { env: env(), maxBuffer: 16 << 20 })).stdout.trim().split('\n').at(-1) : undefined);
    if (apk) await d.adb('install', '-r', apk);
    return d;
  }

  async textSize(scale: number): Promise<void> { await this.adb('shell', 'settings', 'put', 'system', 'font_scale', String(Math.min(2, Math.max(0.85, scale)))); }

  async launch(): Promise<void> {
    await this.adb('shell', 'am', 'force-stop', this.app);
    await this.adb('shell', 'pm', 'clear', this.app).catch(() => {});
    // started directly: monkey fails on some system images
    const activity = (await this.adb('shell', 'cmd', 'package', 'resolve-activity', '--brief', '-c', 'android.intent.category.LAUNCHER', this.app)).trim().split('\n').at(-1)!;
    if (!activity.includes('/')) throw new Error(`${this.app} has no launcher activity on the emulator (is it installed?)`);
    await this.adb('shell', 'am', 'start', '-W', '-n', activity);
  }

  async snapshot(): Promise<NativeSnapshot> {
    await this.adb('shell', 'uiautomator', 'dump', '/sdcard/homunc-window.xml');
    const xml = Buffer.from(await this.adb('exec-out', 'cat', '/sdcard/homunc-window.xml'), 'latin1').toString('utf8');
    const root = nodesFromUiautomator(xml, this.scale);
    // the on-screen keyboard is its own window, outside the app's dump: added from the input method's frame
    const ime = await this.adb('shell', 'dumpsys', 'input_method');
    if (/mInputShown=true/.test(ime)) {
      const win = await this.adb('shell', 'dumpsys', 'window', 'InputMethod');
      const f = win.match(/mFrame=\[(\d+),(\d+)\]\[(\d+),(\d+)\]/)?.slice(1).map(Number);
      const top = f ? f[1]! / this.scale : this.size.height * 0.6;
      root.children.push({ role: 'keyboard', label: 'keyboard', frame: { x: 0, y: top, width: this.size.width, height: this.size.height - top }, enabled: true, children: [] });
    }
    const shot = join(this.tmp, `shot-${Date.now()}.png`);
    await writeFile(shot, Buffer.from(await this.adb('exec-out', 'screencap', '-p'), 'latin1'));
    return { root, screenshot: shot, screen: { ...this.size, scale: this.scale } };
  }

  async tap(x: number, y: number): Promise<void> { await this.adb('shell', 'input', 'tap', String(Math.round(x * this.scale)), String(Math.round(y * this.scale))); }

  async type(text: string): Promise<void> {
    const deletes = text.match(/^\x08*/)![0].length, rest = text.slice(deletes);
    if (deletes) await this.adb('shell', 'input', 'keyevent', ...Array(deletes).fill('67'));
    if (rest) await this.adb('shell', 'input', 'text', inputText(rest));
  }

  async swipe(x: number, y: number, dx: number, dy: number): Promise<void> {
    const k = this.scale;
    await this.adb('shell', 'input', 'swipe', ...[x, y, x + dx, y + dy].map((v) => String(Math.round(v * k))), '300');
  }

  async back(): Promise<void> { await this.adb('shell', 'input', 'keyevent', '4'); }
  async close(): Promise<void> {}
}

export async function bootEmulator(): Promise<string> {
  const online = async () => (await run(adbPath(), ['devices'], { env: env() })).stdout.split('\n').map((l) => l.split('\t')).find((p) => p[1] === 'device' && /^emulator-/.test(p[0]!))?.[0];
  let serial = await online();
  if (!serial) {
    const avds = (await run(join(SDK, 'emulator', 'emulator'), ['-list-avds'], { env: env() })).stdout.split('\n');
    if (!avds.includes(AVD)) {
      const image = readdirSync(join(SDK, 'system-images')).sort().at(-1);
      if (!image) throw new Error(`no Android system image in ${SDK}/system-images (sdkmanager "system-images;android-36;google_apis;arm64-v8a")`);
      const flavour = readdirSync(join(SDK, 'system-images', image))[0]!, abi = readdirSync(join(SDK, 'system-images', image, flavour))[0]!;
      const avdmanager = join(SDK, 'cmdline-tools', 'latest', 'bin', 'avdmanager');
      const child = spawn(existsSync(avdmanager) ? avdmanager : join(SDK, 'cmdline-tools', 'bin', 'avdmanager'),
        ['create', 'avd', '-n', AVD, '-k', `system-images;${image};${flavour};${abi}`, '-d', 'pixel_8', '--force'], { env: env(), stdio: ['pipe', 'ignore', 'inherit'] });
      child.stdin!.end('no\n');                                    // no custom hardware profile
      await new Promise((r, j) => child.on('close', (c) => (c === 0 ? r(null) : j(new Error(`avdmanager exited ${c}`)))));
    }
    spawn(join(SDK, 'emulator', 'emulator'), ['-avd', AVD, '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot-save', '-memory', '2048'],
      { env: env(), detached: true, stdio: 'ignore' }).unref();
    for (const end = Date.now() + 240_000; !serial && Date.now() < end;) { await new Promise((r) => setTimeout(r, 2000)); serial = await online(); }
    if (!serial) throw new Error('the Android emulator didn\'t come online in 4 minutes');
  }
  for (const end = Date.now() + 240_000; Date.now() < end;) {
    const booted = (await run(adbPath(), ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], { env: env() }).catch(() => ({ stdout: '' }))).stdout.trim();
    if (booted === '1') return serial;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error('the Android emulator didn\'t finish booting in 4 minutes');
}
