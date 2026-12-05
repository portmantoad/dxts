// Runtime UX mutations and null mutants, aimed at a key element.
// Applied before any page loads, with no file changes: init scripts for the DOM, routes for the network. A mutation
// should move results the expected way; a null mutant should not.
import type { BrowserContext } from 'playwright';

export type MutationId = 'small-grey' | 'to-footer' | 'jargon-label' | 'no-name' | 'hover-only' | 'slow-request' | 'clear-on-error';
export type NullMutantId = 'same-contrast-hue' | 'footer-reordered' | 'padding-1px' | 'fallback-font' | 'decoration';

export interface Mutation<Id extends string = MutationId> {
  id: Id;
  label: string;
  expected: string;
}

export const MUTATIONS: Mutation[] = [
  { id: 'small-grey', label: 'Key element text to 11 px, grey at 2.5:1', expected: 'lower Audit chance of noticing; misses for low-vision personas' },
  { id: 'to-footer', label: 'Key element moved into the footer', expected: 'more misses, more look and scroll, more time on task' },
  { id: 'jargon-label', label: 'Key label swapped for suite jargon', expected: 'comprehension fails' },
  { id: 'no-name', label: 'Accessible name removed from a key control', expected: 'a screen-reader persona hears the role only' },
  { id: 'hover-only', label: 'Key menu made hover-only', expected: 'more Interaction failures, worst for keyboard and touch' },
  { id: 'slow-request', label: '4-second delay on the key request', expected: 'wait damage; impatient personas abandon' },
  { id: 'clear-on-error', label: 'Form cleared on a validation error', expected: 'input-lost damage and abandonment' },
];

export const NULL_MUTANTS: Mutation<NullMutantId>[] = [
  { id: 'same-contrast-hue', label: 'Key element in a new hue at the same contrast and chroma', expected: 'no change' },
  { id: 'footer-reordered', label: 'Footer links reordered', expected: 'no change' },
  { id: 'padding-1px', label: 'Main content padding 1 px larger', expected: 'no change' },
  { id: 'fallback-font', label: 'Another fallback in the font stack', expected: 'no change' },
  { id: 'decoration', label: 'A decorative rule added out of the reading path', expected: 'no change' },
];

export const SLOW_REQUEST_MS = 4000;          // the damage table charges waits from 4 s

// Runs again whenever the body changes shape: a script may rebuild it.
function domScript(body: string): string {
  return `(() => { const run = () => { try { ${body} } catch (e) {} };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true }); else run(); })();`;
}

const css = (rules: string) => domScript(`if (!document.getElementById('homunculus-mutation')) { const s = document.createElement('style');
  s.id = 'homunculus-mutation'; s.textContent = ${JSON.stringify(rules)}; document.head.append(s); }`);

