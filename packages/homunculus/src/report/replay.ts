// The one-page replay of a persona run, turn by turn.
// Screenshots sit beside the page as turn-NN.png; turn-00 is the opening view.
import { describe } from '@dxts/core/chance.ts';
import type { PersonaRunRecord } from '../runners/runs.ts';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const pad = (n: number) => String(n).padStart(2, '0');

// zoom: device px per CSS px.
export function replayHtml(run: PersonaRunRecord, zoom = 1): string {
  const s = run.summary;
  const turns = run.personaTurns ?? [];
  const head = `
<h1>${esc(run.task.id)} · ${esc(run.ability)}</h1>
<p class="goal">${esc(run.task.prompt)}</p>
<p class="caveat">Synthetic browser findings under stated limits; not user statements or population estimates.</p>
<table class="sum"><tr>
  <td><b>${esc(s?.outcome ?? 'unfinished')}</b>${s?.succeededWithoutNoticing ? ' (succeeded without noticing)' : ''}</td>
  <td>${s?.actions ?? 0} actions</td><td>${s?.seconds ?? 0} s simulated</td>
  <td>Patience ${s?.patienceLeft ?? '?'}/${s?.patienceMax ?? '?'}</td><td>${s?.deadClicks ?? 0} dead clicks</td><td>${s?.looks ?? 0} looks</td><td>${s?.leakingTurns ?? 0} leaking turns${s?.harness ? ' · <b>void (Harness)</b>' : ''}</td>${s?.sideEffects.length ? `<td><b>${s.sideEffects.length} side effect${s.sideEffects.length > 1 ? 's' : ''}</b></td>` : ''}
</tr></table>
<p class="time">Time: ${Object.entries(s?.timeBy ?? {}).map(([k, v]) => `${esc(k)} ${v.toFixed(1)} s`).join(' · ')}</p>`;
  const body = turns.map((t) => {
    const dots = t.fixations.map((f, i) => `<circle cx="${f.x}" cy="${f.y - t.viewportY}" r="9" class="${f.reason}"/><text x="${f.x}" y="${f.y - t.viewportY + 4}">${i + 1}</text>`).join('');
    const line = t.fixations.length > 1 ? `<polyline points="${t.fixations.map((f) => `${f.x},${f.y - t.viewportY}`).join(' ')}"/>` : '';
    return `
<section id="turn-${t.n}">
  <h2>Turn ${t.n} <span>${t.clockAtEnd} s · Patience ${t.patience}</span></h2>
  <div class="cols">
    <div><div class="shot"><img src="turn-${pad(t.n - 1)}.png" alt="the page before turn ${t.n}">
      <svg>${line}${dots}</svg></div>
      <img class="view" src="view-${pad(t.n - 1)}.png" alt="what the persona could see: sharp near where it looked, blurred elsewhere" onerror="this.remove()"></div>
    <div>
      <pre class="obs">${esc(t.shown)}</pre>
      <p class="say">“${esc(t.turn.remark)}”</p>
      <p><b>${esc(t.turn.action.type)}</b>${t.turn.action.target !== undefined ? ` [${t.turn.action.target}]` : ''}${t.turn.action.text ? ` “${esc(t.turn.action.text)}”` : ''}
        · expects: ${esc(t.turn.expectation)}${t.turn.expectSee.length ? ` (${t.turn.expectSee.map(esc).join(', ')})` : ''}${t.expectationMet === undefined ? '' : t.expectationMet ? ' · met' : ' · <b>not met</b>'}</p>
      <p class="res">Harness: ${esc(t.resolved)}</p>${t.leaks?.length ? `
      <p class="res"><b>Leak:</b> ${t.leaks.map((l) => `${esc(l.kind)} "${esc(l.term)}" in ${esc(l.field)}`).join('; ')}, never perceived on this run</p>` : ''}
      ${(t.checks ?? []).length ? `<table class="chances">${t.checks.map((c) => `<tr><td>${esc(c.check)}</td><td>${esc(c.subject)}</td><td>${esc(describe(c))}</td><td>${c.success ? 'yes' : 'no'} (drew ${c.draws.join(', ')}; ${100 - c.points} or more succeeds)</td></tr>`).join('')}</table>` : ''}
      <p class="clock">${t.clock.map((c) => `${esc(c.what)} ${c.seconds.toFixed(2)} s`).join(' · ')}</p>
      ${t.damage.length ? `<p class="dmg">${t.damage.map((d) => `−${d.points} ${esc(d.event)}: ${esc(d.detail)}`).join(' · ')}</p>` : ''}
    </div>
  </div>
</section>`;
  }).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Replay – ${esc(run.task.id)} – ${esc(run.ability)}</title>
<style>
  body { font: 14px/1.45 system-ui, sans-serif; margin: 24px; color: #1d1d1f; background: #fff; }
  h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 16px; margin: 0 0 8px; } h2 span { color: #666; font-weight: 400; }
  .goal { font-size: 16px; } .caveat { color: #666; font-size: 12px; }
  .sum td { padding: 4px 14px 4px 0; } .time { color: #555; }
  section { border-top: 1px solid #ddd; padding: 16px 0; }
  .cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 20px; }
  .shot { position: relative; align-self: start; } .shot img { width: 100%; display: block; border: 1px solid #ccc; }
  img.view { width: 100%; display: block; border: 1px solid #ccc; margin-top: 8px; }
  .shot svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
  circle { fill: #e0302a; opacity: .85; } circle.gist { fill: #555; } circle.habit { fill: #7a3ce0; } circle.look { fill: #1a7f37; }
  text { fill: #fff; font: 700 10px Arial; text-anchor: middle; } polyline { fill: none; stroke: #e0302a; stroke-width: 1.5; opacity: .6; }
  pre.obs { background: #f6f6f4; padding: 10px; white-space: pre-wrap; font-size: 12px; margin: 0 0 8px; }
  .say { font-style: italic; } .res { color: #444; } .clock { color: #666; font-size: 12px; } .dmg { color: #b42318; }
  .chances { font-size: 12px; border-collapse: collapse; } .chances td { padding: 2px 8px 2px 0; border-bottom: 1px solid #eee; }
  @media (max-width: 800px) { .cols { grid-template-columns: 1fr; } }
</style></head><body>${head}${body}
<script>
  // The scanpath is in CSS px; the screenshots are ${zoom} device px per CSS px. Scale the overlay to the image.
  for (const shot of document.querySelectorAll('.shot')) {
    const img = shot.querySelector('img'), svg = shot.querySelector('svg');
    const fit = () => svg.setAttribute('viewBox', '0 0 ' + img.naturalWidth / ${zoom} + ' ' + img.naturalHeight / ${zoom});
    img.complete ? fit() : img.addEventListener('load', fit);
  }
</script>
</body></html>`;
}
