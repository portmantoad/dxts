// Native dialogs: window.confirm, alert and prompt. The browser draws them outside the page, and while one is open the
// page's script is stopped, so nothing can be read from it. Playwright dismisses one nobody handles, which makes
// confirm() return false: an action behind "Are you sure?" could never be done, and a run would blame the app.
//
// Instead the page's own functions are replaced before it loads (NATIVE_DIALOG_INIT). A call is recorded and answered
// as a dismissal at once (confirm false, prompt null), so the page goes on as if the person had cancelled. After the
// action, showNativeDialog() draws a stand-in in the page: the browser's own dialog, at the top centre, "<host> says",
// the message and its buttons, modal over the page. Being in the page, it is seen, read, timed, heard and clicked like
// any other dialog. Cancel closes it: the page already had that answer. OK queues the answer and asks for a replay:
// the harness repeats the action that opened the dialog, off the clock, and this time the page's call returns OK.
//
// A dialog that no action of the persona's opened (one on load, or on a timer) can still be shown and cancelled; its
// OK can't be replayed, and the run says so.

export type NativeKind = 'confirm' | 'alert' | 'prompt';
export interface NativeRequest { kind: NativeKind; message: string; value?: string }

// What the persona did that opened the dialog, to do again after OK.
export type NativeTrigger = { kind: 'click'; selector: string } | { kind: 'press'; key: string; focus?: string };

export const NATIVE_DIALOG_ID = 'hx-native-dialog';

interface NativeState { answers: (boolean | string | null)[]; request: NativeRequest | null; replay: boolean }

// Runs in the page, before its own scripts (addInitScript): every frame gets its own copy.
export function NATIVE_DIALOG_INIT(): void {
  const w = window as unknown as Window & { __hxNative?: NativeState };
  if (w.__hxNative) return;
  const s: NativeState = w.__hxNative = { answers: [], request: null, replay: false };
  const text = (m: unknown) => (m === undefined ? '' : String(m));
  w.confirm = (message?: string) => {
    if (s.answers.length) return Boolean(s.answers.shift());
    s.request = { kind: 'confirm', message: text(message) };
    return false;
  };
  w.alert = (message?: unknown) => {
    // An alert has nothing to answer: the page carries on either way, so it is shown, never replayed.
    s.request = { kind: 'alert', message: text(message) };
  };
  w.prompt = (message?: string, value?: string) => {
    if (s.answers.length) { const a = s.answers.shift(); return a === null || a === undefined ? null : String(a); }
    s.request = { kind: 'prompt', message: text(message), value: text(value) };
    return null;
  };
}

// Draws the stand-in for a dialog the page asked for since the last call, and returns what it asked; null if none.
export function showNativeDialogInPage(id: string): NativeRequest | null {
  const s = (window as unknown as { __hxNative?: NativeState }).__hxNative;
  if (!s?.request || document.getElementById(id)) return null;
  const req = s.request;
  s.request = null;
  // Chrome's wording: "localhost:4173 says"; a page with no host (a file or data: URL) is "This page says".
  const title = `${location.host || 'This page'} says`;
  const layer = document.createElement('div');
  layer.id = id;
  // A clear layer over the page: the page can't be used until the dialog is answered, as with the real one.
  layer.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:transparent;';
  const box = document.createElement('div');
  box.setAttribute('role', 'alertdialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', title);
  box.style.cssText = 'position:absolute;top:16px;left:50%;transform:translateX(-50%);width:min(448px,calc(100vw - 32px));'
    + 'box-sizing:border-box;padding:20px 24px 16px;background:#fff;color:#202124;border-radius:8px;'
    + 'box-shadow:0 4px 16px rgba(0,0,0,.28);font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-align:left;';
  const h = document.createElement('h2');
  h.textContent = title;
  h.style.cssText = 'margin:0 0 12px;font:500 15px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#202124;';
  const p = document.createElement('p');
  p.textContent = req.message;
  p.style.cssText = 'margin:0 0 16px;white-space:pre-wrap;overflow-wrap:anywhere;';
  box.append(h, p);
  let input: HTMLInputElement | null = null;
  if (req.kind === 'prompt') {
    input = document.createElement('input');
    input.type = 'text';
    input.value = req.value ?? '';
    input.setAttribute('aria-label', req.message || 'Answer');
    input.style.cssText = 'display:block;width:100%;box-sizing:border-box;margin:0 0 16px;padding:6px 8px;font:14px system-ui,sans-serif;'
      + 'border:1px solid #80868b;border-radius:4px;color:#202124;background:#fff;';
    box.append(input);
  }
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';
  const close = (ok: boolean) => {
    if (ok && req.kind !== 'alert') { s.answers.push(req.kind === 'prompt' ? (input?.value ?? '') : true); s.replay = true; }
    layer.remove();
  };
  const button = (label: string, primary: boolean, ok: boolean) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = 'min-width:72px;padding:7px 16px;border-radius:16px;font:500 14px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;cursor:pointer;'
      + (primary ? 'background:#1a73e8;color:#fff;border:1px solid #1a73e8;' : 'background:#fff;color:#1a73e8;border:1px solid #dadce0;');
    b.addEventListener('click', () => close(ok));
    return b;
  };
  const ok = button('OK', true, true);
  if (req.kind !== 'alert') row.append(button('Cancel', false, false));
  row.append(ok);
  box.append(row);
  // Enter is OK and Escape is Cancel, as in the browser's.
  layer.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(false); }
    else if (e.key === 'Enter' && e.target !== ok && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); close(true); }
  });
  layer.append(box);
  document.body.append(layer);
  (input ?? ok).focus();
  return req;
}

// True once, after the persona pressed OK on a stand-in whose answer needs the action done again.
export function takeReplayInPage(): boolean {
  const s = (window as unknown as { __hxNative?: NativeState }).__hxNative;
  if (!s?.replay) return false;
  s.replay = false;
  return true;
}

// Drops answers nobody used: a replay that didn't reach the dialog again must not answer a later one.
export function dropAnswersInPage(): void {
  const s = (window as unknown as { __hxNative?: NativeState }).__hxNative;
  if (s) s.answers = [];
}

export function describeNative(req: NativeRequest): string {
  const what = req.kind === 'confirm' ? 'asks you to confirm' : req.kind === 'prompt' ? 'asks you to type an answer' : 'shows a message';
  return `the browser ${what}: "${req.message}"`;
}