export async function applyMutation(context: BrowserContext, id: MutationId | NullMutantId, target: string, opts: { jargon?: string; request?: RegExp } = {}): Promise<unknown> {
  const t = JSON.stringify(target);
  switch (id) {
    case 'small-grey':
      return context.addInitScript(css(`${target} { font-size: 11px !important; color: #a4a4a4 !important; }`));
    case 'to-footer':
      return context.addInitScript(domScript(`const el = document.querySelector(${t}); const nav = document.querySelector('footer nav') ?? document.querySelector('footer');
        if (el && nav && !nav.contains(el)) nav.append(el);`));
    case 'jargon-label':
      return context.addInitScript(domScript(`const el = document.querySelector(${t}); if (el) el.textContent = ${JSON.stringify(opts.jargon ?? 'Orbit')};`));
    case 'no-name':
      return context.addInitScript(domScript(`const el = document.querySelector(${t}); if (el) {
        for (const a of ['aria-label', 'aria-labelledby', 'title', 'alt']) el.removeAttribute(a);
        const span = document.createElement('span'); span.setAttribute('aria-hidden', 'true'); span.append(...el.childNodes); el.append(span); }`));
    case 'hover-only':
      return context.addInitScript(domScript(`const el = document.querySelector(${t}); if (el && el.parentElement) {
        el.parentElement.setAttribute('data-homunculus-hover', ''); const s = document.createElement('style');
        s.textContent = '[data-homunculus-hover]:not(:hover) > ' + ${t} + ' { visibility: hidden; }'; document.head.append(s); }`));
    case 'slow-request': {
      return context.route((url) => !/\.(css|js|png|svg|woff2?)$/.test(url.pathname), async (route, request) => {
        const after = request.frame().url() !== '' && request.frame().url() !== 'about:blank';
        if (request.isNavigationRequest() && after && (!opts.request || opts.request.test(request.url()))) await new Promise((ok) => setTimeout(ok, SLOW_REQUEST_MS));
        await route.continue();
      });
    }
    case 'clear-on-error':
      return context.addInitScript(domScript(`const clear = () => document.querySelectorAll('form').forEach((f) => f.reset());
        new MutationObserver((records) => { for (const r of records) {
          const n = r.target; if (!(n instanceof Element)) continue;
          if ((r.attributeName === 'aria-invalid' && n.getAttribute('aria-invalid') === 'true') || (r.attributeName === 'hidden' && n.getAttribute('role') === 'alert' && !n.hidden)) { clear(); return; } }
        }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['aria-invalid', 'hidden'] });`));
    case 'same-contrast-hue':
      // Link blue #1a5fb4 (6.29:1 on white, CIELAB chroma 0.40) becomes red #aa383e (6.28:1, 0.40). A red matched on
      // RGB chroma alone pops out more. A black or grey element has no hue to change: not applicable.
      return context.addInitScript(domScript(`const el = document.querySelector(${t}); if (el) {
        if (getComputedStyle(el).color === 'rgb(26, 95, 180)') el.style.setProperty('color', '#aa383e', 'important');
        else el.setAttribute('data-homunculus-null', 'not applicable'); }`));
    case 'footer-reordered':
      return context.addInitScript(domScript(`const nav = document.querySelector('footer nav'); if (nav) [...nav.children].reverse().forEach((c) => { if (!c.matches(${t})) nav.append(c); });`));
    case 'padding-1px':
      return context.addInitScript(css('main { padding-left: 25px !important; padding-right: 25px !important; }'));
    case 'fallback-font':
      return context.addInitScript(css('body { font-family: Arial, "Liberation Sans", Helvetica, sans-serif !important; }'));
    case 'decoration':
      return context.addInitScript(domScript(`const hr = document.createElement('div'); hr.setAttribute('aria-hidden', 'true');
        hr.style.cssText = 'height: 4px; background: #eee; margin: 0 24px;'; document.querySelector('footer')?.before(hr);`));
  }
}

export const AUDIT_MUTATIONS: [fixture: string, mutation: MutationId][] = [['perception', 'small-grey'], ['position', 'to-footer'], ['comprehension', 'jargon-label']];
export const AUDIT_KEYS = ['noticedFirstGlance', 'noticedWithin3s', 'readWithin3s'] as const;

export async function calibrateMutations(o: {
  audit: (fixture: string, variant: 'broken' | 'fixed', seed: string, mutate?: MutationId | NullMutantId) => Promise<Record<(typeof AUDIT_KEYS)[number], number> & { draws: number }>;
  fixtures: string[];
}): Promise<{ mutations: { id: string; caught: boolean; how: string }[]; nulls: { id: string; moved: boolean; how: string }[] }> {
  const mutations = [];
  for (const [fixture, id] of AUDIT_MUTATIONS) {
    const seed = `mutation/${fixture}`;
    const broken = await o.audit(fixture, 'broken', seed), mutated = await o.audit(fixture, 'fixed', seed, id);
    const off = AUDIT_KEYS.filter((k) => Math.abs(mutated[k] - broken[k]) > broken.draws / 10);
    mutations.push({ id, caught: off.length === 0, how: `${fixture}: ${AUDIT_KEYS.map((k) => `${k} ${mutated[k]} against broken ${broken[k]}`).join(', ')}` });
  }
  const nulls = [];
  for (const m of NULL_MUTANTS) {
    const moves: string[] = [];
    for (const fixture of o.fixtures) {
      const plain = await o.audit(fixture, 'fixed', `null/${fixture}`), mutated = await o.audit(fixture, 'fixed', `null/${fixture}`, m.id);
      for (const k of AUDIT_KEYS) {
        const p = plain[k] / plain.draws, allowed = Math.ceil(2 * Math.sqrt(2 * p * (1 - p) * plain.draws));
        if (Math.abs(mutated[k] - plain[k]) > allowed) moves.push(`${fixture} ${k} ${plain[k]} → ${mutated[k]}`);
      }
    }
    nulls.push({ id: m.id, moved: moves.length > 0, how: moves.join('; ') || 'within noise' });
  }
  return { mutations, nulls };
}
