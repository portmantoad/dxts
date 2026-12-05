import { existsSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadAbility, loadArchetypes, REPO, RUNS } from '@dxts/core/personas.ts';
import { NECESSITY } from '@dxts/core/types.ts';
import { contentWords } from '@dxts/core/text-lint.ts';
import { defaultComplete, envLocal } from '@dxts/core/runners/choose.ts';
import { budgeted } from '@dxts/core/runners/budget.ts';
import { parseFailOn, shouldFail } from '@dxts/core/ci.ts';
import { openRouterDecide } from '@dxts/core/runners/decision-api.ts';
import { designUrl, loadDesignFixtures, loadFixtureArchetypes, loadFixtures, loadFixtureSuite, VARIANTS } from '@dxts/core/fixtures.ts';
import { contextFor, launchBrowser, openSettled } from '@dxts/perceive/browser/session.ts';
import { serve } from '@dxts/perceive/browser/serve.ts';
import { extractPage } from '@dxts/perceive/perceive/extract.ts';
import { attentionClutter, inTheWay, priorityOrder } from '@dxts/perceive/audit/clutter.ts';
import { whatIf } from '@dxts/perceive/audit/whatif.ts';
import { decideFirstClick, driveFirstClick, NEUTRAL_ARCHETYPE, type FirstClickRun } from '@dxts/perceive/first-click.ts';
import { checkFocus } from './focus.ts';
import { checkGrid } from './grid.ts';
import { checkSheet, sheetReport } from './sheet.ts';
import { extractDesignFacts } from './review/facts.ts';
import { lintDesign } from './review/lint.ts';
import { comparePair } from './review/pairwise.ts';
import { impression, impressionMarkdown, type ImpressionRun } from './review/impression.ts';
import { driveReview, ReviewStore, type ReviewRun } from './review/store.ts';
import { designMd, lintCss, lintSystem, loadSystem, proseSections, systemCss } from './system.ts';
import { lintTokens, loadTokens } from './tokens.ts';
import { compareMarkdown, compareSystems } from './compare.ts';
import { layoutsFor, layoutScript, layoutsMarkdown, loadLayouts, rankLayouts, type LayoutScore } from './layouts.ts';
import { lintLabels, loadPage, pagePath, sought, wordsMarkdown, type PageWords, type WordsRun } from './words.ts';
import { startNitpickerMcp } from './mcp.ts';
import { help } from './help.ts';
import { printPlainErrors } from '@dxts/core/plain-error.ts';

printPlainErrors();

