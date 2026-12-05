// Private calibration, fixture benchmark, triage UI, and stand-in server CLI (pnpm bench <cmd>).
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadAbility, REPO, RUNS } from '@dxts/core/personas.ts';
import type { PatienceOptions } from '@dxts/core/types.ts';
import { logTriage, readTriage, triagePrecision, type Verdict } from '@dxts/core/triage.ts';
import { defaultComplete } from '@dxts/core/runners/choose.ts';
import { budgeted } from '@dxts/core/runners/budget.ts';
import { FIXTURES_DIR, loadDesignFixtures, loadFixtureArchetypes, loadFixtures, loadFixtureSuite, VARIANTS } from '@dxts/core/fixtures.ts';
import { launchBrowser } from '@dxts/perceive/browser/session.ts';
import { serve } from '@dxts/perceive/browser/serve.ts';
import { whatIf } from '@dxts/perceive/audit/whatif.ts';
import { driveFirstClick, type FirstClickRun } from '@dxts/perceive/first-click.ts';
import { comparePair, driveReview, ReviewStore, type ReviewRun } from '@dxts/peeper';
import { RunStore, type Finding, type PersonaRunRecord, type SuccessFlag, reviewQueue } from '@dxts/homunc';
import { auditFixture } from './fixtures/audit-fixtures.ts';
import { pairedFriction, PAIRED_MARGIN, runFixtures, scoreFixtures } from './fixtures/fixtures-run.ts';
import { axeCheck } from './calibrate/axe.ts';
import { boumaSweep, BOUMA_VALUES, saccadeSteps } from './calibrate/bouma.ts';
import { applyMutation, calibrateMutations } from './calibrate/mutations.ts';
import { noticingSweep } from './calibrate/noticing.ts';
import { gate as rescoreGate, variations as rescoreVariations, type Profile as RescoreProfile } from './calibrate/rescore.ts';
import { fixtureRows, grid, header, reportMarkdown, type AttentionResults, type MutationResults } from './triage/header.ts';
import { serveTriage } from './triage/triage-ui.ts';
import { fakeOllama } from './fake-ollama.ts';
import { runRealAgent } from './real-agent.ts';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    draws: { type: 'string', default: '1000' },
    seeds: { type: 'string' },
    'first-seed': { type: 'string', default: '0' },
    ability: { type: 'string', default: 'marguerite' },
    abilities: { type: 'string' },
    fixture: { type: 'string' },
    variant: { type: 'string' },
    'max-calls': { type: 'string' },
    recovery: { type: 'boolean', default: false },
    persist: { type: 'boolean', default: false },
    'expectation-damage': { type: 'string' },
    ui: { type: 'boolean', default: false },
    port: { type: 'string' },
    note: { type: 'string' },
  },
});

const [cmd, sub] = positionals;
await mkdir(RUNS, { recursive: true });

