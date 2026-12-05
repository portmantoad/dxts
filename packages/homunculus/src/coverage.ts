import type { Importance } from '@dxts/core/types.ts';
export type { Importance };
// Coverage: each feature's path walked as a chain of first clicks.
// Findability is the steps' chances multiplied. A first-click run starts fresh, so step i replays steps 1 to i-1 as a
// patch.
import { readFile } from 'node:fs/promises';
import type { Browser, Page } from 'playwright';
import { parse } from 'yaml';
import { contextFor, seedStorage } from '@dxts/perceive/browser/session.ts';
import { hitAreaInPage } from './director/persona-run.ts';
import { expandEnv } from './goals-run.ts';
import { loadAbility } from '@dxts/core/personas.ts';
import { decideFirstClick, type Decide, type FirstClickSpread } from './runners/decision.ts';
import { drivePersona } from './runners/direct.ts';
import type { Complete } from '@dxts/core/runners/complete.ts';
import type { FirstClickRun, RunStore } from './runners/runs.ts';

export interface FeatureStep { label: string; selector?: string }
export interface FeatureSetup { localStorage?: Record<string, string> }
// Other ways to the same feature; the best one counts.
export interface Feature { id: string; where: string; want: string; path: (string | FeatureStep)[]; paths?: (string | FeatureStep)[][]; needs: string; 'first-visit'?: boolean; setup?: FeatureSetup }
export interface FeatureFile { app: string; start: string; prepare?: string; setup?: FeatureSetup; features: Feature[] }

export async function loadFeatures(file: string): Promise<FeatureFile> {
  const f = expandEnv(parse(await readFile(file, 'utf8')), file) as FeatureFile;
  for (const x of f.features) if (!x.id || !x.want || !x.path?.length) throw new Error(`${file}: feature ${x.id ?? '?'} needs an id, a want and a path`);
  return f;
}
const stepOf = (s: string | FeatureStep): FeatureStep => (typeof s === 'string' ? { label: s } : s);

// Runs in the page; self-contained. By selector if given, else the visible control whose name is the label, then starts
// with it, then holds it.
export function findStepInPage(step: FeatureStep): Element | null {
  const visible = (e: Element) => e.checkVisibility() && e.getBoundingClientRect().width > 0;
  if (step.selector) { const e = document.querySelector(step.selector); return e && visible(e) ? e : null; }
  const want = step.label.replace(/\s+/g, ' ').trim().toLowerCase();
  const cands = [...document.querySelectorAll('button, a, input, select, textarea, summary, label, [role=button], [role=tab], [role=link], '
    + '[role=checkbox], [role=switch], [role=slider], [role=menuitem], [role=option]')].filter(visible);
  const name = (e: Element) => (e.getAttribute('aria-label') ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent
    ?? e.getAttribute('placeholder') ?? '').replace(/\s+/g, ' ').trim().toLowerCase() || (e.getAttribute('placeholder') ?? '').toLowerCase();
  // Holding it only when the name isn't much longer: a summary that lists the label among others isn't the control.
  return cands.find((e) => name(e) === want) ?? cands.find((e) => name(e).startsWith(want))
    ?? cands.find((e) => name(e).includes(want) && name(e).length <= want.length * 3) ?? null;
}

// Scrolls to an off-screen control because a first-click glance can't scroll; firstScreen records that cost.
export function replayPatch(prepare: string | undefined, steps: FeatureStep[], current?: FeatureStep): string {
  return `(async () => { globalThis.__name ??= (f) => f; ${prepare ?? ''}
  const find = ${findStepInPage.toString()};
  for (const step of ${JSON.stringify(steps)}) { await new Promise((r) => setTimeout(r, 400)); const e = find(step); if (!e) throw new Error('no control for ' + step.label); e.click(); }
  await new Promise((r) => setTimeout(r, 700));
  ${current ? `const t = find(${JSON.stringify(current)}); if (t) { const r = t.getBoundingClientRect(), h = (window.visualViewport || window).height || innerHeight;
    if (r.top < 0 || r.bottom > h) { t.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 400)); } }` : ''} })()`;
}