async function lintCommand(target: string, gridSpec: string | undefined, ci: { json: boolean; failOn?: string }): Promise<void> {
  const level = parseFailOn(ci.failOn, 'firm');
  const log = (...a: unknown[]) => { if (!ci.json) console.log(...a); };
  const server = target === 'fixtures' ? await serve(REPO) : null;
  const browser = await launchBrowser({ url: target });
  const pages: { url: string; ok: boolean; firm: number; results: unknown[]; grid?: unknown }[] = [];
  let firmTotal = 0;
  try {
    const urls = target === 'fixtures'
      ? (await loadDesignFixtures()).flatMap((d) => VARIANTS.map((v) => designUrl(d.id, v, server!.url)))
      : [target];
    for (const url of urls) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      await openSettled(page, url);
      const results = lintDesign(await extractDesignFacts(page));
      const focus = await checkFocus(page);
      results.push({ rule: 'focus-visible', ok: !focus.missing.length, message: focus.missing.length ? `${focus.missing.length} of ${focus.stops.length} Tab stops show no focus` : `all ${focus.stops.length} Tab stops show their focus`,
        evidence: focus.missing.map((m) => `${m.selector} "${m.label}"`), suggestions: focus.missing.length ? ['a visible outline (or a box-shadow or background change) on :focus-visible'] : [] });
      let grid: { misses: { what: string; selector: string; text: string; offBy: number }[]; baselines: number; blocks: number } | undefined;
      if (gridSpec) {
        const [baseline, columns, gutter] = gridSpec.split('x').map(Number);
        grid = await checkGrid(page, { baseline: baseline!, columns: columns ?? 12, gutter: gutter ?? 24 });
      }
      await context.close();
      const failed = results.filter((r) => !r.ok && !r.skipped).length + (grid?.misses.length ? 1 : 0);
      firmTotal += failed;
      pages.push({ url, ok: failed === 0, firm: failed, results, ...(grid ? { grid } : {}) });
      log(`\n${url}`);
      if (grid) {
        log(`  ${grid.misses.length ? 'FAIL' : 'ok  '} grid: ${grid.misses.length} of ${grid.baselines} baselines / ${grid.blocks} blocks off grid`);
        for (const m of grid.misses.slice(0, 10)) log(`         ${m.what} ${m.selector} "${m.text}" off by ${m.offBy} px`);
      }
      for (const r of results) {
        log(`  ${r.skipped ? 'skip' : r.ok ? 'ok  ' : 'FAIL'} ${r.rule}: ${r.message}${r.skipped ? ` (${r.skipped})` : ''}`);
        if (!r.ok) for (const e of r.evidence) log(`         ${e}`);
        if (!r.ok) for (const x of r.suggestions) log(`       → ${x}`);
      }
    }
  } finally { await browser.close(); await server?.close(); }
  const fail = shouldFail({ firm: firmTotal }, level);
  if (fail) process.exitCode = 1;
  if (ci.json) console.log(JSON.stringify({ ok: !fail, firm: firmTotal, pages }, null, 2));
}

async function componentsCommand(url: string, opts: { sizes?: string; line?: string; json: boolean; failOn?: string }): Promise<void> {
  const level = parseFailOn(opts.failOn, 'firm');
  const browser = await launchBrowser({ url });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await openSettled(page, url);
    const sizes = opts.sizes?.split(',').map((s) => { const [w, h] = s.split('x').map(Number); return { width: w!, height: h! }; });
    const r = await checkSheet(page, { ...(sizes ? { sizes } : {}), ...(opts.line ? { line: Number(opts.line) } : {}) });
    const fail = shouldFail({ firm: r.findings.length }, level);
    if (fail) process.exitCode = 1;
    if (opts.json) console.log(JSON.stringify({ ok: !fail, firm: r.findings.length, ...r }, null, 2));
    else console.log(sheetReport(r));
  } finally { await browser.close(); }
}

