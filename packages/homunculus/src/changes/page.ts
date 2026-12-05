// The changes page: the fixes in the pull request first, each with its shots and one or two numbers, then what's left
// for the app's owner, then how it was tested.
// One HTML file beside img/; it opens from disk or publishes as is.
import { allItems, type ChangesSpec, type Item } from './spec.ts';
import { showNumber, type Shown } from './numbers.ts';
import type { Shot } from './shots.ts';

export const esc = (s: string) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const inline = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
  .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
export const paras = (s: string) => s.trim().split(/\n\s*\n/).map((p) => `<p>${inline(p.replace(/\s*\n\s*/g, ' '))}</p>`).join('');

// a tag flips to the other side rather than leave the picture
export function shotHtml(id: string, shot: Shot | undefined, alt: string, caption?: string): string {
  if (!shot) return `<div class="missing">No shot "${esc(id)}" yet: homunc changes … --shots</div>`;
  const rings = shot.marks.map((k) => {
    let side = k.side;
    if (side === 'right' && k.x + k.w > 62) side = 'left';
    if (side === 'left' && k.x < 30) side = 'bottom';
    if (side === 'top' && k.y < 9) side = 'bottom';
    if (side === 'bottom' && k.y + k.h > 90) side = 'top';
    // a ring on the right half anchors its tag from the right, so it stays inside the picture
    const end = (side === 'top' || side === 'bottom') && k.x + k.w / 2 > 55 ? ' end' : '';
    return `<span class="ring ${k.kind}" style="left:${k.x.toFixed(2)}%;top:${k.y.toFixed(2)}%;width:${k.w.toFixed(2)}%;height:${k.h.toFixed(2)}%">${k.label ? `<span class="tag ${side}${end}">${esc(k.label)}</span>` : ''}</span>`;
  }).join('');
  return `<figure class="shot${shot.phone ? ' phone' : ''}"><div class="frame" style="aspect-ratio:${shot.w}/${shot.h};width:min(100%, ${Math.round(shot.w)}px)"><img src="img/${esc(id)}.png" alt="${esc(alt)}">${rings}</div>${caption ? `<figcaption>${esc(caption)}</figcaption>` : ''}</figure>`;
}

function pics(item: Item, shots: Record<string, Shot>): string {
  const ids = item.shots ?? [];
  if (!ids.length) return '';
  if (ids.length === 1) return `<div class="pics">${shotHtml(ids[0]!, shots[ids[0]!], item.title)}</div>`;
  const [a, b] = ids.map((id) => shots[id]);
  // a pair of wide strips reads better one above the other
  const stack = a && b && a.w / a.h > 3 && b.w / b.h > 3;
  const cap = (s: Shot | undefined) => (s?.side === 'before' ? 'Before' : 'After');
  return `<div class="pics"><div class="ba${stack ? ' stack' : ''}">${ids.map((id, i) => shotHtml(id, shots[id], `${item.title}, ${cap([a, b][i])}`, cap([a, b][i]))).join('')}</div></div>`;
}

const chip = (n: Shown) => `<li><span class="was">${esc(n.was)}</span><span class="arrow" aria-hidden="true">→</span><span class="now">${esc(n.now)}${n.note ? `<span class="note">, ${esc(n.note)}</span>` : ''}</span></li>`;

function card(spec: ChangesSpec, item: Item, shots: Record<string, Shot>, eyebrow?: string): string {
  const numbers = (item.numbers ?? []).map((n) => showNumber(spec, n));
  return `<article class="card" id="${esc(item.id)}" aria-labelledby="${esc(item.id)}-h">
  ${pics(item, shots)}
  <div class="body">${eyebrow ? `<p class="eyebrow">${esc(eyebrow)}</p>` : ''}<h3 id="${esc(item.id)}-h">${inline(item.title)}</h3>${paras(item.text)}
    ${numbers.length ? `<ul class="chips">${numbers.map(chip).join('')}</ul>` : ''}
  </div>
</article>`;
}