export interface StepResult {
  label: string; p: number;            // the persona's chance of choosing this step's control on this screen
  instead?: string;
  firstScreen: boolean;
  named: boolean;
  tap?: number;                        // on a touchscreen, the smaller side of the area that takes a tap (CSS px)
  // An icon with no words shows only as "a link", so the step isn't judged and its chance is left out.
  iconOnly?: true;
}
export interface CoverageRow { feature: string; where: string; needs: string; ability: string; found: number; steps: StepResult[]; broken?: string;
  unjudged?: true }

async function settle(page: Page, ms = 700): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(ms);
}

export async function walkFeature(o: Parameters<typeof walkPath>[0]): Promise<CoverageRow & { alternatives?: { path: string[]; found: number; unjudged?: boolean }[] }> {
  const paths = [o.feature.path, ...(o.feature.paths ?? [])];
  if (paths.length === 1) return walkPath(o);
  const rows = [];
  for (const path of paths) rows.push(await walkPath({ ...o, feature: { ...o.feature, path } }));
  const judged = rows.filter((r) => !r.unjudged);
  const best = (judged.length ? judged : rows).reduce((a, b) => (b.found > a.found ? b : a));
  return { ...best, alternatives: rows.map((r) => ({ path: r.steps.map((x) => x.label), found: r.found, ...(r.unjudged ? { unjudged: true } : {}) })) };
}

