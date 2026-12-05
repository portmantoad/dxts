import type { Page } from 'playwright';

export interface MarkBox { mark: number; x: number; y: number; width: number; height: number }

export async function markedScreenshot(page: Page, marks: MarkBox[]): Promise<Buffer> {
  await page.evaluate('globalThis.__name ??= (f) => f');
  await page.evaluate((ms) => {
    const layer = document.createElement('div');
    layer.id = '__homunculus_marks';
    layer.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;z-index:2147483647';
    for (const m of ms) {
      const box = document.createElement('div');
      box.style.cssText = `position:absolute;left:${m.x}px;top:${m.y}px;width:${m.width}px;height:${m.height}px;outline:1.5px solid rgba(214,40,40,.75)`;
      const tag = document.createElement('div');
      tag.textContent = String(m.mark);
      tag.style.cssText = `position:absolute;left:${m.x - 2}px;top:${Math.max(0, m.y - 14)}px;font:700 11px/13px Arial;color:#fff;background:#d62828;padding:0 3px;border-radius:3px`;
      layer.append(box, tag);
    }
    document.body.appendChild(layer);
  }, marks);
  const png = await page.screenshot();
  await page.evaluate(() => document.getElementById('__homunculus_marks')?.remove());
  return png;
}