export function changesPage(spec: ChangesSpec, shots: Record<string, Shot>): string {
  const fixes = spec.fixes.map((f, i) => card(spec, f, shots, `Fix ${i + 1}`));
  const left = (spec.left ?? []).map((l) => card(spec, l, shots));
  const groups = (spec.groups ?? []).map((g) => `<h3 class="sub">${inline(g.title)}</h3>${g.text ? `<div class="sub-lead">${paras(g.text)}</div>` : ''}
  <div class="grid">${g.items.map((l) => card(spec, l, shots)).join('\n')}</div>`);
  const notes = (spec.notes ?? []).map((n) => `<p><b>${inline(n.title)}.</b> ${inline(n.text.replace(/\s*\n\s*/g, ' '))}</p>`);
  const anyLeft = left.length || groups.length || notes.length;
  const anyShots = allItems(spec).some((i) => i.shots?.length);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(spec.title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400&family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,700&family=IBM+Plex+Mono:wght@500&display=swap">
<style>${CSS}</style></head>
<body><main>
<header class="hero">
  ${spec.eyebrow ? `<p class="eyebrow">${inline(spec.eyebrow)}</p>` : ''}
  <h1>${inline(spec.title)}</h1>
  ${spec.lead || anyShots ? `<p class="lead">${spec.lead ? inline(spec.lead.trim().replace(/\s*\n\s*/g, ' ')) : ''}${anyShots ? ' Rings mark where to look.' : ''}</p>` : ''}
  ${spec.who?.length ? `<ul class="who">${spec.who.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
</header>

<section aria-labelledby="fixes-h">
  <header class="sec-head"><p class="eyebrow">In the pull request</p><h2 id="fixes-h">${fixes.length === 1 ? 'Fix' : 'Fixes'}</h2></header>
  <div class="grid">${fixes.join('\n')}</div>
</section>
${anyLeft ? `
<section aria-labelledby="left-h">
  <header class="sec-head"><p class="eyebrow">Not in the pull request</p><h2 id="left-h">Left for you</h2></header>
  ${left.length ? `<div class="grid">${left.join('\n')}</div>` : ''}
  ${groups.join('\n')}
  ${notes.length ? `<div class="notes">${notes.join('')}</div>` : ''}
</section>` : ''}
${spec.tested ? `
<section class="more" aria-label="Details">
  <details><summary>How this was tested</summary><div>${paras(spec.tested)}</div></details>
</section>` : ''}
</main></body></html>
`;
}

// Atkinson Hyperlegible: a low-vision persona is often half the evidence.
const CSS = `
:root {
  --paper: #eef0f3; --card: #ffffff; --ink: #1f2128; --muted: #5d6170; --line: #d9dce4;
  --mark: #3450e0; --mark-ink: #ffffff; --chip: #eef0f6;
  --display: "Bricolage Grotesque", "Avenir Next", system-ui, sans-serif;
  --body: "Atkinson Hyperlegible", "Segoe UI", system-ui, sans-serif;
  --mono: "IBM Plex Mono", ui-monospace, Menlo, monospace;
  --r: 14px;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
  --paper: #121318; --card: #1c1e26; --ink: #ebecf2; --muted: #a2a5b6; --line: #2d303b;
  --mark: #8ca0ff; --mark-ink: #0b1030; --chip: #262934; color-scheme: dark } }
:root[data-theme="dark"] { --paper: #121318; --card: #1c1e26; --ink: #ebecf2; --muted: #a2a5b6; --line: #2d303b;
  --mark: #8ca0ff; --mark-ink: #0b1030; --chip: #262934; color-scheme: dark }
* { box-sizing: border-box }
body { background: var(--paper); color: var(--ink); font: 400 1.0625rem/1.55 var(--body); margin: 0;
  padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); padding-block: 0 96px }
main { max-width: 1120px; margin: 0 auto; display: grid; gap: 72px }
h1, h2, h3 { font-family: var(--display); line-height: 1.15; text-wrap: balance; margin: 0 }
h1 { font-size: clamp(2rem, 4.6vw, 3.1rem); letter-spacing: -0.02em }
h2 { font-size: clamp(1.45rem, 3vw, 2rem); letter-spacing: -0.01em }
h3 { font-size: 1.2rem }
p { margin: 0; max-width: 64ch }
code { font: 500 .85em var(--mono); background: var(--chip); padding: 1px 5px; border-radius: 5px }
.eyebrow { font: 500 .78rem var(--mono); letter-spacing: .08em; text-transform: uppercase; color: var(--muted) }
a { color: var(--mark) }
.hero { padding-top: 56px; display: grid; gap: 18px }
.hero .lead { font-size: 1.2rem; color: var(--muted); max-width: 58ch }
.who { display: flex; flex-wrap: wrap; gap: 8px; list-style: none; padding: 0; margin: 0 }
.who li { background: var(--card); border: 1px solid var(--line); border-radius: 999px; padding: 4px 12px; font-size: .9rem }
.sec-head { display: grid; gap: 10px; margin-bottom: 24px }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 480px), 1fr)); gap: 18px }
.card { background: var(--card); border: 1px solid var(--line); border-radius: var(--r); overflow: hidden; display: grid; align-content: start }
.pics { background: var(--chip); padding: 14px; display: grid; gap: 10px }
.ba { display: grid; grid-template-columns: 1fr 1fr; gap: 10px } .ba.stack { grid-template-columns: 1fr }
.body { padding: 16px 18px 18px; display: grid; gap: 10px }
.missing { padding: 24px; color: var(--muted); font: 500 .85rem var(--mono) }
.shot { margin: 0 } .shot figcaption { font: 500 .75rem var(--mono); color: var(--muted); text-transform: uppercase; letter-spacing: .08em; padding: 8px 2px 0 }
.frame { position: relative; max-width: 100%; margin-inline: auto; background: var(--chip); overflow: visible }
.frame img { position: absolute; inset: 0; width: 100%; height: 100%; display: block; border-radius: 8px; border: 1px solid var(--line) }
.shot.phone .frame { max-width: 62%; margin: 14px auto 0 }
.shot.phone .frame img { border-radius: 18px; border: 0; box-shadow: 0 0 0 1px var(--line) }
.ring { position: absolute; border: 3px solid var(--mark); border-radius: 10px; box-shadow: 0 0 0 3px color-mix(in srgb, var(--card) 70%, transparent); pointer-events: none }
.ring.tap { border-style: dashed; border-width: 2px; border-radius: 6px; background: color-mix(in srgb, var(--mark) 14%, transparent); box-shadow: none }
.tag { position: absolute; background: var(--mark); color: var(--mark-ink); font: 700 .74rem/1.2 var(--body); padding: 4px 9px; border-radius: 999px; white-space: nowrap; z-index: 1 }
.tag::after { content: ""; position: absolute; border: 6px solid transparent }
.tag.top { bottom: calc(100% + 9px); left: 0 } .tag.top::after { top: 100%; left: 14px; border-top-color: var(--mark) }
.tag.top.end, .tag.bottom.end { left: auto; right: 0 } .tag.top.end::after, .tag.bottom.end::after { left: auto; right: 14px }
.tag.bottom { top: calc(100% + 9px); left: 0 } .tag.bottom::after { bottom: 100%; left: 14px; border-bottom-color: var(--mark) }
.tag.right { left: calc(100% + 10px); top: 50%; transform: translateY(-50%) } .tag.right::after { right: 100%; top: 50%; margin-top: -6px; border-right-color: var(--mark) }
.tag.left { right: calc(100% + 10px); top: 50%; transform: translateY(-50%) } .tag.left::after { left: 100%; top: 50%; margin-top: -6px; border-left-color: var(--mark) }
.chips { list-style: none; padding: 0; margin: 0; display: grid; gap: 6px }
.chips li { display: flex; flex-wrap: wrap; gap: 6px; align-items: baseline; font-size: .9rem }
.was { color: var(--muted); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--muted) 60%, transparent) }
.now { font-weight: 700 } .note { font-weight: 400; color: var(--muted) } .arrow { color: var(--mark) }
.sub { font: 700 1.25rem var(--display); margin: 40px 0 6px }
.sub-lead { color: var(--muted); margin: 0 0 16px; display: grid; gap: 8px } .sub-lead p { max-width: 72ch }
.notes { display: grid; gap: 12px; margin-top: 22px } .notes p { max-width: 72ch }
details { background: var(--card); border: 1px solid var(--line); border-radius: var(--r); padding: 14px 18px }
summary { cursor: pointer; font: 700 1.02rem var(--display) }
details > div { padding-top: 12px; display: grid; gap: 10px }
@media (max-width: 560px) { .ba { grid-template-columns: 1fr } .tag { font-size: .68rem } }
`;