async function walkPath(o: {
  browser: Browser; store: RunStore; baseUrl: string; file: FeatureFile; feature: Feature; ability: string; archetype: string; seeds: number;
  decide?: Decide; complete?: Complete; log?: (s: string) => void;
  // tries: picks a person gets at a step (a wrong click noticed, then another).
  tries?: number; lookBudgetSec?: number;
}): Promise<CoverageRow> {
  const ability = await loadAbility(o.ability);
  const touch = ability.senses.input === 'touch';
  const prepare = o.feature['first-visit'] ? undefined : o.file.prepare;
  const steps = o.feature.path.map(stepOf);
  const url = `${o.baseUrl}${o.file.start}`;
  const context = await contextFor(o.browser, ability);
  const storage = { ...o.file.setup?.localStorage, ...o.feature.setup?.localStorage };
  if (Object.keys(storage).length) await seedStorage(context, storage);
  const row: CoverageRow = { feature: o.feature.id, where: o.feature.where, needs: o.feature.needs, ability: o.ability, found: 1, steps: [] };
  try {
    const page = await context.newPage();
    await page.goto(url); await settle(page, 2000);
    await page.evaluate('globalThis.__name ??= (f) => f');
    if (prepare) { await page.evaluate(`(async () => { ${prepare} })()`); await settle(page); }
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]!;
      await page.evaluate('globalThis.__name ??= (f) => f');
      const target = await page.evaluateHandle(findStepInPage, step);
      const el = target.asElement();
      if (!el) { row.broken = `no control for "${step.label}" at step ${i + 1}`; row.found = 0; break; }
      await el.evaluate((e) => { document.querySelectorAll('[data-hx-target]').forEach((x) => x.removeAttribute('data-hx-target')); e.setAttribute('data-hx-target', ''); });
      // The model-free checks, before anything scrolls.
      const facts = await el.evaluate((e) => {
        const r = e.getBoundingClientRect(), v = window.visualViewport;
        const h = v?.height ?? innerHeight, w = v?.width ?? innerWidth;
        const name = (e.getAttribute('aria-label') ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? e.getAttribute('placeholder') ?? '').trim();
        const control = e instanceof HTMLLabelElement && e.control ? e.control : e;
        const iconOnly = !(control.textContent ?? '').trim() && !(control as HTMLInputElement).labels?.length && !!control.querySelector('svg, img, i, [class*=icon]')
          || (!(control.textContent ?? '').trim() && control.tagName === 'BUTTON' && !(control as HTMLInputElement).labels?.length);
        return { firstScreen: r.bottom > 0 && r.top < h && r.right > 0 && r.left < w, named: name.length > 0, ...(iconOnly ? { iconOnly: true as const } : {}) };
      });
      if (!facts.firstScreen) { await el.evaluate((e) => e.scrollIntoView({ block: 'center' })); await page.waitForTimeout(400); }
      const tap = touch ? await el.evaluate(hitAreaInPage).then((a) => (a ? Math.round(Math.min(a.width, a.height)) : 0)).catch(() => undefined) : undefined;
      let p = 0; const elsewhere = new Map<string, number>();
      for (let s = 0; s < o.seeds; s++) {
        const seed = `coverage/${o.feature.id}/${o.ability}/${i}/${s}`;
        const run = await o.store.startFirstClick({ url, ability: o.ability, goal: o.feature.want, keySelectors: [], archetype: o.archetype, seed,
          patch: replayPatch(prepare, steps.slice(0, i), step), ...(Object.keys(storage).length ? { localStorage: storage } : {}),
          ...(o.lookBudgetSec ? { lookBudgetSec: o.lookBudgetSec } : {}) });
        // Which of the persona's marks are this step's control: after the choice, since a closer look adds marks.
        const targetOf = async () => page.evaluate((sels) => {
          // A step named by its label means the control the label names: "Theme" is the drop-down beside it.
          const named = document.querySelector('[data-hx-target]');
          const t = named instanceof HTMLLabelElement && named.control ? named.control : named;
          return Object.fromEntries(Object.entries(sels).map(([k, sel]) => {
            const q = (() => { try { return document.querySelector(sel); } catch { return null; } })();
            const ok = !!t && !!q && (q === t || q === named || t.contains(q) || (/^(LABEL|BUTTON|A|SUMMARY)$/.test(q.tagName) && q.contains(t))
              || [...((t as HTMLInputElement).labels ?? [])].includes(q as HTMLLabelElement));
            if (ok) return [k, 'target'];
            const field = (e: Element | null) => !!e && (/^(INPUT|TEXTAREA|SELECT|SUMMARY)$/.test(e.tagName) || (e as HTMLElement).isContentEditable
              || /^(checkbox|radio|slider|switch|textbox|spinbutton|combobox|searchbox)$/.test(e.getAttribute('role') ?? ''));
            const acts = q?.closest('a[href], button, [role=button], [role=tab], [role=link], [role=menuitem], [onclick]');
            const stays = !q || field(q) || (q instanceof HTMLLabelElement && field(q.control)) || !!q.closest('label') && field(q.closest('label')!.control ?? null)
              || (!acts && !field(q));
            return [k, stays ? 'stays' : 'leaves'];
          }));
        }, Object.fromEntries(Object.entries(run.marks).map(([k, m]) => [k, m.selector])));
        if (o.decide) {
          const d = await decideFirstClick(o.store, run.id, o.decide, seed);
          const isTarget = await targetOf();
          // What ends the step: the target, a wrong control that leaves the screen, or giving up; typing, ticking and
          // looking keep the person here, choosing again. A second try follows a wrong one that leaves.
          const kind = (x: FirstClickSpread) => (x.mark === null ? (x.look ? 'stays' : 'leaves') : isTarget[x.mark] ?? 'leaves');
          const hit = d.spread.filter((x) => kind(x) === 'target').reduce((t, x) => t + x.p, 0);
          const out = d.spread.filter((x) => kind(x) === 'leaves').reduce((t, x) => t + x.p, 0);
          const ends = hit + out;
          let step = ends > 0 ? hit / ends : 0;
          if ((o.tries ?? 1) > 1 && ends > 0) step += d.spread.filter((x) => x.mark !== null && kind(x) === 'leaves').reduce((t, x) => t + (x.p / ends) * (hit / Math.max(1e-9, ends - x.p)), 0);
          p += Math.min(1, step) / o.seeds;
          for (const x of d.spread) {
            if (kind(x) === 'target') continue;
            else { const what = x.look ? `looking ${x.look}` : x.mark === null ? 'giving up' : x.text ? `"${x.text.slice(0, 40)}"` : `${(x.selector ?? '?').slice(-40)} (no text)`; elsewhere.set(what, (elsewhere.get(what) ?? 0) + x.p / o.seeds); }
          }
        } else {
          await drivePersona(o.store, run.id, o.complete!);
          const isTarget = await targetOf();
          const r = (o.store.get(run.id) as FirstClickRun).result;
          if (r?.mark !== undefined && isTarget[r.mark] === 'target') p += 1 / o.seeds;
          else { const what = r?.outcome === 'clicked' ? `"${(r.text ?? '').slice(0, 40)}"` : r?.outcome ?? 'nothing'; elsewhere.set(what, (elsewhere.get(what) ?? 0) + 1 / o.seeds); }
        }
      }
      const instead = [...elsewhere].sort((a, b) => b[1] - a[1])[0];
      row.steps.push({ label: step.label, p, ...(instead ? { instead: `${instead[0]} ${(instead[1] * 100).toFixed(0)} %` } : {}), ...facts, ...(tap !== undefined ? { tap } : {}) });
      if (!facts.iconOnly) row.found *= p;
      o.log?.(`  ${o.feature.id} ${o.ability} step ${i + 1} "${step.label}": ${(p * 100).toFixed(0)} %${instead ? `, else ${instead[0]}` : ''}`);
      await el.click({ timeout: 3000 }).catch(() => el.evaluate((e) => (e as HTMLElement).click()));
      await settle(page);
    }
  } finally { await context.close(); }
  if (!row.broken && row.steps.length && row.steps.every((x) => x.iconOnly)) { row.unjudged = true; row.found = 0; }
  return row;
}

