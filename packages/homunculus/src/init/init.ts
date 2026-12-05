// `homunculus init`: drafts archetypes and goals for an app in two model calls, a third says which drafted goal serves
// each newcomer goal, then start URLs and key elements are checked against the running app.
// The two drafting calls never see each other's inputs: one reads the code, one only the README and landing page.
// Drafts are written unconfirmed; `--again` never overwrites.
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve as pathResolve } from 'node:path';
import type { Browser } from 'playwright';
import { parse, stringify as toYaml } from 'yaml';
import { z } from 'zod';
import type { Complete } from '@dxts/core/runners/complete.ts';
import { sharedContentWords } from '@dxts/core/text-lint.ts';
import { identityHits } from '@dxts/core/identity-lint.ts';
import { fenceLocal, openSettled } from '@dxts/perceive/browser/session.ts';
import type { Archetype, SuccessCheck, Task } from '@dxts/core/types.ts';

export const CODE_BUDGET_CHARS = 150_000;
export const CRAWL_PAGES = 40;

export const LARKSPUR_EXCLUDE = [/(^|\/)fixture\.yaml$/, /^archetypes\//, /^suite\.yaml$/, /^design\//, /^loop-demo\//, /^index\.html$/, /broken\.html$/];

const Check: z.ZodType<SuccessCheck> = z.lazy(() => z.union([
  z.object({ kind: z.literal('url'), matches: z.string() }),
  z.object({ kind: z.literal('dom'), selector: z.string(), text: z.string().optional() }),
  z.object({ kind: z.enum(['all', 'any']), checks: z.array(Check) }),
])) as z.ZodType<SuccessCheck>;

import { DescriptionDraftSchema, Id, INIT_SYSTEM, MatchSchema } from '@dxts/core/init-schemas.ts';
export { DescriptionDraftSchema, INIT_SYSTEM, MatchSchema };

export const CodeDraftSchema = z.object({
  archetypes: z.array(z.object({
    id: Id,
    name: z.string().describe('a short label for the report, such as "Returning customer"'),
    bio: z.string().describe('one sentence for the report'),
    context: z.string().describe('one or two sentences on what they do and want here; no age, disability, gender or other demographics'),
    domainKnowledge: z.number().int().min(-2).max(2),
    familiar: z.array(z.string()).describe('words and ideas they already know'),
    unfamiliar: z.array(z.string()).describe("the product's own terms they wouldn't know"),
    software: z.array(z.string()).optional().describe('kinds of software they have used, whose icons they know: "image editor" (the eye for visibility, the padlock, crop)'),
    habits: z.array(z.object({ text: z.string().describe('what they expect of the app, such as "expects settings under My account"'), lookFirst: z.enum(['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right']).optional().describe('where they look first on a page') })),
    timePressure: z.number().int().min(1).max(2),
    goals: z.array(z.object({
      id: Id,
      prompt: z.string().describe("one or two sentences in the person's words, sharing no words with the interface's labels"),
      scentGoal: z.string().describe('100 to 200 words on the goal, in user language'),
      startUrl: z.string().describe('a path on the app, such as /fixtures/perception/fixed.html'),
      success: Check.nullable().describe('a check the harness runs in code; null when nothing in the code shows success'),
      noCheckReason: z.string().optional(),
      keyElements: z.array(z.string()).describe('CSS selectors on the intended path, in order'),
      necessity: z.enum(['must', 'want', 'browse']).describe('must: they need it done (stop a charge, fix where notices go); want: they would like it; browse: idle curiosity'),
      maxActions: z.number().int().min(5).max(40),
      expectedWaitSec: z.number().int().min(1).max(600).nullable().optional().describe('when the goal waits for something the app is slow at on purpose (a full-quality render, an export): the seconds the person would expect it to take; otherwise null'),
    })).min(1),
  })).min(1),
});

const strip = (s: string) => s.replace(/<!--[\s\S]*?-->/g, '').trim();

export interface InitOptions {
  dir: string;
  out: string;
  landingUrl: string;
  baseUrl: string;
  browser: Browser;
  complete: Complete;
  include?: RegExp;
  exclude?: RegExp[];
  only?: string[];                 // relative to the project
  budget?: number;                 // characters
  notes?: string;
  setup?: Task['setup'];
  urlPrefix?: string;
  again?: boolean;
}

export async function readProject(dir: string, include = /\.(html?|css|jsx?|tsx?|vue|svelte|py|rb|go|ya?ml|md)$/i, exclude: RegExp[] = [], urlPrefix = '/',
  only?: string[], budgetChars = CODE_BUDGET_CHARS): Promise<string> {
  const wanted = (rel: string) => !only || only.some((o) => { const x = o.replace(/\/+$/, ''); return rel === x || rel.startsWith(`${x}/`) || x.startsWith(`${rel}/`); });
  const files: string[] = [];
  async function walk(d: string): Promise<void> {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name), rel = relative(dir, p);
      if (/(^|\/)(node_modules|\.git|runs|dist|build)(\/|$)/.test(rel) || exclude.some((x) => x.test(rel)) || !wanted(rel)) continue;
      if (e.isDirectory()) await walk(p);
      else if (include.test(e.name) && (await stat(p)).size < 50_000) files.push(p);
    }
  }
  await walk(dir);
  // Interface files first, or the budget fills alphabetically before the interface is reached: --only's order, then the
  // README, views, pages, routes, screens, entry points, other interface files, the rest, tests last.
  const kind = (rel: string) => {
    if (/(^|\/)readme\.md$/i.test(rel)) return 0;
    if (/(^|\/)(tests?|__tests__|spec|e2e|fixtures?|soak|evals?)(\/|$)|\.(test|spec)\./i.test(rel)) return 4;
    if (/(^|\/)(views?|pages?|routes?|screens?)(\/|$)|(^|\/)(index\.html?|(app|main|router|routes)\.[jt]sx?)$/i.test(rel)) return 1;
    return /(^|\/)(ui|app|components?|templates?|public)(\/|$)|\.(html?|vue|svelte|jsx|tsx)$/i.test(rel) ? 2 : 3;
  };
  const group = (rel: string) => (only ? (((i) => (i < 0 ? only.length : i))(only.findIndex((o) => { const x = o.replace(/\/+$/, ''); return rel === x || rel.startsWith(`${x}/`); }))) : 0);
  const rank = (f: string) => { const rel = relative(dir, f); return group(rel) * 10 + kind(rel); };
  files.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  let out = '', budget = budgetChars;
  for (const f of files) {
    const text = strip(await readFile(f, 'utf8'));
    if (text.length > budget) continue;
    out += `\n=== ${urlPrefix}${relative(dir, f)} ===\n${text}\n`;
    budget -= text.length;
  }
  return out;
}

