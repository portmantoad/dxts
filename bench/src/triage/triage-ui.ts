// The triage page: findings and flagged runs marked real or noise one at a time, beside the run's replay.
// Local only: it reads run records and writes runs/triage.jsonl. Never publish it.
import { createServer } from 'node:http';
import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Finding, SuccessFlag } from '@dxts/homunc/report/findings.ts';
import type { TurnRecord } from '@dxts/homunc/director/persona-run.ts';
import type { PersonaRunRecord } from '@dxts/homunc/runners/runs.ts';
import { loadFixtures } from '@dxts/core/fixtures.ts';
import { keyReadBeforeUse } from '../fixtures/fixtures-run.ts';
import { logTriage, readTriage, triagePrecision, type Verdict } from '@dxts/core/triage.ts';
import { loadAbility } from '@dxts/core/personas.ts';

export interface TriageOption { label: string; explain: string; verdict: Verdict; note?: string }
export interface TriageItem {
  id: string; kind: 'finding' | 'run'; title: string; story: string[]; question: string; options: TriageOption[];
  replay: string; verdict?: Verdict; note?: string;
}

const TAG_TEXT: Record<string, string> = {
  'Perception: never fixated': 'never looked close enough to read it',
  'Perception: missed': 'made it out but never read it',
  'Comprehension': 'read it and didn\'t understand it',
  'Interaction': 'couldn\'t operate it',
  'Navigation: weak scent': 'read it, and its words didn\'t seem to fit the goal',
  'Navigation: competing link': 'another link promised more and drew them away',
  'Navigation: competing heading': 'another group\'s heading promised the goal and drew them in',
  'Navigation: other': 'read it and went elsewhere instead',
  'Search cost': 'found it, but only after a long hunt',
  'Damage spike': 'lost a lot of Patience in one step',
  'Long wait': 'waited a long time for the page to finish',
};

const rel = (p: string) => `/runs/${p.slice(p.indexOf('/runs/') + 6)}`;
const execFileP = promisify(execFile);

// A run from before a fixture's pages last changed (per git) saw a different page, so it isn't asked about.
async function pagesChanged(repo: string, fixture: string): Promise<string> {
  const { stdout } = await execFileP('git', ['log', '-1', '--format=%cI', '--', `fixtures/${fixture}/*.html`, `fixtures/${fixture}/*.js`,
    'fixtures/shared/'], { cwd: repo }).catch(() => ({ stdout: '' }));
  return stdout.trim() ? new Date(stdout.trim()).toISOString() : '';
}

