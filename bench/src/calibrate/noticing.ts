// The chance-of-noticing sweep. Changes no default: runs the Audit on every fixture twin with each line of the noticing
// table moved one step either way. A finding flips when a broken twin stops scoring below its fixed twin on noticing
// within 3 s, or a key element's first-glance chance of noticing crosses half the draws.
import type { Browser } from 'playwright';
import { audit } from '@dxts/perceive/audit/audit.ts';
import { contextFor } from '@dxts/perceive/browser/session.ts';
import { extractPage, type PageExtract } from '@dxts/perceive/perceive/extract.ts';
import { DETECTION, type DetectionTable } from '@dxts/perceive/perceive/perceive.ts';
import { taskFor, VARIANTS, type Fixture } from '@dxts/core/fixtures.ts';
import type { AbilityProfile, Archetype } from '@dxts/core/types.ts';
import { MAJOR_NOTICED } from '@dxts/perceive/audit/audit.ts';

// One step either way per line, about a third of its size.
export const NOTICING_STEPS: { key: keyof DetectionTable; values: number[] }[] = [
  { key: 'start', values: [75, 55] },
  { key: 'perDegree', values: [-1.5, -3.5] },
  { key: 'contrastAt25', values: [-20, -40] },
  { key: 'contrastFloor', values: [-35, -55] },
  { key: 'bottom', values: [0, -20] },
  { key: 'salienceSpan', values: [10, 30] },
  { key: 'perExtra', values: [0, -1] },
  { key: 'large', values: [5, 15] },
  { key: 'filled', values: [10, 20] },
];

export interface NoticingRow { variation: string; fixture: string; variant: string; ability: string; noticedFirstGlance: number; noticedWithin3s: number; draws: number }

export async function noticingSweep(o: { browser: Browser; baseUrl: string; fixtures: Fixture[]; abilities: AbilityProfile[]; archetype: Archetype; jargon: string[]; draws?: number }): Promise<{ rows: NoticingRow[]; flips: string[]; variations: string[] }> {
  const draws = o.draws ?? 300;
  const pages: { fixture: Fixture; variant: string; ability: AbilityProfile; page: PageExtract }[] = [];
  for (const fixture of o.fixtures) for (const variant of VARIANTS) for (const ability of o.abilities) {
    const context = await contextFor(o.browser, ability);
    try {
      const page = await context.newPage();
      await page.goto(taskFor(fixture, variant, o.baseUrl).startUrl);
      pages.push({ fixture, variant, ability, page: await extractPage(page) });
    } finally { await context.close(); }
  }
  const variations: [string, DetectionTable][] = [['default', { ...DETECTION }],
    ...NOTICING_STEPS.flatMap(({ key, values }) => values.map((v): [string, DetectionTable] => [`${String(key)} ${DETECTION[key]} → ${v}`, { ...DETECTION, [key]: v }]))];
  const rows: NoticingRow[] = [];
  for (const [variation, detection] of variations) {
    for (const p of pages) {
      const k = audit({ page: p.page, ability: p.ability, archetype: o.archetype, jargon: o.jargon, keySelectors: p.fixture.task.keyElements ?? [],
        seed: `noticing/${p.fixture.id}/${p.variant}/${p.ability.id}`, draws, detection }).keys[0]!;
      rows.push({ variation, fixture: p.fixture.id, variant: p.variant, ability: p.ability.id, noticedFirstGlance: k.noticedFirstGlance, noticedWithin3s: k.noticedWithin3s, draws: k.draws });
    }
  }
  const at = (x: string, f: string, v: string, a: string) => rows.find((r) => r.variation === x && r.fixture === f && r.variant === v && r.ability === a)!;
  const flips: string[] = [];
  for (const [x] of variations.slice(1)) for (const f of o.fixtures) for (const a of o.abilities) {
    const below = (y: string) => at(y, f.id, 'broken', a.id).noticedWithin3s < at(y, f.id, 'fixed', a.id).noticedWithin3s;
    if (below('default') !== below(x)) flips.push(`${x}: ${f.id}, ${a.id}: broken ${below(x) ? 'now' : 'no longer'} noticed less than fixed within 3 s`);
    for (const v of VARIANTS) {
      const major = (y: string) => at(y, f.id, v, a.id).noticedFirstGlance < MAJOR_NOTICED * (draws / 1000);
      if (major('default') !== major(x)) flips.push(`${x}: ${f.id} ${v}, ${a.id}: noticed in the first glance ${at('default', f.id, v, a.id).noticedFirstGlance} → ${at(x, f.id, v, a.id).noticedFirstGlance} of ${draws}, crossing the major line`);
    }
  }
  return { rows, flips, variations: variations.map(([x]) => x) };
}
