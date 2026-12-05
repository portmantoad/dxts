import type { Browser, BrowserContext } from 'playwright';
import type { AbilityProfile, Archetype } from '@dxts/core/types.ts';
import { contextFor } from '@dxts/perceive/browser/session.ts';
import { extractPage } from '@dxts/perceive/perceive/extract.ts';
import { taskFor, type Fixture, type Variant } from '@dxts/core/fixtures.ts';
import { audit, type AuditResult } from '@dxts/perceive/audit/audit.ts';
import { resolveSelectors } from '@dxts/perceive/audit/resolve.ts';
import { GoalScent, scentText } from '@dxts/perceive/scent/scent.ts';
import { scentLint } from '@dxts/perceive/scent/lint.ts';

export async function auditFixture(browser: Browser, baseUrl: string, fixture: Fixture, variant: Variant,
  ability: AbilityProfile, archetype: Archetype, jargon: string[], draws = 1000,
  opts: { mutate?: (context: BrowserContext) => Promise<unknown>; seed?: string } = {}): Promise<AuditResult> {
  const context = await contextFor(browser, ability);
  try {
    await opts.mutate?.(context);
    const page = await context.newPage();
    await page.goto(taskFor(fixture, variant, baseUrl).startUrl);
    const extract = await extractPage(page);
    const result = audit({ page: extract, ability, archetype, jargon, keySelectors: fixture.task.keyElements ?? [],
      seed: opts.seed ?? `fixtures/${fixture.id}/${variant}/${ability.id}`, draws });
    const path = await resolveSelectors(page, extract, fixture.task.keyElements ?? []);
    if (path.length) result.scent = await scentLint(extract, new GoalScent(scentText(fixture.task)), path[0]!, path);
    return result;
  } finally {
    await context.close();
  }
}