const quote = (s: string, n = 150) => { const t = s.replace(/\s+/g, ' ').trim(); return `“${t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t}”`; };
const the = (t: string) => (/^the /i.test(t) ? t : `the ${t}`);
const pageOf = (shown: string) => /^Page: "([^"]+?)(?: – [^"]+)?"/.exec(shown)?.[1] ?? '';
const labelOf = (shown: string, mark?: number) => {
  if (mark === undefined) return '';
  const m = new RegExp(`\\[${mark}\\] ([^"\\n(]*?)(?: "([^"]*)")?(?: \\(|,|$)`, 'm').exec(shown);
  return m ? (m[2] ? `“${m[2]}”` : m[1]!.trim()) : `mark ${mark}`;
};

function turnLine(t: TurnRecord): string {
  const a = t.turn.action, what = labelOf(t.shown, a.target);
  const did = ({
    click: `clicked ${what}`, type: `typed “${a.text ?? ''}”${what ? ` into ${what}` : ''}`, select: `chose “${a.text ?? ''}” in ${what}`,
    look: `looked ${a.text ? `at ${the(a.text)}` : `closely at ${what || 'something'}`}`, read: `read ${what || 'the text'} closely`, scroll: `scrolled ${a.text ?? 'down'}`,
    back: 'went back', wait: 'waited', focus: `tabbed to ${what}`, press: `pressed ${a.text ?? 'a key'}`, sr: `used the screen reader (${a.text ?? ''})`,
    hover: `hovered over ${what}`,
    give_up: /refused/.test(t.resolved) ? 'tried to give up, and was told to keep going' : 'gave up', done: 'said the job was done',
  } as Record<string, string>)[a.type] ?? a.type;
  const page = pageOf(t.shown);
  const hurt = t.damage.filter((d) => d.event !== 'time' && d.points > 0);
  const cost = hurt.length ? ` (lost ${hurt.reduce((n, d) => n + d.points, 0)} Patience: ${[...new Set(hurt.map((d) => d.event.replace(/_/g, ' ')))].join(', ')})` : '';
  return `Turn ${t.n}${page ? `, on “${page}”` : ''}: ${did}${cost}. ${quote(t.turn.remark)}`;
}

const OUTCOME_WORDS: Record<string, string> = {
  success: 'reached the goal', partial_success: 'reached the goal, with a side effect', false_success: 'said done, but the goal was never reached',
  gave_up: 'gave up', abandoned: 'ran out of Patience', would_contact_support: 'ran out of Patience and would contact support',
  out_of_budget: 'ran out of steps', invalid: 'voided by the harness',
};

export function story(run: PersonaRunRecord, name: string, focus?: number): string[] {
  const turns = run.personaTurns ?? [];
  const keep = new Set<number>();
  turns.forEach((t, i) => {
    const prev = i ? pageOf(turns[i - 1]!.shown) : '';
    if (i === 0 || pageOf(t.shown) !== prev || t.damage.some((d) => d.event !== 'time' && d.points >= 2) || /refused/.test(t.resolved)
      || i >= turns.length - 2 || (focus !== undefined && Math.abs(t.n - focus) <= 1)) keep.add(i);
  });
  let picked = [...keep].sort((a, b) => a - b);
  if (picked.length > 9) {
    const must = new Set([0, turns.length - 2, turns.length - 1, ...(focus !== undefined ? [turns.findIndex((t) => t.n === focus)] : [])].filter((i) => i >= 0));
    picked = [...picked.filter((i) => must.has(i)), ...picked.filter((i) => !must.has(i)).slice(0, Math.max(0, 9 - must.size))].sort((a, b) => a - b);
  }
  const s = run.summary!;
  const lines = [`${name} wanted to: ${run.task.prompt.trim()}`];
  let last = -1;
  for (const i of picked) {
    const gap = i - last - 1;
    if (gap > 0) lines.push(`… ${gap} more turn${gap > 1 ? 's' : ''} …`);
    lines.push(turnLine(turns[i]!)); last = i;
  }
  lines.push(`End: ${OUTCOME_WORDS[s.outcome ?? ''] ?? s.outcome} after ${turns.length} turns, with ${Math.max(0, s.patienceLeft)} of ${s.patienceMax} Patience left.`);
  return lines;
}

const humanCheck = (re: string) => re.replace(/\\\./g, '.').replace(/\\/g, '').replace(/^\^|\$$/g, '');
const where = (url: string) => { try { const u = new URL(url); return decodeURIComponent(u.pathname + u.search); } catch { return url; } };

export async function triageItems(repo: string): Promise<TriageItem[]> {
  const runsDir = join(repo, 'runs');
  const log = await readTriage(join(runsDir, 'triage.jsonl'));
  const findings = JSON.parse(await readFile(join(runsDir, 'findings.json'), 'utf8').catch(() => '[]')) as Finding[];
  const flags = JSON.parse(await readFile(join(runsDir, 'success-flags.json'), 'utf8').catch(() => '[]')) as SuccessFlag[];
  const fixtures = new Map((await loadFixtures().catch(() => [])).map((f) => [f.id, f]));
  const changed = new Map<string, string>();
  const stale = async (run: PersonaRunRecord) => {
    const id = /^fixture-(.+)-(broken|fixed)$/.exec(run.task.id)?.[1];
    if (!id) return false;
    if (!changed.has(id)) changed.set(id, await pagesChanged(repo, id));
    return run.created < changed.get(id)!;
  };
  const names = new Map<string, string>();
  const nameOf = async (id: string) => {
    if (!names.has(id)) names.set(id, await loadAbility(id).then((a) => a.report?.name?.split(',')[0] ?? id).catch(() => id));
    return names.get(id)!;
  };
  const record = async (id: string) => JSON.parse(await readFile(join(runsDir, `${id}.json`), 'utf8').catch(() => 'null')) as PersonaRunRecord | null;
  const verdictOf = (id: string) => { const v = log.get(id); return v ? { verdict: v.verdict, ...(v.note ? { note: v.note } : {}) } : {}; };
  const counts = new Map<string, boolean>();
  const all: PersonaRunRecord[] = [];
  for (const file of (await readdir(runsDir)).filter((x) => /^persona-.*\.json$/.test(x))) {
    const r = await record(file.replace(/\.json$/, ''));
    if (r?.summary && /^fixture-.+-fixed$/.test(r.task.id) && !await stale(r)) all.push(r);
  }
  for (const r of all) {
    const id = /^fixture-(.+)-fixed$/.exec(r.task.id)![1]!, k = `${id}|${r.ability}`;
    const same = all.filter((x) => x.task.id === r.task.id && x.ability === r.ability);
    counts.set(k, same.filter((x) => keyReadBeforeUse(x) !== false).length * 2 > same.length);
  }
  const items: TriageItem[] = [];

  for (const f of flags.filter((x) => x.kind === 'false_success')) {
    const run = await record(f.run);
    if (!run?.summary || await stale(run)) continue;
    const name = await nameOf(f.ability), turns = run.personaTurns ?? [], end = turns.at(-1);
    const success = run.task.success as { matches?: string } | undefined;
    const check = success?.matches ? humanCheck(String(success.matches)) : '';
    items.push({
      id: f.run, kind: 'run', title: `${name} said the job was done, but the check says it wasn't`,
      story: story(run, name, end?.n),
      question: `${name} stopped on “${pageOf(end?.shown ?? '')}” (${where(end?.url ?? '')}).${check ? ` The success check wanted a page address containing ${check}.` : ''} Was it reasonable to think the job was done there?`,
      options: [
        { label: 'Real: the page misled', explain: 'It looked finished but wasn\'t. The app should make the outcome clearer.', verdict: 'real' },
        { label: 'Noise: careless persona', explain: 'The page was clear enough; the persona should have known.', verdict: 'noise', note: 'careless persona' },
        { label: 'Noise: the check is wrong', explain: 'The job really was done; the success check is too strict or mistaken.', verdict: 'noise', note: 'check wrong' },
      ],
      replay: rel(f.replay), ...verdictOf(f.run),
    });
  }

  // A finding on a broken twin's key element is the planted problem: known, not asked.
  for (const f of findings) {
    const m = /^fixture-(.+)-(broken|fixed)$/.exec(f.goal.id);
    const fixture = m ? fixtures.get(m[1]!) : undefined;
    if (fixture && m![2] === 'broken' && (fixture.task.keyElements ?? []).includes(f.selector)) continue;
    if (fixture && counts.get(`${fixture.id}|${f.ability}`) === false) continue;
    const fresh: PersonaRunRecord[] = [];
    for (const e of f.evidence) { const r = await record(e.run); if (r?.summary && !await stale(r)) fresh.push(r); }
    if (!fresh.length) continue;
    const ev = f.evidence.find((e) => e.run === fresh[0]!.id)!;
    const name = await nameOf(f.ability), what = TAG_TEXT[f.tag] ?? f.tag, fixedTwin = m?.[2] === 'fixed';
    items.push({
      id: f.id, kind: 'finding',
      title: fixedTwin ? `On the fixed page, ${name} still struggled: ${what}` : `${name}: ${what}`,
      story: story(fresh[0]!, name, ev.turn),
      question: (fixedTwin ? `This is the version built to have no problem, yet in ${f.frequency.affected} of ${f.frequency.of} runs ${name} ${what} (${f.selector}). `
        : `In ${f.frequency.affected} of ${f.frequency.of} runs ${name} ${what} (${f.selector}). `) + 'Would a real person in that position struggle the same way?',
      options: [
        { label: 'Real', explain: fixedTwin ? 'Yes: something here really is confusing, a problem nobody planted. The fixture needs fixing.' : 'Yes: a real problem worth fixing.', verdict: 'real' },
        { label: 'Noise', explain: 'No: the persona went wrong for no good reason, or the harness misread the page.', verdict: 'noise' },
      ],
      replay: rel(ev.replay), ...verdictOf(f.id),
    });
  }
  return items;
}

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.json': 'application/json', '.css': 'text/css', '.js': 'text/javascript' };

export async function serveTriage(repo: string, port: number): Promise<{ url: string; close(): Promise<void> }> {
  const runs = resolve(join(repo, 'runs'));
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    try {
      if (req.method === 'POST' && url.pathname === '/verdict') {
        let body = '';
        for await (const chunk of req) body += chunk;
        const v = JSON.parse(body) as { id: string; kind: 'finding' | 'run'; verdict: Verdict; note?: string };
        if (!/^[\w-]+$/.test(v.id) || (v.verdict !== 'real' && v.verdict !== 'noise')) { res.writeHead(400).end(); return; }
        await logTriage(join(runs, 'triage.jsonl'), { id: v.id, kind: v.kind === 'run' ? 'run' : 'finding', verdict: v.verdict, ...(v.note ? { note: v.note.slice(0, 500) } : {}) });
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(triagePrecision(await readTriage(join(runs, 'triage.jsonl')))));
        return;
      }
      if (url.pathname === '/items.json') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(await triageItems(repo)));
        return;
      }
      if (url.pathname === '/' || url.pathname === '/index.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE);
        return;
      }
      if (url.pathname.startsWith('/runs/')) {
        const file = normalize(join(runs, decodeURIComponent(url.pathname.slice(6))));
        if (!file.startsWith(runs + '/') || !(await stat(file)).isFile()) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file));
        return;
      }
      res.writeHead(404).end();
    } catch { res.writeHead(404).end(); }
  });
  await new Promise<void>((ok) => server.listen(port, '127.0.0.1', ok));
  const a = server.address();
  return { url: `http://127.0.0.1:${typeof a === 'object' && a ? a.port : port}`, close: () => new Promise((ok) => server.close(() => ok())) };
}


