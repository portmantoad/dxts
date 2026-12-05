// Comparing candidate design systems: the same specimen screens and key control in each, judged by the lint and by the
// Audit.
// No model: per control and profile, how often it is noticed in the first glance and read within 3 s over seeded draws.
// Taste is left to a person.
import { join } from 'node:path';
import type { PageStore } from '@dxts/perceive/first-click.ts';
import { lintTokens, type TokenSet } from './tokens.ts';

export interface SystemScore {
  system: string;
  lintFirm: number; lintSoft: number;
  keys: { screen: string; selector: string; ability: string; noticedFirstGlance: number; readWithin3s: number; draws: number; readRadiusPx: number; fontPx: number; contrast: number; inFirstViewport: boolean }[];
}

export async function compareSystems(o: { store: Pick<PageStore, 'auditUrl'>; systems: TokenSet[]; specimensPath: string; keys: Record<string, string>; abilities: string[] }): Promise<SystemScore[]> {
  const out: SystemScore[] = [];
  for (const t of o.systems) {
    const lint = lintTokens(t);
    const score: SystemScore = { system: t.name, lintFirm: lint.filter((f) => f.strength === 'firm').length, lintSoft: lint.filter((f) => f.strength === 'soft').length, keys: [] };
    for (const [screen, selector] of Object.entries(o.keys)) for (const ability of o.abilities) {
      const r = await o.store.auditUrl(`/${join(o.specimensPath, t.name, `${screen}.html`)}`, ability, [selector]);
      const k = r.keys[0]!;
      score.keys.push({ screen, selector, ability, noticedFirstGlance: k.noticedFirstGlance, readWithin3s: k.readWithin3s, draws: k.draws, readRadiusPx: Math.round(k.readRadiusPx), fontPx: k.fontSizePx, contrast: Number(k.contrast.toFixed(1)), inFirstViewport: k.inFirstViewport });
    }
    out.push(score);
  }
  return out;
}

// Ranked: fewest firm lint findings, then most key controls read within 3 s.
export function rankSystems(scores: SystemScore[]): SystemScore[] {
  const read = (s: SystemScore) => s.keys.reduce((n, k) => n + k.readWithin3s / k.draws, 0) / Math.max(1, s.keys.length);
  return [...scores].sort((a, b) => a.lintFirm - b.lintFirm || read(b) - read(a));
}

export function compareMarkdown(scores: SystemScore[]): string {
  const ranked = rankSystems(scores);
  const pct = (n: number, d: number) => `${Math.round((100 * n) / d)} %`;
  const L = ['| System | Lint (firm / soft) | Key control read within 3 s, mean | Noticed in the first glance, mean | Reading radius, mean | Key controls below the first screen |', '|---|---|---|---|---|---|'];
  for (const s of ranked) {
    const m = (f: (k: SystemScore['keys'][number]) => number) => s.keys.reduce((n, k) => n + f(k), 0) / Math.max(1, s.keys.length);
    L.push(`| ${s.system} | ${s.lintFirm} / ${s.lintSoft} | ${pct(m((k) => k.readWithin3s / k.draws), 1)} | ${pct(m((k) => k.noticedFirstGlance / k.draws), 1)} | ${Math.round(m((k) => k.readRadiusPx))} px | ${s.keys.filter((k) => !k.inFirstViewport).length} of ${s.keys.length} |`);
  }
  L.push('', '| Screen · control | Profile | ' + ranked.map((s) => s.system).join(' | ') + ' |', '|---|---|' + ranked.map(() => '---|').join(''));
  for (const k of ranked[0]?.keys ?? []) {
    L.push(`| ${k.screen} · \`${k.selector}\` | ${k.ability} | ` + ranked.map((s) => { const x = s.keys.find((y) => y.screen === k.screen && y.ability === k.ability)!; return `${pct(x.readWithin3s, x.draws)} read, ${x.fontPx} px, ${x.contrast}:1${x.inFirstViewport ? '' : ', **below the first screen**'}`; }).join(' | ') + ' |');
  }
  return L.join('\n');
}
