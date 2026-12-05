// A spike for native iOS: can homunculus see and operate a native app through the
// XCUITest driver (native/ios/HomuncPilot/Driver)? Boots a simulator, installs the pilot app, starts the driver, and
// walks the booking: what the tree shows, a tap, typing, the planted faults. No persona, no model.
// Run: DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer npx tsx native/ios/spike.mts <derived data dir>
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dd = process.argv[2]!;
let dir = '';
const sh = (cmd: string, args: string[]) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();
const simctl = (...a: string[]) => sh('xcrun', ['simctl', ...a]);

// A device: an iPhone on the newest runtime, booted.
const devices = JSON.parse(simctl('list', 'devices', 'available', '-j')).devices as Record<string, { name: string; udid: string; state: string }[]>;
const runtime = Object.keys(devices).filter((k) => /iOS/.test(k) && devices[k]!.length).sort().at(-1)!;
const phone = devices[runtime]!.find((d) => /^iPhone \d+$/.test(d.name)) ?? devices[runtime]!.find((d) => /iPhone/.test(d.name))!;
console.log(`device: ${phone.name} (${runtime.split('.').at(-1)}), ${phone.udid}`);
if (phone.state !== 'Booted') simctl('boot', phone.udid);
simctl('bootstatus', phone.udid, '-b');
const app = join(dd, 'Build/Products/Debug-iphonesimulator/HomuncPilot.app');
simctl('install', phone.udid, app);

const xctestrun = readdirSync(join(dd, 'Build/Products')).find((f) => f.endsWith('.xctestrun'))!;
const t0 = Date.now();
const runner = spawn('xcodebuild', ['test-without-building', '-xctestrun', join(dd, 'Build/Products', xctestrun), '-destination', `id=${phone.udid}`],
  { env: { ...process.env, TEST_RUNNER_HOMUNC_APP: 'dev.homunculus.pilot' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; runner.stdout.on('data', (d) => (log += d)); runner.stderr.on('data', (d) => (log += d));
// the runner's container, once it is installed (xcodebuild reinstalls it, with a new container): its tmp holds the
// command folder
for (const end = Date.now() + 180_000; !/testDrive\]' started/.test(log) && Date.now() < end;) await new Promise((r) => setTimeout(r, 200));
for (const end = Date.now() + 180_000; !dir && Date.now() < end;) {
  try { dir = join(simctl('get_app_container', phone.udid, 'dev.homunculus.pilot.driver.xctrunner', 'data'), 'tmp', 'homunc-driver'); } catch { await new Promise((r) => setTimeout(r, 500)); }
}
console.log('driver folder:', dir);
const wait = async (path: string, ms: number) => { for (const end = Date.now() + ms; Date.now() < end;) { if (existsSync(path)) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error(`timed out on ${path}\n${log.slice(-2000)}`); };
await wait(join(dir, 'ready'), 180_000);
console.log(`driver ready in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

let n = 0;
const send = async (cmd: object): Promise<any> => {
  const i = n++, t = Date.now();
  writeFileSync(join(dir, `cmd-${i}.json.part`), JSON.stringify(cmd)); execFileSync('mv', [join(dir, `cmd-${i}.json.part`), join(dir, `cmd-${i}.json`)]);
  await wait(join(dir, `out-${i}.json`), 60_000);
  const out = JSON.parse(readFileSync(join(dir, `out-${i}.json`), 'utf8'));
  out.ms = Date.now() - t;
  return out;
};
type Node = { type: number; frame: number[]; label?: string; id?: string; value?: string; placeholder?: string; focus?: boolean; children?: Node[] };
const flat = (n: Node, out: Node[] = []): Node[] => { out.push(n); for (const c of n.children ?? []) flat(c, out); return out; };
const show = (nodes: Node[]) => nodes.filter((x) => x.label || x.id || x.value || x.placeholder).map((x) => `  type ${x.type} ${JSON.stringify(x.label ?? '')}${x.id ? ` #${x.id}` : ''}${x.value ? ` = ${JSON.stringify(x.value)}` : ''}${x.placeholder ? ` (${x.placeholder})` : ''} @ ${x.frame.map((v) => Math.round(v)).join(',')}`).join('\n');
const centre = (x: Node) => ({ x: x.frame[0]! + x.frame[2]! / 2, y: x.frame[1]! + x.frame[3]! / 2 });
const look = async (what: string) => { const s = await send({ do: 'snapshot' }); const nodes = flat(s.tree); console.log(`\n${what} (${s.ms} ms, ${nodes.length} nodes, screen ${JSON.stringify(s.screen)}):\n${show(nodes)}`); return nodes; };

console.log('launch:', (await send({ do: 'launch' })).ms, 'ms');
let nodes = await look('classes');
const row = nodes.find((x) => /Morning flow/.test(x.label ?? ''))!;
console.log('tap:', (await send({ do: 'tap', ...centre(row) })).ms, 'ms');
nodes = await look('booking');
const field = (id: string) => nodes.find((x) => x.id === id)!;
for (const [id, text] of [['name', 'Ada Lovelace'], ['email', 'ada@example.test'], ['mobile', '07700 900123']] as const) {
  await send({ do: 'tap', ...centre(field(id)) }); await send({ do: 'type', text });
}
nodes = await look('filled in, keyboard up');
const reserve = nodes.find((x) => x.id === 'reserve');
console.log('reserve:', JSON.stringify(reserve?.frame), 'hittable area in points');
if (reserve) { await send({ do: 'swipe', x: 200, y: 600, dx: 0, dy: -300 }); nodes = await look('after a swipe up'); const r2 = nodes.find((x) => x.id === 'reserve')!; await send({ do: 'tap', ...centre(r2) }); }
nodes = await look('after Reserve');
console.log('fields after Reserve:', ['name', 'email', 'mobile'].map((id) => `${id}=${JSON.stringify(nodes.find((x) => x.id === id)?.value ?? '')}`).join(' '));
await send({ do: 'stop' });
await new Promise((r) => runner.on('close', r));
console.log(`\ndone in ${((Date.now() - t0) / 1000).toFixed(0)} s; screenshots in ${dir}`);