export function coverageMarkdown(rows: CoverageRow[], abilities: string[]): string {
  const features = [...new Set(rows.map((r) => r.feature))];
  const cell = (r?: CoverageRow) => !r ? '' : r.broken ? `broken: ${r.broken}` : r.unjudged ? 'not judged (icons only)' : `${(r.found * 100).toFixed(0)} %${r.steps.some((s) => s.iconOnly) ? ' (an icon step not judged)' : ''}`;
  const L = [`| Feature | Steps | ${abilities.join(' | ')} | Weakest step |`, `|---|---|${abilities.map(() => '---').join('|')}|---|`];
  const order = features.map((f) => ({ f, min: Math.min(...rows.filter((r) => r.feature === f).map((r) => r.found)) })).sort((a, b) => a.min - b.min);
  for (const { f } of order) {
    const rs = rows.filter((r) => r.feature === f);
    const weakest = rs.flatMap((r) => r.steps.filter((s) => !s.iconOnly).map((s) => ({ ...s, ability: r.ability }))).sort((a, b) => a.p - b.p)[0];
    const flags = weakest ? [!weakest.firstScreen ? 'below the first screen' : '', !weakest.named ? 'no name' : '', weakest.tap !== undefined && weakest.tap < 44 ? `${weakest.tap} px to tap` : ''].filter(Boolean) : [];
    L.push(`| ${f} | ${rs[0]?.steps.length || '?'} | ${abilities.map((a) => cell(rs.find((r) => r.ability === a))).join(' | ')} | ${weakest ? `"${weakest.label}" for ${weakest.ability}: ${(weakest.p * 100).toFixed(0)} %${weakest.instead ? `, else ${weakest.instead}` : ''}${flags.length ? ` (${flags.join(', ')})` : ''}` : ''} |`);
  }
  return L.join('\n');
}

// Underemphasised: important and hard to find. Overemphasised: unimportant and easy to find, taking attention from the
// rest. Findability is the feature's lowest across profiles.
export function emphasis(rows: CoverageRow[], importance: Importance[], o: { important?: number; findable?: number } = {}) {
  const imp = o.important ?? 0.5, fin = o.findable ?? 0.5;
  const found = new Map<string, number>();
  for (const r of rows.filter((x) => !x.unjudged)) found.set(r.feature, Math.min(found.get(r.feature) ?? 1, r.found));
  const both = importance.filter((i) => found.has(i.feature)).map((i) => ({ ...i, found: found.get(i.feature)! }));
  return {
    under: both.filter((x) => x.importance >= imp && x.found < fin).sort((a, b) => (b.importance - b.found) - (a.importance - a.found)),
    // A set-once setting that matters needn't be in front of everyone every time.
    over: both.filter((x) => (x.use ?? x.importance) < imp && x.found >= fin).sort((a, b) => (b.found - (b.use ?? b.importance)) - (a.found - (a.use ?? a.importance))),
    all: both,
  };
}
