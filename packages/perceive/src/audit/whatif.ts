// The what-if Audit: for a key element, try single changes in the live page and re-run the Audit for each, then the
// best pair.
// Ranks fixes by measured effect in the harness's own model; it never chooses the design.
import type { Browser, Page } from 'playwright';
import type { AbilityProfile, Archetype } from '@dxts/core/types.ts';
import { contextFor, openSettled } from '../browser/session.ts';
import { parseColor } from '@dxts/core/contrast.ts';
import { extractPage, type PageExtract } from '../perceive/extract.ts';
import { nearestPassingColour, toHex } from '@dxts/core/targets.ts';
import { audit, type KeyAudit } from './audit.ts';
import { resolveSelectors } from './resolve.ts';

export type ChangeId = 'bigger' | 'contrast' | 'filled' | 'move' | 'plain-label';

export interface WhatIfOutcome {
  change: ChangeId | 'baseline' | `${ChangeId}+${ChangeId}`;
  label: string;
  noticedFirstGlance: number;
  readWithin3s: number;
  comprehension: string;
  understood: number;
  gain: number;
}

export interface WhatIfResult {
  url: string;
  selector: string;
  ability: string;
  draws: number;
  outcomes: WhatIfOutcome[];
  best: WhatIfOutcome;
}

interface Change {
  id: ChangeId; label: string; dom: boolean;
  touches: string[];               // a pair never combines two changes that touch the same one
  apply?: (page: Page, selector: string, before: PageExtract) => Promise<void>;
}

const CHANGES: Change[] = [
  {
    id: 'bigger', label: 'text to at least 16 px', dom: true, touches: ['font-size'],
    apply: async (page, selector, before) => {
      const el = before.elements.find((e) => e.selector === selector)!;
      const size = el.font.sizePx >= 16 ? Math.round(el.font.sizePx * 1.25) : 16;
      await page.$eval(selector, (n, px) => { (n as HTMLElement).style.fontSize = `${px}px`; }, size);
    },
  },
  {
    id: 'contrast', label: 'contrast to 4.5:1, same hue', dom: true, touches: ['color'],
    apply: async (page, selector, before) => {
      const el = before.elements.find((e) => e.selector === selector)!;
      const target = nearestPassingColour(parseColor(el.color).rgb, parseColor(el.background).rgb, 4.5);
      if (target) await page.$eval(selector, (n, c) => { (n as HTMLElement).style.color = c; }, toHex(target));
    },
  },
  {
    id: 'filled', label: 'styled as a filled button', dom: true, touches: ['background', 'color'],
    apply: async (page, selector) => {
      await page.$eval(selector, (n) => {
        Object.assign((n as HTMLElement).style, { background: '#1a5fb4', color: '#ffffff', padding: '10px 18px', borderRadius: '6px',
          display: 'inline-block', textDecoration: 'none', fontWeight: '700' });
      });
    },
  },
  {
    id: 'move', label: 'moved to just under the main heading', dom: true, touches: ['position'],
    apply: async (page, selector) => {
      await page.$eval(selector, (n) => {
        const heading = document.querySelector('main h1') ?? document.querySelector('h1');
        if (!heading) return;
        const p = document.createElement('p');
        heading.after(p);
        p.appendChild(n);
      });
    },
  },
  { id: 'plain-label', label: 'label in words the persona knows (nothing to understand)', dom: false, touches: ['words'] },
];

export interface WhatIfInput {
  browser: Browser;
  url: string;
  ability: AbilityProfile;
  archetype: Archetype;
  jargon: string[];
  selector: string;
  seed: string;
  draws?: number;
}

function withKey(extract: PageExtract, key: string, selector: string): PageExtract {
  return { ...extract, elements: extract.elements.map((e) => (e.selector === key ? { ...e, selector } : e)) };
}

function comprehensionText(k: KeyAudit): string {
  if (!k.comprehension.length) return 'nothing to understand';
  const hardest = k.comprehension.reduce((a, b) => (b.chance < a.chance ? b : a));
  return `"${hardest.term}": ${Math.round(hardest.chance * 100)} % chance to understand`;
}

export async function whatIf(input: WhatIfInput): Promise<WhatIfResult> {
  const draws = input.draws ?? 1000;
  const measure = async (changes: Change[], jargon = input.jargon, archetype = input.archetype): Promise<KeyAudit> => {
    const context = await contextFor(input.browser, input.ability);
    try {
      const page = await context.newPage();
      await openSettled(page, input.url);
      const before = await extractPage(page);
      const [key] = await resolveSelectors(page, before, [input.selector]);
      for (const c of changes) if (c.apply) await c.apply(page, input.selector, before.elements.some((e) => e.selector === key) ? withKey(before, key!, input.selector) : before);
      const extract = await extractPage(page);
      const [after] = await resolveSelectors(page, extract, [input.selector]);
      return audit({ page: extract, ability: input.ability, archetype, jargon, keySelectors: [after!],
        seed: input.seed, draws }).keys[0]!;
    } finally { await context.close(); }
  };
  const understood = (k: KeyAudit) => Math.round(k.noticedFirstGlance * k.comprehension.reduce((p, c) => p * c.chance, 1));
  const outcome = (change: WhatIfOutcome['change'], label: string, k: KeyAudit, base?: KeyAudit): WhatIfOutcome => ({
    change, label, noticedFirstGlance: k.noticedFirstGlance, readWithin3s: k.readWithin3s, comprehension: comprehensionText(k),
    understood: understood(k), gain: base ? understood(k) - understood(base) : 0,
  });

  const base = await measure([]);
  if (!base.found) throw new Error(`${input.selector} is not on ${input.url}`);
  const singles: { change: Change; result: WhatIfOutcome }[] = [];
  for (const change of CHANGES) {
    if (change.id === 'plain-label') {
      if (!base.comprehension.length) continue;
      const terms = base.comprehension.map((c) => c.term.toLowerCase());
      const archetype = { ...input.archetype, knowledge: { ...input.archetype.knowledge,
        familiar: [...input.archetype.knowledge.familiar, ...terms],
        unfamiliar: input.archetype.knowledge.unfamiliar.filter((u) => !terms.includes(u.toLowerCase())) } };
      const k = await measure([], input.jargon.filter((j) => !terms.includes(j.toLowerCase())), archetype);
      singles.push({ change, result: outcome(change.id, change.label, k, base) });
      continue;
    }
    singles.push({ change, result: outcome(change.id, change.label, await measure([change]), base) });
  }
  const rank = (a: WhatIfOutcome, b: WhatIfOutcome) => b.gain - a.gain || b.readWithin3s - a.readWithin3s;
  const domSingles = singles.filter((s) => s.change.dom).sort((a, b) => rank(a.result, b.result));
  const outcomes = [outcome('baseline', 'as it is', base)];
  const ranked = [...singles].sort((a, b) => rank(a.result, b.result)).map((s) => s.result);
  outcomes.push(...ranked);
  const first = domSingles[0]?.change;
  const second = first && domSingles.slice(1).find((s) => s.change.touches.every((t) => !first.touches.includes(t)))?.change;
  if (first && second) {
    const [a, b] = [first, second];
    const k = await measure([a, b]);
    outcomes.push(outcome(`${a.id}+${b.id}`, `${a.label}, and ${b.label}`, k, base));
  }
  const best = [...outcomes.slice(1)].sort(rank)[0] ?? outcomes[0]!;
  return { url: input.url, selector: input.selector, ability: input.ability.id, draws, outcomes, best };
}
