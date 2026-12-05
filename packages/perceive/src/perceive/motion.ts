// Motion: peripheral vision notices movement where it can't read a word, so the persona is told that something moves,
// roughly how and where.
// Reported, not used to steer the eye: how strongly motion draws a look is not calibrated.
import type { Page } from 'playwright';
import type { Box } from './extract.ts';

export type MotionKind = 'turning' | 'sliding' | 'growing' | 'pulsing' | 'fading' | 'blinking' | 'playing' | 'moving';

export interface Motion {
  box: Box;                   // page coordinates
  kind: MotionKind;
  element?: string;
}

// Two samples PROBE_MS apart catch what a script moves; the browser's own list catches CSS animations, transitions and
// the Web Animations API; a playing video is checked directly. Canvas drawing and animated images (GIF, WebP) aren't
// seen.
export const PROBE_MS = 150;

export async function extractMotion(page: Page, selectors: string[]): Promise<Motion[]> {
  await page.evaluate('globalThis.__name ??= (f) => f');
  return page.evaluate(motionInPage, { selectors, probeMs: PROBE_MS }).catch(() => []);
}

export async function motionInPage({ selectors, probeMs }: { selectors: string[]; probeMs: number }): Promise<Motion[]> {
  const vw = window.innerWidth, vh = window.innerHeight;
  const visible = (el: Element): boolean => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > vh || r.left > vw) return false;
    for (let e: Element | null = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false; }
    return true;
  };
  const found = new Map<Element, MotionKind>();
  for (const a of document.getAnimations()) {
    if (a.playState !== 'running') continue;
    const effect = a.effect as KeyframeEffect | null;
    const target = effect?.target as Element | null;
    if (!target || !visible(target)) continue;
    const timing = effect!.getComputedTiming();
    const loops = timing.iterations === Infinity || (timing.iterations ?? 1) > 1;
    const props = new Set<string>();
    if (a instanceof CSSTransition) props.add(a.transitionProperty);
    for (const k of effect!.getKeyframes()) for (const p of Object.keys(k)) if (!['offset', 'computedOffset', 'easing', 'composite'].includes(p)) props.add(p.toLowerCase());
    const frames = effect!.getKeyframes().map((k) => String((k as Record<string, unknown>).transform ?? '')).join(' ');
    const kind: MotionKind = /rotate/.test(frames) || props.has('rotate') ? 'turning'
      : /translate/.test(frames) || ['left', 'top', 'right', 'bottom', 'translate', 'inset', 'margin-left', 'margin-top', 'marginleft', 'margintop'].some((p) => props.has(p)) ? 'sliding'
      : /scale/.test(frames) || ['scale', 'width', 'height'].some((p) => props.has(p)) ? (loops ? 'pulsing' : 'growing')
      : props.has('opacity') ? (loops ? 'blinking' : 'fading')
      : 'moving';
    if (!found.has(target) || found.get(target) === 'moving') found.set(target, kind);
  }
  for (const v of document.querySelectorAll('video')) if (!v.paused && !v.ended && visible(v)) found.set(v, 'playing');
  const all = [...document.body.querySelectorAll('*')];
  const first = all.map((e) => e.getBoundingClientRect());
  await new Promise((res) => setTimeout(res, probeMs));
  all.forEach((e, i) => {
    if (found.has(e)) return;
    const a = first[i]!, b = e.getBoundingClientRect();
    const moved = Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > 1, grew = Math.abs(a.width - b.width) + Math.abs(a.height - b.height) > 1;
    if ((moved || grew) && visible(e)) found.set(e, moved ? 'sliding' : 'growing');
  });
  const roots = [...found.keys()].filter((e) => { for (let p = e.parentElement; p; p = p.parentElement) if (found.has(p)) return false; return true; });
  const nodes = selectors.map((s) => { try { return document.querySelector(s); } catch { return null; } });
  return roots.map((e) => {
    const r = e.getBoundingClientRect();
    const box = { x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: r.height };
    let element: string | undefined, best = Infinity;
    nodes.forEach((n, i) => {
      if (!n || !(n === e || n.contains(e))) return;
      const nr = n.getBoundingClientRect(), area = nr.width * nr.height;
      if (area <= Math.max(4 * r.width * r.height, 1) && area < best) { best = area; element = selectors[i]; }
    });
    return { box, kind: found.get(e)!, ...(element ? { element } : {}) };
  });
}