async function clutterCommand(target: string, abilityId: string, keyArg: string | undefined, draws: number, ci: { json: boolean; failOn?: string } = { json: false }): Promise<void> {
  const level = parseFailOn(ci.failOn, 'none');
  const log = (...a: unknown[]) => { if (!ci.json) console.log(...a); };
  const server = target === 'fixtures' ? await serve(REPO) : null;
  const browser = await launchBrowser({ url: target });
  const ability = await loadAbility(abilityId);
  const [archetype] = await loadFixtureArchetypes().catch(() => [NEUTRAL_ARCHETYPE]);
  const jargon = target === 'fixtures' ? (await loadFixtureSuite()).jargon : [];
  const pages = target === 'fixtures'
    ? (await loadFixtures()).flatMap((f) => {
      const p = [...new Set([...(f.task.keyElements ?? []), ...f.solution.map((st) => ('click' in st ? st.click : 'fill' in st ? st.fill : st.select))])];
      return VARIANTS.map((v) => ({ url: `${server!.url}/fixtures/${f.id}/${v}.html`, keys: f.task.keyElements ?? [], path: p,
        importance: new Map(p.map((k) => [k, NECESSITY[f.task.necessity ?? 'want']])) }));
    })
    : [{ url: target, keys: keyArg ? keyArg.split(',') : [], path: keyArg ? keyArg.split(',') : [], importance: new Map((keyArg ? keyArg.split(',') : []).map((k) => [k, 1])) }];
  const out: unknown[] = [];
  let firm = 0, soft = 0;
  try {
    for (const p of pages) {
      const open = async (hide?: string) => {
        const context = await contextFor(browser, ability);
        try {
          const page = await context.newPage();
          await openSettled(page, p.url);
          if (hide) await page.addStyleTag({ content: `${hide} { display: none !important; }` });
          const extract = await extractPage(page);
          const tabStops: Record<string, number> = {};
          for (const k of p.keys) tabStops[k] = await page.locator(k).first().evaluate((t) => {
            const all = [...document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')]
              .filter((e) => e.tabIndex >= 0 && !(e as HTMLButtonElement).disabled && e.getClientRects().length > 0);
            return all.indexOf(t as HTMLElement);
          }).catch(() => -1);
          return { page: extract, tabStops };
        } finally { await context.close(); }
      };
      const base = await open();
      const seed = `clutter/${p.url.replace(/^https?:\/\/[^/]+/, '')}/${ability.id}`;
      const common = { page: base.page, ability, archetype: archetype!, jargon, seed, draws };
      const att = attentionClutter({ ...common, keySelectors: p.path, keys: p.keys });
      const way = p.keys.length ? await inTheWay({ ...common, keySelectors: p.keys, path: p.path, removed: (sel) => open(sel), baselineTabStops: base.tabStops }) : [];
      const order = priorityOrder({ ...common, importance: p.importance });
      const name = p.url.replace(/^https?:\/\/[^/]+/, '');
      log(`\n${name} (${ability.id}): ${Math.round(att.pageShare * 100)} % of the first 3 s lands on things no goal needs`);
      for (const w of way.slice(0, 5)) log(`  in the way: ${w.selector} "${w.text}" (${Math.round(w.share * 100)} % of looking)`);
      for (const n of att.notEarning.slice(0, 5)) log(`  not earning its place: ${n.selector} "${n.text}", ${Math.round(n.share * 100)} % of looking`);
      out.push({ url: name, ability: ability.id, pageShare: att.pageShare, notEarning: att.notEarning, inTheWay: way, order });
      firm += way.length; soft += att.notEarning.length;
    }
  } finally { await browser.close(); await server?.close(); }
  await mkdir(RUNS, { recursive: true });
  await writeFile(join(RUNS, 'clutter.json'), JSON.stringify(out, null, 2));
  const fail = shouldFail({ firm, soft }, level);
  if (fail) process.exitCode = 1;
  if (ci.json) console.log(JSON.stringify({ ok: !fail, firm, soft, pages: out }, null, 2));
  else console.log(`\nWrote ${join(RUNS, 'clutter.json')}`);
}

async function whatIfCommand(url: string, selector: string, abilityId: string): Promise<void> {
  const browser = await launchBrowser({ url });
  try {
    const ability = await loadAbility(abilityId);
    const r = await whatIf({ browser, url, ability, archetype: NEUTRAL_ARCHETYPE, jargon: [], selector, seed: `whatif/${url}/${abilityId}` });
    console.log(`${url} (${abilityId}): ${r.selector}, noticed in the first glance and understood, of ${r.draws}`);
    for (const o of r.outcomes) console.log(`  ${String(o.understood).padStart(5)}  ${o.change === 'baseline' ? '      ' : `${o.gain >= 0 ? '+' : ''}${o.gain}`.padStart(6)}  ${o.label}`);
  } finally { await browser.close(); }
}

async function firstClickCommand(url: string, goal: string, keys: string[], abilityId: string, seeds: number, maxCalls: number, patchFile?: string, archetype?: string, runner?: string): Promise<void> {
  const patch = patchFile ? await readFile(patchFile, 'utf8') : undefined;
  const apiKey = runner === 'decision' ? (envLocal().DXTS_OPENROUTER_API_KEY ?? envLocal().HOMUNCULUS_OPENROUTER_API_KEY) : undefined;
  if (runner === 'decision' && !apiKey) throw new Error('--runner decision needs HOMUNCULUS_OPENROUTER_API_KEY in .env.local');
  const decide = apiKey ? openRouterDecide({ apiKey, ...((process.env.DXTS_DECISION_MODEL ?? process.env.HOMUNCULUS_DECISION_MODEL) ? { model: (process.env.DXTS_DECISION_MODEL ?? process.env.HOMUNCULUS_DECISION_MODEL)! } : {}) }) : undefined;
  let cost = 0, keyP = 0, calls = 0;
  const store = new ReviewStore(REPO);
  const complete = budgeted(defaultComplete(), maxCalls);
  try {
    let keyClicks = 0;
    for (let s = 0; s < seeds; s++) {
      const run = await store.startFirstClick({ url, ability: abilityId, goal, keySelectors: keys, jargon: [], seed: `first-click/${url}/${abilityId}/${s}`, ...(patch ? { patch } : {}), ...(archetype ? { archetype } : {}) });
      if (decide) {
        const d = await decideFirstClick(store, run.id, decide, `first-click/${url}/${abilityId}/${s}`);
        cost += d.cost; calls += d.decisions; keyP += d.spread.filter((x) => x.key).reduce((t, x) => t + x.p, 0);
      } else await driveFirstClick(store, run.id, complete);
      const fc = store.get(run.id) as FirstClickRun, r = fc.result!;
      if (r.key) keyClicks++;
      const looked = fc.looks.length ? ` after ${fc.looks.length} look${fc.looks.length > 1 ? 's' : ''}` : '';
      console.log(`  seed ${s}: ${r.outcome === 'clicked' ? `${r.key ? 'KEY ' : ''}"${r.text}"` : r.outcome}${looked}, ${fc.secondsToChoice ?? '?'} s  [${run.id}]`);
    }
    if (keys.length) console.log(`${abilityId}: the key element first in ${keyClicks} of ${seeds}${decide ? `; mean probability ${(100 * keyP / seeds).toFixed(0)} %` : ''}`);
  } finally {
    await store.close();
    console.log(decide ? `Decision calls: ${calls}, $${cost.toFixed(5)}` : `Model calls: ${complete.used()}`);
  }
}

async function layoutsCommand(file: string, opts: { confirm?: number; seeds?: number; maxCalls: number }): Promise<void> {
  const f = loadLayouts(file), layouts = layoutsFor(f), profiles = f.profiles ?? ['typical'], seeds = opts.seeds ?? f.seeds ?? 3;
  const apiKey = (envLocal().DXTS_OPENROUTER_API_KEY ?? envLocal().HOMUNCULUS_OPENROUTER_API_KEY);
  if (!apiKey) throw new Error('layouts needs HOMUNCULUS_OPENROUTER_API_KEY in .env.local (the decision model)');
  const decide = openRouterDecide({ apiKey, ...((process.env.DXTS_DECISION_MODEL ?? process.env.HOMUNCULUS_DECISION_MODEL) ? { model: (process.env.DXTS_DECISION_MODEL ?? process.env.HOMUNCULUS_DECISION_MODEL)! } : {}) });
  const archetype = f.archetype ? (isAbsolute(f.archetype) ? f.archetype : join(f.dir, f.archetype)) : undefined;
  const patchFor = (l: { patch: string }) => layoutScript(f, l);
  const goals = f.goals.map((g) => g.id);
  const store = new ReviewStore(REPO);
  const scores: LayoutScore[] = [];
  let cost = 0, calls = 0;
  try {
    for (const l of layouts) {
      for (const g of f.goals) for (const ability of profiles) for (let s = 0; s < seeds; s++) {
        const seed = `layouts/${g.id}/${ability}/${s}`;
        try {
          const run = await store.startFirstClick({ url: f.url, ability, goal: g.prompt, keySelectors: g.keys, seed, patch: patchFor(l), ...(archetype ? { archetype } : {}) });
          const d = await decideFirstClick(store, run.id, decide, seed);
          cost += d.cost; calls += d.decisions;
          scores.push({ layout: l.id, goal: g.id, ability, seed: s, keyP: d.spread.filter((x) => x.key).reduce((t, x) => t + x.p, 0) });
        } catch (e) { scores.push({ layout: l.id, goal: g.id, ability, seed: s, keyP: 0, error: String((e as Error).message).split('\n')[0]! }); }
      }
    }
    const ranks = rankLayouts(scores, goals);
    let confirmed: Record<string, Record<string, { key: number; n: number }>> | undefined;
    if (opts.confirm) {
      const pick = [...ranks.filter((r) => r.layout !== 'as it is').slice(0, opts.confirm).map((r) => r.layout), 'as it is'];
      const n = opts.seeds ?? 5, complete = budgeted(defaultComplete(), opts.maxCalls);
      confirmed = {};
      for (const id of pick) {
        const l = layouts.find((x) => x.id === id)!;
        confirmed[id] = {};
        for (const g of f.goals) for (const ability of profiles) for (let s = 0; s < n; s++) {
          const seed = `layouts/${g.id}/${ability}/${s}`;
          const run = await store.startFirstClick({ url: f.url, ability, goal: g.prompt, keySelectors: g.keys, seed, patch: patchFor(l), ...(archetype ? { archetype } : {}) });
          await driveFirstClick(store, run.id, complete);
          const r = (store.get(run.id) as FirstClickRun).result;
          const c = (confirmed[id]![g.id] ??= { key: 0, n: 0 });
          c.n++; if (r?.key) c.key++;
        }
      }
    }
    const md = layoutsMarkdown(ranks, goals, confirmed);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    await mkdir(RUNS, { recursive: true });
    await writeFile(join(RUNS, `layouts-${stamp}.json`), JSON.stringify({ file, layouts: layouts.map((l) => ({ id: l.id, order: l.order })), scores, ranks, confirmed }, null, 2));
    await writeFile(join(RUNS, `layouts-${stamp}.md`), md);
    console.log(`\n${md}\nWrote ${join(RUNS, `layouts-${stamp}.md`)}. Decision calls: ${calls}, $${cost.toFixed(4)}.`);
  } finally { await store.close(); }
}

async function reviewCommand(url: string, against: string | undefined, maxCalls: number): Promise<void> {
  const store = new ReviewStore(REPO);
  const complete = budgeted(defaultComplete(), maxCalls);
  try {
    if (against) {
      const r = await comparePair(store, url, against, complete);
      console.log(`A = ${url}\nB = ${against}\n(${r.models.join(', ')})`);
      console.log(`  overall: ${r.overall}   orders: A first → ${r.orders[0].overall}, B first → ${r.orders[1].overall}`);
      console.log(`  by dimension: ${Object.entries(r.dimensions).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    } else {
      const run = await store.startReview({ url });
      const model = await driveReview(store, run.id, complete);
      const r = (store.getRun(run.id) as ReviewRun).result!;
      console.log(`${url} (${model}): ${r.summary}`);
      r.accepted.forEach((n, i) => console.log(`  ${i + 1}. [${n.mark}] ${n.dimension}/${n.severity}: ${n.observation}\n     → ${n.suggestion}`));
      for (const x of r.dropped) console.log(`  dropped (${x.reason}): ${x.note.observation}`);
      if (r.keep.length) console.log(`  keep: ${r.keep.join('; ')}`);
    }
  } finally { await store.close(); console.log(`Model calls: ${complete.used()}`); }
}

async function impressionCommand(target: string, seeds: number, hoped: string[], feared: string[], summary: string, maxCalls: number): Promise<void> {
  const complete = budgeted(defaultComplete(), maxCalls);
  let tmp: string | undefined;
  let pngPath = target;
  if (/^https?:\/\//.test(target)) {
    tmp = await mkdtemp(join(tmpdir(), 'peeper-imp-'));
    pngPath = join(tmp, 'screen.png');
    const store = new ReviewStore(REPO);
    try { await writeFile(pngPath, await store.screenshot(target)); } finally { await store.close(); }
  }
  try {
    const runs: ImpressionRun[] = [];
    for (let s = 0; s < seeds; s++) runs.push(await impression({ png: pngPath, screen: target, seed: s, complete }));
    const md = impressionMarkdown(runs, { hoped, feared, summary });
    await mkdir(RUNS, { recursive: true });
    const out = join(RUNS, `impression-${new Date().toISOString().replace(/[:.]/g, '-')}.md`);
    await writeFile(out, md);
    console.log(`${md}\nWrote ${out}`);
  } finally { if (tmp) await rm(tmp, { recursive: true, force: true }); }
}

async function wordsCommand(target: string, opts: { goals?: string; out?: string }): Promise<void> {
  const unfamiliar = opts.goals ? (await loadArchetypes(join(opts.goals, 'archetypes'))).flatMap((a) => a.knowledge.unfamiliar.map((w) => w.toLowerCase())) : [];
  if (/^https?:\/\//.test(target)) {
    const browser = await launchBrowser({ url: target });
    const pages = new Map<string, PageWords>();
    try { const p = await loadPage(browser, target); if (p) pages.set(pagePath(target), p); } finally { await browser.close(); }
    const { flags, mixed } = lintLabels(pages, [...new Set(unfamiliar)].filter((w) => w.length > 2 && !/[/()]/.test(w)));
    const md = wordsMarkdown({ title: target, sought: [], pages, flags, mixed, fresh: true });
    const out = opts.out ?? join(RUNS, `words-${new Date().toISOString().replace(/[:.]/g, '-')}.md`);
    await mkdir(RUNS, { recursive: true });
    await writeFile(out, md);
    console.log(`1 page: ${flags.length} label flags, ${mixed.length} ideas with several words.\nWrote ${out}`);
    return;
  }
  const rows = (await Promise.all(target.split(',').map(async (f) => (JSON.parse(await readFile(f, 'utf8')) as { rows: { run: string; outcome: string }[] }).rows))).flat();
  const runs: WordsRun[] = [];
  for (const r of rows) { if (r.outcome === 'error') continue; try { runs.push(JSON.parse(await readFile(join(RUNS, `${r.run}.json`), 'utf8')) as WordsRun); } catch {} }
  const found = sought(runs);
  const urls = new Map<string, { url: string; setup?: WordsRun['task']['setup'] }>();
  for (const r of runs) for (const t of r.personaTurns ?? []) { const p = pagePath(t.url); if (!urls.has(p)) urls.set(p, { url: t.url.split('?')[0]!, ...(r.task.setup ? { setup: r.task.setup } : {}) }); }
  const browser = await launchBrowser({ url: [...urls.values()][0]?.url });
  const pages = new Map<string, PageWords>();
  try { for (const [p, u] of urls) { const pg = await loadPage(browser, u.url, u.setup); if (pg) pages.set(p, pg); } } finally { await browser.close(); }
  let fresh = false;
  for (const s of found) if (s.onPage === undefined && pages.has(s.page)) { fresh = true; s.onPage = [...contentWords(pages.get(s.page)!.text)].includes(s.word); }
  const { flags, mixed } = lintLabels(pages, [...new Set(unfamiliar)].filter((w) => w.length > 2 && !/[/()]/.test(w)));
  const out = opts.out ?? join(RUNS, `words-${basename(target.split(',')[0]!).replace(/\.json$/, '')}.md`);
  await writeFile(out, wordsMarkdown({ title: basename(target.split(',')[0]!), sought: found, pages, flags, mixed, fresh }));
  console.log(`Wrote ${out}`);
}

async function systemCommand(target: string, opts: { css?: string; prose?: string; out?: string; specimens?: string; keys?: string; abilities?: string }): Promise<void> {
  if (existsSync(target) && statSync(target).isDirectory()) {
    const systems = await Promise.all((await readdir(target)).filter((f) => f.endsWith('.tokens.json')).sort().map((f) => loadTokens(join(target, f))));
    const L: string[] = ['# Design systems', '', `From \`${target}\`, ${new Date().toISOString().slice(0, 10)}. Synthetic findings under stated limits; taste is not judged.`, ''];
    for (const t of systems) {
      const f = lintTokens(t);
      console.log(`${t.name}: ${f.filter((x) => x.strength === 'firm').length} firm, ${f.filter((x) => x.strength === 'soft').length} soft`);
      L.push(`## ${t.name}`, '', t.description, '', ...(f.length ? f.map((x) => `- ${x.strength === 'soft' ? '*(to judge)* ' : ''}${x.kind}: ${x.detail}`) : ['Lint: nothing found.']), '');
    }
    if (opts.specimens && opts.keys) {
      const keys = Object.fromEntries(opts.keys.split(',').map((k) => { const i = k.indexOf(':'); return [k.slice(0, i), k.slice(i + 1)]; }));
      const store = new ReviewStore(REPO);
      try {
        const scores = await compareSystems({ store, systems, specimensPath: opts.specimens, keys, abilities: (opts.abilities ?? 'typical,marguerite').split(',') });
        L.push('## Compared on the same specimen screens', '', compareMarkdown(scores), '');
        console.log(compareMarkdown(scores));
      } finally { await store.close(); }
    }
    const out = opts.out ?? join(target, '..', 'design-systems-report.md');
    await writeFile(out, L.join('\n'));
    console.log(`Wrote ${out}`);
    return;
  }
  const sys = await loadSystem(target);
  const flat = await loadTokens(target).catch(() => undefined);
  const dir = opts.out ?? dirname(target);
  const stylesheet = opts.css ? await readFile(opts.css, 'utf8') : '';
  const findings = [...lintSystem(sys, stylesheet), ...(flat ? lintTokens(flat).filter((x) => x.kind === 'median look') : [])];
  const raw = opts.css ? lintCss(stylesheet) : [];
  const tokensCss = systemCss(sys);
  await writeFile(join(dir, 'tokens.css'), tokensCss);
  if (opts.css) await writeFile(join(dir, `${sys.name}.css`), `${tokensCss}\n${stylesheet}`);
  const L = [`# ${sys.name}: design system report`, '', `${sys.tokens.size} tokens; ${findings.filter((f) => f.strength === 'firm').length} firm findings, ${findings.filter((f) => f.strength === 'soft').length} to judge${opts.css ? `; ${raw.length} raw values in the stylesheet` : ''}.`, ''];
  for (const f of findings) L.push(`- **${f.kind}**${f.strength === 'soft' ? ' *(to judge)*' : ''}: ${f.detail}`);
  if (raw.length) { L.push('', '## Raw values in the stylesheet', ''); for (const r of raw) L.push(`- line ${r.line}: \`${r.value}\` in \`${r.text}\``); }
  if (opts.prose) {
    const prose = await readFile(opts.prose, 'utf8');
    const sec = proseSections(prose);
    if (sec.outOfOrder || sec.duplicate.length) L.push('', `DESIGN.md sections: ${sec.outOfOrder ? 'out of the format\'s order' : ''} ${sec.duplicate.length ? `repeated: ${sec.duplicate.join(', ')}` : ''}`);
    const components = JSON.parse(String(await readFile(join(dirname(target), 'components.json'), 'utf8').catch(() => '{}')));
    await writeFile(join(dir, 'DESIGN.md'), designMd(sys, prose, components));
  }
  await writeFile(join(dir, 'system-report.md'), L.join('\n') + '\n');
  console.log(L.slice(2).join('\n'));
}

const parsed = (() => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' },
        grid: { type: 'string' },
        sizes: { type: 'string' },
        line: { type: 'string' },
        ability: { type: 'string', default: 'marguerite' },
        abilities: { type: 'string' },
        key: { type: 'string' },
        draws: { type: 'string', default: '200' },
        goal: { type: 'string' },
        seeds: { type: 'string' },
        'max-calls': { type: 'string' },
        patch: { type: 'string' },
        archetype: { type: 'string' },
        runner: { type: 'string' },
        confirm: { type: 'string' },
        against: { type: 'string' },
        hoped: { type: 'string' },
        feared: { type: 'string' },
        summary: { type: 'string' },
        goals: { type: 'string' },
        css: { type: 'string' },
        prose: { type: 'string' },
        specimens: { type: 'string' },
        out: { type: 'string' },
        provider: { type: 'string' },
        model: { type: 'string' },
        effort: { type: 'string' },
        json: { type: 'boolean', default: false },
        'fail-on': { type: 'string' },
      },
    });
  } catch (e) {
    const cmd = process.argv[2] && !process.argv[2].startsWith('-') ? `peeper help ${process.argv[2]}` : 'peeper help';
    console.error(`peeper: ${(e as Error).message.split('\n')[0]}. ${cmd} lists the options.`);
    process.exit(2);
  }
})();