export interface Draft {
  archetypes: (Archetype & { file: string })[];
  goals: (Task & { file: string; archetype: string; noCheckReason?: string; checks: { startUrl: 'ok' | string; keyElements: Record<string, 'ok' | 'missing'>; promptLint: string[] } })[];
  unsupported: (Task & { file: string; who: string })[];
  described: { id: string; prompt: string; who: string; matches?: string; why: string }[];
  identity: string[];
  models: string[];
}

async function existing(out: string): Promise<{ archetypes: Archetype[]; goals: Task[] }> {
  const read = async (sub: string) => existsSync(join(out, sub))
    ? Promise.all((await readdir(join(out, sub))).filter((f) => f.endsWith('.yaml')).map(async (f) => parse(await readFile(join(out, sub, f), 'utf8'))))
    : [];
  return { archetypes: await read('archetypes'), goals: await read('goals') };
}

function freeId(id: string, taken: Set<string>): string {
  let n = 2, out = id;
  while (taken.has(out)) out = `${id}-${n++}`;
  taken.add(out);
  return out;
}

export async function init(o: InitOptions): Promise<Draft> {
  const before = await existing(o.out);
  if (!o.again && (before.archetypes.length || before.goals.length)) throw new Error(`${o.out} already has drafts; use --again to draft beside them`);
  const resolve = (u: string) => (/^https?:/.test(u) ? u : `${o.baseUrl}${u}`);

  const code = await readProject(o.dir, o.include, o.exclude, o.urlPrefix, o.only, o.budget);
  const notes = o.notes ? `\n\n${o.notes.trim()}` : '';
  const keep = before.archetypes.length
    ? `\n\nAlready drafted or confirmed; propose different people and goals, not these:\n${before.archetypes.map((a) => `- ${a.id}: ${a.context}`).join('\n')}\n${before.goals.map((g) => `- goal ${g.id}: ${g.prompt}`).join('\n')}`
    : '';
  const codeCall = await o.complete({ system: INIT_SYSTEM, schema: CodeDraftSchema, user:
    `Here are a web app's files. Paths are also the app's URLs.\n${code}\n\nPropose three to six archetypes: kinds of people who use this app, each with two to four goals. ` +
    'For each goal give a success check the harness can run in code: a URL the app reaches only on success, or a DOM element and text shown only on success. ' +
    'If nothing in the files shows success, set success to null and say why in noCheckReason. Give the key elements on the intended path as CSS selectors that exist in these files.' + notes + keep });
  const codeDraft = CodeDraftSchema.parse(codeCall.value);

  const landing = await textOf(o.browser, resolve(o.landingUrl), o.setup?.paths);
  const readme = existsSync(join(o.dir, 'README.md')) ? strip(await readFile(join(o.dir, 'README.md'), 'utf8')) : '';
  const descCall = await o.complete({ system: INIT_SYSTEM, schema: DescriptionDraftSchema, user:
    `Here is how a web app describes itself.\n\nREADME:\n${readme || '(none)'}\n\nThe landing page's text:\n${landing}\n\n` +
    'List four to ten things a newcomer would come here to do, each in their own words.' });
  const descDraft = DescriptionDraftSchema.parse(descCall.value);

  const taken = { a: new Set(before.archetypes.map((a) => a.id)), g: new Set(before.goals.map((g) => g.id)) };
  const draft: Draft = { archetypes: [], goals: [], unsupported: [], described: [], identity: [], models: [codeCall.model, descCall.model] };
  const crawl = await crawlApp(o.browser, codeDraft.archetypes.flatMap((a) => a.goals.map((g) => resolve(g.startUrl))),
    codeDraft.archetypes.flatMap((a) => a.goals.flatMap((g) => g.keyElements)), o.setup?.paths);
  {
    for (const a of codeDraft.archetypes) {
      const id = freeId(a.id, taken.a);
      const goals: string[] = [];
      for (const g of a.goals) {
        const gid = freeId(g.id, taken.g);
        goals.push(gid);
        const startUrl = crawl.status.get(resolve(g.startUrl).split('#')[0]!) ?? 'not reached';
        const keyElements = Object.fromEntries(g.keyElements.map((sel) => [sel, crawl.found.has(sel) ? 'ok' as const : 'missing' as const]));
        const labels = g.keyElements.map((sel) => crawl.labels.get(sel) ?? '').filter(Boolean);
        const promptLint = labels.flatMap((l) => sharedContentWords(g.prompt, l).map((w) => `shares "${w}" with the label "${l}"`));
        draft.goals.push({ id: gid, prompt: g.prompt, scentGoal: g.scentGoal, startUrl: g.startUrl, ...(g.success ? { success: g.success } : { unsupported: true as const }),
          keyElements: g.keyElements, necessity: g.necessity, maxActions: g.maxActions, ...(g.expectedWaitSec ? { expectedWaitSec: g.expectedWaitSec } : {}),
          ...(o.setup ? { setup: o.setup } : {}), source: 'code', unconfirmed: true, archetype: id,
          ...(!g.success ? { noCheckReason: g.noCheckReason ?? 'none given' } : {}),
          file: join(o.out, 'goals', `${gid}.yaml`), checks: { startUrl, keyElements, promptLint } });
      }
      const archetype: Archetype & { file: string } = {
        id, report: { name: a.name, bio: a.bio, basis: `drafted by homunculus init from the code, ${new Date().toISOString().slice(0, 10)}` }, context: a.context, domainKnowledge: a.domainKnowledge as Archetype['domainKnowledge'],
        knowledge: { familiar: a.familiar, unfamiliar: a.unfamiliar, habits: a.habits, ...(a.software?.length ? { software: a.software } : {}) }, timePressure: a.timePressure, goals,
        source: 'code', unconfirmed: true, file: join(o.out, 'archetypes', `${id}.yaml`),
      };
      draft.identity.push(...identityHits({ context: a.context, habits: a.habits.map((h) => h.text).join(' ') }).map((h) => `${id}: ${h.field} "${h.word}" (${h.category})`));
      draft.archetypes.push(archetype);
    }
  }

  // A drafted goal with no success check still covers its job.
  const drafted = [...draft.goals, ...before.goals.filter((g) => g.source !== 'description')];
  const matchCall = await o.complete({ system: INIT_SYSTEM, schema: MatchSchema, user:
    `Goals drafted for an app:\n${drafted.map((g) => `- ${g.id}: ${g.prompt}`).join('\n')}\n\n` +
    `Goals a newcomer might bring:\n${descDraft.goals.map((g) => `- ${g.id}: ${g.prompt}`).join('\n')}\n\n` +
    'For each newcomer goal, name the drafted goal that would get them what they want, or null if none would. A goal on a related topic that ends somewhere else does not count.' });
  draft.models.push(matchCall.model);
  const serves = new Map(MatchSchema.parse(matchCall.value).matches.map((m) => [m.newcomer, m]));
  const known = new Set(drafted.map((g) => g.id));
  for (const g of descDraft.goals) {
    const m = serves.get(g.id);
    const matched = !!m?.serves && known.has(m.serves);
    draft.described.push({ id: g.id, prompt: g.prompt, who: g.who, ...(matched ? { matches: m!.serves! } : {}), why: m?.why ?? 'not judged' });
    if (matched) continue;
    if (before.goals.some((b) => b.source === 'description' && b.prompt === g.prompt)) continue;
    const gid = freeId(`unsupported-${g.id}`, taken.g);
    draft.unsupported.push({ id: gid, prompt: g.prompt, startUrl: o.landingUrl, maxActions: 25, ...(o.setup ? { setup: o.setup } : {}), source: 'description', unconfirmed: true, unsupported: true,
      who: g.who, file: join(o.out, 'goals', `${gid}.yaml`) });
  }

  await mkdir(join(o.out, 'archetypes'), { recursive: true });
  await mkdir(join(o.out, 'goals'), { recursive: true });
  const header = '# Drafted by homunculus init. Unconfirmed: delete what makes no sense, edit, and remove `unconfirmed` from what you keep.\n';
  // Machine paths as env.sh names, so the files run on another machine.
  const here = pathResolve(o.out), project = pathResolve(o.dir);
  const stringify = (v: unknown) => toYaml(v).split(here).join('${PLAYTEST_HOME}').split(project).join('${PROJECT_DIR}');
  for (const { file, ...a } of draft.archetypes) await writeFile(file, header + stringify(a), { flag: 'wx' });
  for (const { file, checks, archetype, noCheckReason, ...g } of draft.goals) {
    const notes = [noCheckReason ? `no success check: ${noCheckReason}` : '', checks.startUrl !== 'ok' ? `start URL: ${checks.startUrl}` : '', ...Object.entries(checks.keyElements).filter(([, v]) => v !== 'ok').map(([k]) => `key element not on any page the crawl reached (it may need a dialog open or a later state): ${k}`), ...checks.promptLint]
      .filter(Boolean).map((n) => `# check: ${n}\n`).join('');
    await writeFile(file, header + `# for archetype ${archetype}\n` + notes + stringify(g), { flag: 'wx' });
  }
  await writeFile(join(o.out, `description-pass-${new Date().toISOString().replace(/[:.]/g, '-')}.yaml`),
    '# Every goal the description pass proposed, and the drafted goal that serves it, if any.\n' + stringify(draft.described));
  for (const { file, who, ...g } of draft.unsupported) {
    await writeFile(file, header + `# From the description alone (${who}); no goal from the code matches it. Either the feature is missing, or it is hidden well enough that a reader of the code couldn't connect it.\n` + stringify(g), { flag: 'wx' });
  }
  return draft;
}

