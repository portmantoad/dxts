// The Bouma factor checks. Neither check changes b; they show whether 0.20 matters.
// 1. Sensitivity sweep: the Audit at several b on every fixture twin.
// 2. Reading saccades: readers step 7 to 9 characters (Rayner 1998).
import type { Browser } from 'playwright';
import { legibleRadiusDeg, withLegibility } from '@dxts/perceive/attention/legibility.ts';
import { eccentricityDeg, sizeDeg, viewingOf, type Viewing } from '@dxts/perceive/attention/visual-field.ts';
import { auditFixture } from '../fixtures/audit-fixtures.ts';
import { contextFor } from '@dxts/perceive/browser/session.ts';
import { extractPage } from '@dxts/perceive/perceive/extract.ts';
import { VARIANTS, type Fixture } from '@dxts/core/fixtures.ts';
import type { AbilityProfile, Archetype } from '@dxts/core/types.ts';
import { MAJOR_NOTICED } from '@dxts/perceive/audit/audit.ts';

export const BOUMA_VALUES = [0.2, 0.24, 0.3];

export interface SweepRow { b: number; fixture: string; variant: string; ability: string; noticedFirstGlance: number; noticedWithin3s: number; readWithin3s: number; draws: number }

export async function boumaSweep(o: { browser: Browser; baseUrl: string; fixtures: Fixture[]; abilities: AbilityProfile[]; archetype: Archetype; jargon: string[]; draws?: number }): Promise<{ rows: SweepRow[]; flips: string[] }> {
  const rows: SweepRow[] = [];
  for (const b of BOUMA_VALUES) {
    await withLegibility({ bouma: b }, async () => {
      for (const f of o.fixtures) for (const variant of VARIANTS) for (const a of o.abilities) {
        const k = (await auditFixture(o.browser, o.baseUrl, f, variant, a, o.archetype, o.jargon, o.draws ?? 1000, { seed: `bouma/${f.id}/${variant}/${a.id}` })).keys[0]!;
        rows.push({ b, fixture: f.id, variant, ability: a.id, noticedFirstGlance: k.noticedFirstGlance, noticedWithin3s: k.noticedWithin3s, readWithin3s: k.readWithin3s, draws: k.draws });
      }
    });
  }
  const flips: string[] = [];
  const at = (b: number, f: string, v: string, a: string) => rows.find((r) => r.b === b && r.fixture === f && r.variant === v && r.ability === a)!;
  for (const f of o.fixtures) for (const a of o.abilities) {
    const order = BOUMA_VALUES.map((b) => at(b, f.id, 'broken', a.id).readWithin3s <= at(b, f.id, 'fixed', a.id).readWithin3s);
    if (new Set(order).size > 1) flips.push(`${f.id}, ${a.id}: broken reads within 3 s ${order.map((x, i) => `${x ? 'at most' : 'more than'} fixed at b = ${BOUMA_VALUES[i]}`).join('; ')}`);
    for (const v of VARIANTS) {
      const major = BOUMA_VALUES.map((b) => at(b, f.id, v, a.id).noticedFirstGlance < MAJOR_NOTICED * (at(b, f.id, v, a.id).draws / 1000));
      if (new Set(major).size > 1) flips.push(`${f.id} ${v}, ${a.id}: noticed in the first glance ${BOUMA_VALUES.map((b) => `${at(b, f.id, v, a.id).noticedFirstGlance} at b = ${b}`).join(', ')}, crossing the major line`);
    }
  }
  return { rows, flips };
}

const PROSE = 'When the evening light came through the kitchen window she would sit at the table with a cup of tea and read the letters that had arrived during the day, slowly, one after another, until the light was gone and the garden outside was only a shape against the sky. ';

export async function saccadeSteps(o: { browser: Browser; ability: AbilityProfile; b: number }): Promise<{ b: number; meanChars: number; steps: number }> {
  const context = await contextFor(o.browser, o.ability);
  try {
    const page = await context.newPage();
    await page.setContent(`<p style="font: 16px/1.5 Arial, sans-serif; width: 600px; margin: 40px">${PROSE.repeat(3)}</p>`);
    const el = (await extractPage(page)).elements.find((e) => e.kind === 'text')!;
    const viewing: Viewing = viewingOf(o.ability);
    const capDeg = sizeDeg(el.font.capHeightPx, viewing);
    const lines = new Map<number, typeof el.words>();
    for (const w of el.words) { const y = Math.round(w.box.y); lines.set(y, [...(lines.get(y) ?? []), w]); }
    return await withLegibility({ bouma: o.b }, async () => {
      const steps: number[] = [];
      for (const words of lines.values()) {
        if (words.length < 6) continue;
        const charX = (w: (typeof words)[number]) => ({ x: w.box.x, per: w.box.width / Math.max(1, w.text.length) });
        let i = 0;
        let fix = { x: words[0]!.box.x + words[0]!.box.width / 2, y: words[0]!.box.y + words[0]!.box.height / 2 };
        while (true) {
          // The first word to the right of the fixation that isn't legible from it.
          const next = words.findIndex((w, j) => j > i && eccentricityDeg(w.box.x + w.box.width / 2 - fix.x, 0, viewing) >
            legibleRadiusDeg({ spacingDeg: sizeDeg(charX(w).per, viewing), capHeightDeg: capDeg }, o.ability.senses.acuity));
          if (next < 0) break;
          const to = { x: words[next]!.box.x + words[next]!.box.width / 2, y: fix.y };
          steps.push((to.x - fix.x) / charX(words[next]!).per);
          fix = to; i = next;
        }
      }
      return { b: o.b, meanChars: Number((steps.reduce((a, c) => a + c, 0) / Math.max(1, steps.length)).toFixed(1)), steps: steps.length };
    });
  } finally { await context.close(); }
}
