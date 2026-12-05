// On a 390 × 844 phone the on-screen keyboard covers about 336 pt while a field has focus; desktop emulation has none.
// A real layer outside <body>, on top of everything, so extraction, clicks and screenshots treat it as covering the
// page. The visual viewport shrinks to what shows above the keys and fires a resize; the layout viewport doesn't
// change.

export const KEYBOARD_SHARE = 0.4;
export const KEYBOARD_ID = 'homunc-keyboard';

// Runs in the page: no imports, no outer references.
export function syncKeyboardInPage({ share, id }: { share: number; id: string }): 'shown' | 'hidden' | 'up' | 'down' {
  const a = document.activeElement as HTMLInputElement | null;
  const NOT_TEXT = /^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/;
  const typing = !!a && !a.readOnly && !a.disabled
    && (a.isContentEditable || a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !NOT_TEXT.test(a.type)));
  let kb = document.getElementById(id);
  const vv = window.visualViewport;
  if (!typing) {
    if (!kb) return 'down';
    kb.remove(); document.getElementById(`${id}-room`)?.remove();
    if (vv) { delete (vv as { height?: number }).height; vv.dispatchEvent(new Event('resize')); }
    return 'hidden';
  }
  if (kb) return 'up';
  kb = document.createElement('div');
  kb.id = id;
  kb.setAttribute('aria-hidden', 'true');
  kb.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${Math.round(innerHeight * share)}px;background:#d1d4db;`
    + 'z-index:2147483647;pointer-events:auto;border-top:1px solid #b8bbc2';
  kb.addEventListener('mousedown', (e) => e.preventDefault());   // a press on the keys keeps the field's focus
  document.documentElement.appendChild(kb);
  const room = document.createElement('div');
  room.id = `${id}-room`;
  room.setAttribute('aria-hidden', 'true');
  room.style.cssText = `display:block;height:${Math.round(innerHeight * share)}px`;
  document.documentElement.appendChild(room);
  const r = a!.getBoundingClientRect(), above = innerHeight * (1 - share);
  if (r.bottom > above - 8) window.scrollBy(0, r.bottom - above + 16);
  // A value, not a getter: tsx names a getter with a helper the page doesn't have.
  if (vv) { Object.defineProperty(vv, 'height', { configurable: true, value: Math.round(innerHeight * (1 - share)) }); vv.dispatchEvent(new Event('resize')); }
  return 'shown';
}
