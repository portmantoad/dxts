// The pull request from a changes file: its branch, built locally from the app's base with only the fixes' commits,
// then the project's checks; and its description.
// Nothing is pushed: that's the user's to say.
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, symlinkSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { showNumber } from './numbers.ts';
import { pathIn, type ChangesSpec, type Item } from './spec.ts';

export interface Check { run: string; ok: boolean; tail: string }
export interface Branch { name: string; dir: string; picked: string[]; failed: string[]; checks: Check[] }

const git = (dir: string, ...a: string[]) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export function buildBranch(spec: ChangesSpec, name: string): Branch {
  if (!spec.repo) throw new Error('changes: repo (the app\'s checkout) is needed for a branch');
  if (!spec.before.ref || !spec.after.ref) throw new Error('changes: before.ref (the base) and after.ref (the branch the fixes were made on) are needed for a branch');
  const repo = pathIn(spec, spec.repo);
  const full = (c: string) => git(repo, 'rev-parse', '--verify', `${c}^{commit}`);
  const made = git(repo, 'rev-list', '--reverse', `${spec.before.ref}..${spec.after.ref}`).split('\n').filter(Boolean);
  const want = new Set(spec.fixes.flatMap((f) => f.commits ?? []).map(full));
  for (const c of want) if (!made.includes(c)) throw new Error(`commit ${c.slice(0, 8)} isn't between ${spec.before.ref} and ${spec.after.ref}`);
  const dir = join(dirname(repo), `${basename(repo)}-${name}`);
  if (existsSync(dir)) throw new Error(`${dir} exists: pick another branch name`);
  git(repo, 'worktree', 'add', '-q', '-b', name, dir, spec.before.ref);
  // (linked from the checkout, not installed again)
  for (const l of spec.pr?.links ?? []) if (existsSync(join(repo, l)) && !existsSync(join(dir, l))) symlinkSync(join(repo, l), join(dir, l));
  const picked: string[] = [], failed: string[] = [];
  for (const c of made.filter((x) => want.has(x))) {
    try { git(dir, 'cherry-pick', c); picked.push(c); } catch { try { git(dir, 'cherry-pick', '--abort'); } catch {} failed.push(c); }
  }
  const checks = (spec.pr?.checks ?? []).map(({ run, cwd }) => {
    try { const o = execSync(run, { cwd: join(dir, cwd ?? '.'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15 * 60_000 }); return { run, ok: true, tail: o.trim().split('\n').slice(-3).join('\n') }; }
    catch (e) { const x = e as { stdout?: string; stderr?: string }; return { run, ok: false, tail: `${x.stdout ?? ''}${x.stderr ?? ''}`.trim().split('\n').slice(-8).join('\n') }; }
  });
  return { name, dir, picked, failed, checks };
}

const line = (s: string) => s.trim().replace(/\s*\n\s*/g, ' ');
const firstPara = (s: string) => line(s.trim().split(/\n\s*\n/)[0]!);
const cell = (s: string) => s.replace(/\|/g, '\\|');
const stop = (t: string) => (/[.?!]["'”’]?$/.test(t.trim()) ? t.trim() : `${t.trim()}.`);

function leftLine(spec: ChangesSpec, it: Item, indent = ''): string {
  const ns = (it.numbers ?? []).map((n) => showNumber(spec, n)).map((n) => `${n.was} → ${n.now}${n.note ? `, ${n.note}` : ''}`);
  return `${indent}- **${stop(it.title)}** ${line(it.text.replace(/\n\s*\n/g, ' '))}${ns.length ? ` (${ns.join('; ')})` : ''}`;
}

// Only checks that passed are claimed.
export function prBody(spec: ChangesSpec, o: { checks?: Check[]; footer?: string } = {}): string {
  const out: string[] = ['## What this is', '', line(spec.pr?.intro ?? spec.lead ?? spec.title)];
  if (spec.pr?.page) out.push('', `Screenshots, before and after: ${spec.pr.page}`);
  out.push('', '## The changes', '', '| Change | Why |', '|---|---|',
    ...spec.fixes.map((f) => `| ${cell(f.title)} | ${cell(line(f.why ?? firstPara(f.text)))} |`));
  const left = [...(spec.left ?? []).map((l) => leftLine(spec, l)),
    ...(spec.groups ?? []).flatMap((g) => [`- **${stop(g.title)}**${g.text ? ` ${line(g.text.replace(/\n\s*\n/g, ' '))}` : ''}`, ...g.items.map((i) => leftLine(spec, i, '  '))]),
    ...(spec.notes ?? []).map((n) => `- **${stop(n.title)}** ${line(n.text)}`)];
  if (left.length) out.push('', '## Left for you', '', ...left);
  const passed = (o.checks ?? []).filter((c) => c.ok);
  if (passed.length) out.push('', `${passed.map((c) => `\`${c.run}\``).join(' and ')} ${passed.length === 1 ? 'passes' : 'pass'}.`);
  if (o.footer) out.push('', o.footer);
  return out.join('\n') + '\n';
}