if (cmd === 'fake-ollama') {
  const f = await fakeOllama({ port: Number(values.port ?? 11434) });
  console.log(`Fake Ollama on ${f.url}. Ctrl-C to stop.`);
  await new Promise(() => {});
} else if (cmd === 'triage' && values.ui) {
  const t = await serveTriage(REPO, Number(values.port ?? 4180));
  console.log(`Triage page: ${t.url} (Ctrl-C to stop)`);
} else if (cmd === 'triage') {
  const path = join(RUNS, 'triage.jsonl');
  if (sub && positionals[2]) {
    const e = await logTriage(path, { id: sub, kind: sub.startsWith('f-') ? 'finding' : 'run', verdict: positionals[2] as Verdict, ...(values.note ? { note: values.note } : {}) });
    console.log(`${e.id}: ${e.verdict}`);
  }
  const log = await readTriage(path);
  const p = triagePrecision(log);
  const flags = JSON.parse(await readFile(join(RUNS, 'success-flags.json'), 'utf8').catch(() => '[]')) as SuccessFlag[];
  const findings = JSON.parse(await readFile(join(RUNS, 'findings.json'), 'utf8').catch(() => '[]')) as Finding[];
  console.log(`Triage precision: ${p.reviewed ? `${p.real} of ${p.reviewed} real` : 'none triaged yet'}. Open findings: ${findings.filter((f) => !log.has(f.id)).length}. Queue: ${reviewQueue(flags, new Set(log.keys())).length}.`);
} else if (cmd === 'audit-fixtures') {
  const suite = await loadFixtureSuite();
  const [archetype] = await loadFixtureArchetypes();
  const fixtures = await loadFixtures();
  const abilities = await Promise.all([...suite.abilities, 'baseline'].map((id) => loadAbility(id)));
  const server = await serve(REPO), browser = await launchBrowser({ bundled: true });
  try {
    for (const f of fixtures) for (const v of VARIANTS) for (const a of abilities) {
      if (a.senses.vision === 'screenReader') continue;
      const r = await auditFixture(browser, server.url, f, v, a, archetype!, suite.jargon, Number(values.draws));
      console.log(`${f.id} · ${v} · ${a.id}: noticed ${r.keys[0]?.noticedFirstGlance}/${r.keys[0]?.draws}`);
    }
  } finally { await browser.close(); await server.close(); }
} else if (cmd === 'whatif-fixtures') {
  const server = await serve(REPO), browser = await launchBrowser({ bundled: true });
  try {
    const [archetype] = await loadFixtureArchetypes();
    const jargon = (await loadFixtureSuite()).jargon;
    const ability = await loadAbility(values.ability!);
    for (const f of await loadFixtures()) {
      const r = await whatIf({ browser, url: `${server.url}/fixtures/${f.id}/broken.html`, ability, archetype: archetype!, jargon, selector: f.task.keyElements![0]!, seed: `whatif/${f.id}/${values.ability}` });
      console.log(`${f.id} (${values.ability}): top gain ${r.outcomes[1]?.gain ?? 0}`);
    }
  } finally { await browser.close(); await server.close(); }
} else if (cmd === 'fixtures') {
  const suite = await loadFixtureSuite();
  const abilities = values.abilities ? values.abilities.split(',') : [...suite.abilities, 'baseline'];
  const variants = values.variant ? [values.variant as (typeof VARIANTS)[number]] : VARIANTS;
  const store = new RunStore(REPO);
  const complete = budgeted(defaultComplete(), Number(values['max-calls'] ?? 120));
  const patience: PatienceOptions | undefined = values.recovery || values.persist || values['expectation-damage']
    ? { ...(values.recovery ? { recovery: true } : {}), ...(values.persist ? { persist: true } : {}), ...(values['expectation-damage'] ? { expectationDamage: values['expectation-damage'] as 'turn' | 'page' | 'clicks' } : {}) }
    : undefined;
  try {
    const result = await runFixtures({ store, complete, abilities, fixtureProfiles: !values.abilities, seeds: Number(values.seeds ?? 3), firstSeed: Number(values['first-seed']), ...(patience ? { patience } : {}), ...(values.fixture ? { only: values.fixture } : {}), variants });
    const score = scoreFixtures(result.rows);
    console.log(`Recall: ${JSON.stringify(score.recall)}, false-alarm: ${score.falseAlarmRate}`);
    if (patience?.persist) console.log(`Paired friction (${PAIRED_MARGIN}x): ${pairedFriction(result.rows).filter((p) => p.caught).length} caught`);
  } finally { await store.close(); }
} else if (cmd === 'calibrate' && sub === 'axe') {
  const server = await serve(REPO), browser = await launchBrowser({ bundled: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    for (const dir of ['shared', ...(await loadFixtures()).map((f) => f.id)]) {
      for (const f of (await readdir(join(FIXTURES_DIR, dir))).filter((x) => x.endsWith('.html'))) {
        const page = await context.newPage();
        await page.goto(`${server.url}/fixtures/${dir}/${f}`);
        await axeCheck(page);
        await page.close();
      }
    }
  } finally { await browser.close(); await server.close(); }
} else if (cmd === 'calibrate' && sub === 'mutations') {
  const server = await serve(REPO), browser = await launchBrowser({ bundled: true });
  try {
    const [archetype] = await loadFixtureArchetypes();
    const jargon = (await loadFixtureSuite()).jargon;
    const fixtures = await loadFixtures();
    const marguerite = await loadAbility('marguerite');
    const r = await calibrateMutations({ fixtures: ['perception', 'position', 'comprehension'], audit: async (id, variant, seed, mutate) => {
      const f = fixtures.find((x) => x.id === id)!;
      const k = (await auditFixture(browser, server.url, f, variant, marguerite, archetype!, jargon, 1000, { seed,
        ...(mutate ? { mutate: (c) => applyMutation(c, mutate, f.task.keyElements![0]!, { jargon: jargon[0]! }) } : {}) })).keys[0]!;
      return { noticedFirstGlance: k.noticedFirstGlance, noticedWithin3s: k.noticedWithin3s, readWithin3s: k.readWithin3s, draws: k.draws };
    } });
    console.log(`Mutations caught: ${r.mutations.filter((m) => m.caught).length}/${r.mutations.length}`);
  } finally { await browser.close(); await server.close(); }
} else if (cmd === 'calibrate' && sub === 'bouma') {
  const server = await serve(REPO), browser = await launchBrowser({ bundled: true });
  try {
    const [archetype] = await loadFixtureArchetypes();
    const fixtures = (await loadFixtures()).filter((f) => f.id !== 'input-lost');
    const abilities = [await loadAbility('marguerite'), await loadAbility('typical')];
    const sweep = await boumaSweep({ browser, baseUrl: server.url, fixtures, abilities, archetype: archetype!, jargon: (await loadFixtureSuite()).jargon, draws: Number(values.draws) });
    for (const b of BOUMA_VALUES) await saccadeSteps({ browser, ability: abilities[0]!, b });
    console.log(`Bouma flips: ${sweep.flips.length}`);
  } finally { await browser.close(); await server.close(); }
} else if (cmd === 'calibrate' && sub === 'noticing') {
  const server = await serve(REPO), browser = await launchBrowser({ bundled: true });
  try {
    const [archetype] = await loadFixtureArchetypes();
    const sweep = await noticingSweep({ browser, baseUrl: server.url, fixtures: await loadFixtures(), abilities: [await loadAbility('marguerite'), await loadAbility('typical'), await loadAbility('baseline')], archetype: archetype!, jargon: (await loadFixtureSuite()).jargon, draws: 300 });
    console.log(`Noticing flips: ${sweep.flips.length}`);
  } finally { await browser.close(); await server.close(); }
} else if (cmd === 'calibrate' && sub === 'rescore') {
  const runs: PersonaRunRecord[] = [];
  for (const f of (await readdir(RUNS)).filter((x) => /^persona-.*\.json$/.test(x))) {
    const r = JSON.parse(await readFile(join(RUNS, f), 'utf8')) as PersonaRunRecord;
    if (r.summary?.persist && r.ability === values.ability) runs.push(r);
  }
  const ability = await loadAbility(values.ability!);
  const [archetype] = await loadFixtureArchetypes();
  const p: RescoreProfile = { patience: ability.stats.patience, secondsPerPatience: ability.attention.secondsPerPatience, errorMultiplier: ability.temperament.errorMultiplier, timePressure: archetype!.timePressure };
  console.log(`Rescored ${rescoreVariations(p).map(([n, c]) => [n, rescoreGate(runs, c, p).length]).length} variations.`);
} else if (cmd === 'report') {
  const files = await readdir(RUNS);
  const records: PersonaRunRecord[] = [];
  for (const f of files.filter((x) => /^persona-.*\.json$/.test(x))) records.push(JSON.parse(await readFile(join(RUNS, f), 'utf8')));
  const mutations = files.includes('calibration-mutations.json') ? JSON.parse(await readFile(join(RUNS, 'calibration-mutations.json'), 'utf8')) as MutationResults : undefined;
  const attention = files.includes('calibration-attention.json') ? JSON.parse(await readFile(join(RUNS, 'calibration-attention.json'), 'utf8')) as AttentionResults : undefined;
  const triage = triagePrecision(await readTriage(join(RUNS, 'triage.jsonl')));
  console.log(reportMarkdown(header({ rows: fixtureRows(records), ...(mutations ? { mutations } : {}), ...(attention ? { attention } : {}), triage }), grid(records)));
} else if (cmd === 'realagent') {
  for (const f of await loadFixtures()) {
    const r = await runRealAgent({ repo: REPO, startPath: `/fixtures/${f.id}/broken.html`, prompt: f.task.prompt, success: new RegExp((f.task.success as { matches: string }).matches), maxTurns: 20 });
    console.log(`${f.id}: ${r.outcome}`);
  }
} else if (cmd === 'live' && sub) {
  const store = new ReviewStore(REPO);
  const complete = budgeted(defaultComplete(), Number(values['max-calls'] ?? 60));
  try {
    if (sub === 'review') {
      for (const d of await loadDesignFixtures()) {
        const run = await store.startReview({ url: `/fixtures/design/${d.id}/broken.html` });
        await driveReview(store, run.id, complete);
        console.log(`${d.id}: ${(store.getRun(run.id) as ReviewRun).result?.accepted.length} notes`);
      }
    } else if (sub === 'compare') {
      for (const d of await loadDesignFixtures()) {
        const r = await comparePair(store, `/fixtures/design/${d.id}/fixed.html`, `/fixtures/design/${d.id}/broken.html`, complete);
        console.log(`${d.id}: ${r.overall}`);
      }
    } else if (sub === 'first-click') {
      for (const f of await loadFixtures()) {
        const run = await store.startFirstClick({ url: `/fixtures/${f.id}/fixed.html`, ability: values.ability!, goal: f.task.prompt, keySelectors: f.task.keyElements ?? [] });
        await driveFirstClick(store, run.id, complete);
        console.log(`${f.id}: ${(store.get(run.id) as FirstClickRun).result?.outcome}`);
      }
    }
  } finally { await store.close(); }
} else {
  console.log('Usage: pnpm bench <audit-fixtures | whatif-fixtures | fixtures | calibrate <axe|mutations|bouma|noticing|rescore> | report | realagent | live <review|compare|first-click> | triage [--ui] | fake-ollama>');
}