// Same-origin links, breadth first, up to CRAWL_PAGES pages. Key elements past the first live on later pages.
async function crawlApp(browser: Browser, starts: string[], selectors: string[], paths?: string[]): Promise<{ status: Map<string, string>; found: Set<string>; labels: Map<string, string> }> {
  const status = new Map<string, string>(), found = new Set<string>(), labels = new Map<string, string>();
  const queue = [...new Set(starts.map((u) => u.split('#')[0]!))];
  const origins = new Set(queue.map((u) => { try { return new URL(u).origin; } catch { return ''; } }));
  const context = await browser.newContext();
  if (queue[0]) await fenceLocal(context, queue[0], paths);
  try {
    const page = await context.newPage();
    while (queue.length && status.size < CRAWL_PAGES) {
      const url = queue.shift()!;
      if (status.has(url)) continue;
      const res = await page.goto(url).catch((e: Error) => { status.set(url, e.message.split('\n')[0]!); return null; });
      if (!res) continue;
      status.set(url, res.status() >= 400 ? `HTTP ${res.status()}` : 'ok');
      if (res.status() >= 400) continue;
      for (const sel of selectors) {
        if (found.has(sel)) continue;
        const el = await page.$(sel).catch(() => null);
        if (el) {
          found.add(sel);
          const label = await el.evaluate((n) => {
            const f = n as HTMLInputElement;
            return f.labels?.[0]?.innerText ?? n.getAttribute('aria-label') ?? (n as HTMLElement).innerText ?? '';
          }).catch(() => '');
          labels.set(sel, label.replace(/\s+/g, ' ').trim().slice(0, 60));
        }
      }
      const links = await page.$$eval('a[href]', (as) => as.map((a) => (a as HTMLAnchorElement).href)).catch(() => [] as string[]);
      for (const l of links) { const u = l.split('#')[0]!; try { if (origins.has(new URL(u).origin) && !status.has(u)) queue.push(u); } catch {} }
    }
  } finally { await context.close(); }
  return { status, found, labels };
}

async function textOf(browser: Browser, url: string, paths?: string[]): Promise<string> {
  const context = await browser.newContext();
  await fenceLocal(context, url, paths);
  try {
    const page = await context.newPage();
    await openSettled(page, url);
    return (await page.innerText('body')).slice(0, 6000);
  } finally { await context.close(); }
}