const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Homunculus triage</title>
<style>
  :root { --bg: #f6f5f2; --panel: #fff; --ink: #1d1d1b; --muted: #6b6a66; --line: #e2e0da; --accent: #2f5d50;
    --real: #2f6b3f; --noise: #8a4b2a; --chip: #efede8; }
  @media (prefers-color-scheme: dark) { :root { --bg: #171716; --panel: #212120; --ink: #ecebe7; --muted: #a3a29c;
    --line: #34332f; --accent: #8cc2b0; --real: #8fcf9f; --noise: #e3a27e; --chip: #2b2a27; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.5 -apple-system, system-ui, sans-serif; }
  .app { display: grid; grid-template-columns: minmax(380px, 44%) 1fr; height: 100vh; }
  aside { border-right: 1px solid var(--line); overflow-y: auto; padding: 20px; background: var(--panel); }
  main { display: flex; flex-direction: column; min-width: 0; }
  h1 { font-size: 17px; margin: 0 0 4px; }
  .intro { color: var(--muted); font-size: 13px; margin: 0 0 16px; }
  .progress { font-size: 13px; color: var(--muted); margin-bottom: 14px; }
  .bar { height: 4px; background: var(--line); border-radius: 2px; margin-top: 6px; overflow: hidden; }
  .bar > div { height: 100%; background: var(--accent); }
  .kind { display: inline-block; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); }
  h2 { font-size: 16px; margin: 4px 0 12px; line-height: 1.35; }
  dl { margin: 0 0 14px; font-size: 13px; }
  dt { color: var(--muted); margin-top: 8px; }
  dd { margin: 2px 0 0; }
  .story { font-size: 13px; border-left: 2px solid var(--line); padding-left: 12px; margin: 10px 0 0; }
  .story p { margin: 0 0 8px; }
  .story .lead { font-size: 14px; font-weight: 600; }
  .story .gap { color: var(--muted); font-style: italic; }
  .story .end { font-weight: 600; }
  .question { background: var(--chip); border-radius: 8px; padding: 12px; margin: 14px 0; font-weight: 600; }
  .choice { display: block; width: 100%; text-align: left; border: 1px solid var(--line); background: var(--panel);
    color: var(--ink); border-radius: 8px; padding: 10px 12px; margin: 8px 0; cursor: pointer; font: inherit; }
  .choice b { display: block; }
  .choice span { color: var(--muted); font-size: 13px; }
  .choice.real:hover, .choice.real.on { border-color: var(--real); box-shadow: inset 3px 0 0 var(--real); }
  .choice.noise:hover, .choice.noise.on { border-color: var(--noise); box-shadow: inset 3px 0 0 var(--noise); }
  textarea { width: 100%; min-height: 56px; border: 1px solid var(--line); border-radius: 8px; padding: 8px;
    background: var(--panel); color: var(--ink); font: inherit; font-size: 13px; }
  .nav { display: flex; gap: 8px; margin-top: 12px; }
  .nav button { flex: 1; border: 1px solid var(--line); background: var(--panel); color: var(--ink); border-radius: 8px;
    padding: 8px; cursor: pointer; font: inherit; font-size: 13px; }
  .list { margin-top: 20px; border-top: 1px solid var(--line); padding-top: 12px; font-size: 13px; }
  .list div { padding: 4px 6px; border-radius: 6px; cursor: pointer; display: flex; gap: 6px; }
  .list div.cur { background: var(--chip); }
  .dot { width: 8px; height: 8px; border-radius: 50%; margin-top: 7px; flex: none; background: var(--line); }
  .dot.real { background: var(--real); } .dot.noise { background: var(--noise); }
  .replayhead { padding: 10px 16px; border-bottom: 1px solid var(--line); font-size: 13px; color: var(--muted);
    display: flex; justify-content: space-between; background: var(--panel); }
  .replayhead a { color: var(--accent); }
  iframe { flex: 1; border: 0; width: 100%; background: #fff; }
  .empty { padding: 40px; color: var(--muted); }
  @media (max-width: 800px) { .app { grid-template-columns: 1fr; height: auto; } iframe { height: 70vh; } }
</style>
</head>
<body>
<div class="app">
  <aside>
    <h1>Triage</h1>
    <p class="intro">Optional calibration. These are the cases the harness can't settle on its own: runs that ended
    oddly, and trouble nobody planted. Read what happened, answer the question; the replay on the right has every
    turn in full if you want it.</p>
    <div class="progress" id="progress"></div>
    <div id="card"></div>
    <div class="list" id="list"></div>
  </aside>
  <main>
    <div class="replayhead"><span id="replaytitle">Replay</span><a id="open" target="_blank">open in its own tab</a></div>
    <iframe id="replay" title="Run replay"></iframe>
  </main>
</div>
<script>
let items = [], i = 0;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
async function load() {
  items = await (await fetch('/items.json')).json();
  i = Math.max(0, items.findIndex((x) => !x.verdict));
  render();
}
function render() {
  const done = items.filter((x) => x.verdict).length;
  document.getElementById('progress').innerHTML = items.length
    ? done + ' of ' + items.length + ' marked<div class="bar"><div style="width:' + (100 * done / items.length) + '%"></div></div>'
    : '';
  const it = items[i];
  const card = document.getElementById('card');
  if (!it) { card.innerHTML = '<p class="empty">Nothing needs a verdict. Cases appear here only when a run ends oddly or a persona struggles somewhere nobody planted a problem.</p>'; document.getElementById('list').innerHTML = ''; return; }
  card.innerHTML =
    '<span class="kind">' + (it.kind === 'run' ? 'A run that ended oddly' : 'A finding nobody planted') + '</span>' +
    '<h2>' + esc(it.title) + '</h2>' +
    '<div class="story">' + it.story.map((l, k) => '<p' + (k === 0 ? ' class="lead"' : /^…/.test(l) ? ' class="gap"' : /^End:/.test(l) ? ' class="end"' : '') + '>' + esc(l) + '</p>').join('') + '</div>' +
    '<div class="question">' + esc(it.question) + '</div>' +
    it.options.map((o, k) => '<button class="choice ' + o.verdict + (it.verdict === o.verdict && (it.note || '') === (o.note || '') ? ' on' : '') + '" data-k="' + k + '"><b>' + esc(o.label) + '</b><span>' + esc(o.explain) + '</span></button>').join('') +
    '<textarea id="note" placeholder="Anything else you noticed (optional)"></textarea>' +
    '<div class="nav"><button id="prev">← Previous</button><button id="skip">Skip →</button></div>';
  card.querySelectorAll('.choice').forEach((b) => b.onclick = () => mark(it.options[Number(b.dataset.k)]));
  document.getElementById('prev').onclick = () => { i = (i - 1 + items.length) % items.length; render(); };
  document.getElementById('skip').onclick = () => { i = (i + 1) % items.length; render(); };
  document.getElementById('replay').src = it.replay;
  document.getElementById('open').href = it.replay;
  document.getElementById('replaytitle').textContent = 'Replay of ' + (it.replay.split('/')[2] || '') + (it.replay.includes('#') ? ', from ' + it.replay.split('#')[1].replace('-', ' ') : '');
  document.getElementById('list').innerHTML = items.map((x, k) =>
    '<div class="' + (k === i ? 'cur' : '') + '" data-k="' + k + '"><span class="dot ' + (x.verdict || '') + '"></span><span>' + esc(x.title) + '</span></div>').join('');
  document.querySelectorAll('.list div').forEach((d) => d.onclick = () => { i = Number(d.dataset.k); render(); });
}
async function mark(o) {
  const it = items[i];
  const extra = document.getElementById('note').value.trim();
  const note = [o.note, extra].filter(Boolean).join('; ');
  const r = await fetch('/verdict', { method: 'POST', body: JSON.stringify({ id: it.id, kind: it.kind, verdict: o.verdict, note }) });
  if (!r.ok) { alert('Not saved'); return; }
  it.verdict = o.verdict; it.note = o.note || '';
  const next = items.findIndex((x, k) => k > i && !x.verdict);
  const first = items.findIndex((x) => !x.verdict);
  i = next >= 0 ? next : first >= 0 ? first : i;
  render();
}
load();
</script>
</body>
</html>`;