const { positionals, values } = parsed;
if (values.runner && values.runner !== 'decision') { process.env.DXTS_RUNNER = values.runner; process.env.HOMUNCULUS_RUNNER = values.runner; }
if (values.provider) process.env.DXTS_PROVIDER = values.provider;
if (values.model) { process.env.DXTS_MODEL = values.model; process.env.HOMUNCULUS_MODEL = values.model; }
if (values.effort) { process.env.DXTS_EFFORT = values.effort; process.env.HOMUNCULUS_EFFORT = values.effort; }
const ci = { json: !!values.json, ...(values['fail-on'] ? { failOn: values['fail-on'] } : {}) };
const [rawCommand, target] = positionals;
const aliases: Record<string, string> = { design: 'system', sheet: 'components' };
const command = rawCommand ? (aliases[rawCommand] ?? rawCommand) : undefined;

if (!command || command === 'help' || values.help) console.log(help(command === 'help' ? target : command));
else if (command === 'mcp') await startNitpickerMcp();
else if (command === 'lint' && target) await lintCommand(target, values.grid, ci);
else if (command === 'components' && target) await componentsCommand(target, { ...(values.sizes ? { sizes: values.sizes } : {}), ...(values.line ? { line: values.line } : {}), ...ci });
else if (command === 'clutter' && target) await clutterCommand(target, values.ability!, values.key, Number(values.draws), ci);
else if (command === 'whatif' && target && values.key) await whatIfCommand(target, values.key, values.ability!);
else if (command === 'first-click' && target && values.goal) await firstClickCommand(target, values.goal, values.key ? values.key.split(',') : [], values.ability!, Number(values.seeds ?? 3), Number(values['max-calls'] ?? 120), values.patch, values.archetype, values.runner);
else if (command === 'layouts' && target) await layoutsCommand(target, { ...(values.confirm ? { confirm: Number(values.confirm) } : {}), ...(values.seeds ? { seeds: Number(values.seeds) } : {}), maxCalls: Number(values['max-calls'] ?? 300) });
else if (command === 'review' && target) await reviewCommand(target, values.against, Number(values['max-calls'] ?? 120));
else if (command === 'impression' && target) await impressionCommand(target, Number(values.seeds ?? 3), values.hoped ? values.hoped.split(',') : [], values.feared ? values.feared.split(',') : [], values.summary ?? 'a clean, trustworthy interface', Number(values['max-calls'] ?? 60));
else if (command === 'words' && target) await wordsCommand(target, { ...(values.goals ? { goals: values.goals } : {}), ...(values.out ? { out: values.out } : {}) });
else if (command === 'system' && target) await systemCommand(target, { ...(values.css ? { css: values.css } : {}), ...(values.prose ? { prose: values.prose } : {}), ...(values.out ? { out: values.out } : {}), ...(values.specimens ? { specimens: values.specimens } : {}), ...(values.key ? { keys: values.key } : {}), ...(values.abilities ? { abilities: values.abilities } : {}) });
else {
  console.error(help(rawCommand));
  process.exitCode = 2;
}
