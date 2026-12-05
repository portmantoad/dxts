// The shots on a changes page: each a crop of just the part a change is about, on the build before or after.
// Ring boxes are in % of the crop. A partial run keeps the other shots.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { contextFor, launchBrowser, MICROPHONE_GRANT } from '@dxts/perceive/browser/session.ts';
import { loadAbility } from '@dxts/core/personas.ts';
import { hitAreaInPage } from '../director/persona-run.ts';
import { syncKeyboardInPage, KEYBOARD_ID, KEYBOARD_SHARE } from '../director/phone-keyboard.ts';
import type { ChangesSpec, Crop, ShotSpec, Side, Step } from './spec.ts';

type Box = { x: number; y: number; w: number; h: number };
export interface ShotMark extends Box { label: string; side: Side; kind: 'ring' | 'tap' }
export interface Shot { w: number; h: number; side: 'before' | 'after'; phone: boolean; marks: ShotMark[] }

// (gives up after 3 s, not Playwright's 30)
const rect = (p: Page, sel: string) => p.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }, undefined, { timeout: 3000 });

async function step(p: Page, s: Step): Promise<void> {
  if ('click' in s) await p.locator(s.click).first().click();
  else if ('tap' in s) await p.locator(s.tap).first().tap();
  else if ('type' in s) { if (s.into) await p.locator(s.into).first().click(); await p.keyboard.type(s.type); }
  else if ('press' in s) await p.keyboard.press(s.press);
  else if ('scroll' in s) await p.locator(s.scroll).first().evaluate((e, block) => e.scrollIntoView({ block }), s.block ?? 'center');
  else if ('wait' in s) await p.waitForTimeout(s.wait);
  else if ('eval' in s) await p.evaluate(s.eval);
  else if ('keyboard' in s) await p.evaluate(syncKeyboardInPage, { share: KEYBOARD_SHARE, id: KEYBOARD_ID });
  else if ('block' in s) await p.context().route(s.block, (r) => r.abort());
  else if ('reload' in s) { await p.reload(); await p.waitForTimeout(1500); }
  if (!('wait' in s)) await p.waitForTimeout(300);
}

// CSS px, inside the screen
export function cropBox(crop: Crop | undefined, el: Box | null, screen: { w: number; h: number }): Box {
  let c: Box;
  if (!crop || crop === 'viewport') c = { x: 0, y: 0, w: screen.w, h: screen.h };
  else if ('around' in crop) {
    if (!el) throw new Error(`crop: no ${crop.around}`);
    const y = el.y - (crop.top ?? 16), x = crop.x ?? el.x - (crop.left ?? 16);
    c = { x, y, w: crop.w ?? el.x + el.w + (crop.right ?? 16) - x, h: crop.h ?? el.y + el.h + (crop.bottom ?? 16) - y };
  } else c = { ...crop };
  const x = Math.max(0, c.x), y = Math.max(0, c.y);
  return { x, y, w: Math.min(c.w - (x - c.x), screen.w - x), h: Math.min(c.h - (y - c.y), screen.h - y) };
}

export async function captureShots(spec: ChangesSpec, out: string, only?: string[]): Promise<{ id: string; ok: boolean; note?: string }[]> {
  mkdirSync(join(out, 'img'), { recursive: true });
  const file = join(out, 'shots.json');
  const all: Record<string, Shot> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const results: { id: string; ok: boolean; note?: string }[] = [];
  const browser = await launchBrowser({ url: spec.after.url, args: ['--use-fake-ui-for-media-stream'] });
  try {
    for (const s of (spec.shots ?? []).filter((x) => !only || only.includes(x.id))) {
      try { all[s.id] = await one(browser, spec, s, out); results.push({ id: s.id, ok: true, ...(all[s.id]!.marks.length < (s.marks?.length ?? 0) ? { note: 'a mark found nothing' } : {}) }); }
      catch (e) { results.push({ id: s.id, ok: false, note: String((e as Error).message).split('\n')[0] }); }
    }
  } finally { await browser.close(); }
  writeFileSync(file, JSON.stringify(all, null, 2));
  return results;
}

async function one(browser: import('playwright').Browser, spec: ChangesSpec, s: ShotSpec, out: string): Promise<Shot> {
  const ability = await loadAbility(s.profile);
  const ctx = await contextFor(browser, ability, { minScale: 2 });
  const url = s.url ?? (s.side === 'before' ? spec.before : spec.after).url;
  if (spec.microphone) await ctx.grantPermissions(MICROPHONE_GRANT, { origin: new URL(url).origin }).catch(() => {});
  try {
    const page = await ctx.newPage();
    await page.goto(url); await page.waitForTimeout(1500);
    // (tsx names functions it compiles; a function sent to the page then calls a __name the page doesn't have)
    await page.evaluate('globalThis.__name ??= (f) => f');
    for (const st of [...(s.setup === false ? [] : spec.setup ?? []), ...(s.steps ?? [])]) await step(page, st);
    const screen = await page.evaluate(() => ({ w: window.visualViewport?.width ?? innerWidth, h: innerHeight }));
    const el = s.crop && s.crop !== 'viewport' && 'around' in s.crop ? await rect(page, s.crop.around).catch(() => null) : null;
    const c = cropBox(s.crop, el, screen);
    const marks: ShotMark[] = [];
    for (const m of s.marks ?? []) {
      let box = await rect(page, m.sel).catch(() => null);
      if (!box) continue;
      if (m.kind === 'tap') {
        const a = await page.locator(m.sel).first().evaluate(hitAreaInPage, undefined, { timeout: 3000 }).catch(() => null);
        if (a) box = { x: box.x + box.w / 2 - a.width / 2, y: box.y + box.h / 2 - a.height / 2, w: a.width, h: a.height };
      }
      // a negative pad keeps the box's top and that many px of height: a label on something tall (a keyboard)
      const pad = m.pad ?? (m.kind === 'tap' ? 0 : 6);
      box = pad >= 0 ? { x: box.x - pad, y: box.y - pad, w: box.w + 2 * pad, h: box.h + 2 * pad } : { ...box, h: Math.max(24, -pad) };
      marks.push({ x: (100 * (box.x - c.x)) / c.w, y: (100 * (box.y - c.y)) / c.h, w: (100 * box.w) / c.w, h: (100 * box.h) / c.h,
        label: m.label ?? '', side: m.side ?? 'top', kind: m.kind ?? 'ring' });
    }
    await page.screenshot({ path: join(out, 'img', `${s.id}.png`), clip: { x: c.x, y: c.y, width: c.w, height: c.h } });
    return { w: c.w, h: c.h, side: s.side, phone: ability.senses.device?.kind === 'phone', marks };
  } finally { await ctx.close(); }
}
