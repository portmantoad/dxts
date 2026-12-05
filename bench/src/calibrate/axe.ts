// The axe-core cross-check; accessible-name failures are listed as well.
// Contrast must agree with homunculus's own measurement to within 0.1; a disagreement is a harness bug.
import { AxeBuilder } from '@axe-core/playwright';
import type { Page } from 'playwright';
import { resolveSelectors } from '@dxts/perceive/audit/resolve.ts';
import { contrastRatio, parseColor } from '@dxts/core/contrast.ts';
import { extractPage } from '@dxts/perceive/perceive/extract.ts';

export const CONTRAST_TOLERANCE = 0.1;
const NAME_RULES = ['button-name', 'link-name', 'select-name', 'label', 'image-alt', 'input-button-name'];

export interface ContrastPair { selector: string; text: string; axe: number; ours: number | null; agree: boolean }
export interface AxeCheck {
  url: string;
  contrast: ContrastPair[];
  names: { rule: string; selector: string; html: string }[];
  undetermined: number;            // images, overlap: not compared
}

export async function axeCheck(page: Page): Promise<AxeCheck> {
  const results = await new AxeBuilder({ page }).withRules(['color-contrast', ...NAME_RULES]).analyze();
  const extract = await extractPage(page);
  const contrast: ContrastPair[] = [];
  for (const group of [results.passes, results.violations]) {
    for (const rule of group.filter((r) => r.id === 'color-contrast')) {
      for (const node of rule.nodes) {
        const ratio = (node.any[0]?.data as { contrastRatio?: number } | undefined)?.contrastRatio;
        const selector = String(node.target.at(-1));
        if (typeof ratio !== 'number' || ratio <= 0) continue;
        const [resolved] = await resolveSelectors(page, extract, [selector]);
        const el = extract.elements.find((e) => e.selector === resolved);
        const ours = el ? Number(contrastRatio(parseColor(el.color).rgb, parseColor(el.background).rgb).toFixed(2)) : null;
        contrast.push({ selector, text: el?.text ?? '', axe: ratio, ours, agree: ours !== null && Math.abs(ours - ratio) <= CONTRAST_TOLERANCE });
      }
    }
  }
  const names = results.violations.filter((r) => NAME_RULES.includes(r.id))
    .flatMap((r) => r.nodes.map((n) => ({ rule: r.id, selector: String(n.target.at(-1)), html: n.html.slice(0, 120) })));
  const undetermined = results.incomplete.filter((r) => r.id === 'color-contrast').reduce((n, r) => n + r.nodes.length, 0);
  return { url: page.url(), contrast, names, undetermined };
}
