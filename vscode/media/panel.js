// The choices panel's page. The extension posts the whole state; this draws it and says what was clicked or typed.
const vscode = acquireVsCodeApi();
const $ = (id) => document.getElementById(id);
const BARS = { strong: 3, likely: 2, maybe: 1 };
const make = (tag, className, ...inside) => { const e = document.createElement(tag); if (className) e.className = className; e.append(...inside); return e; };
let drawn = 0;

function row(r, t, i, current) {
  const bars = make('span', 'bars', ...[1, 2, 3].map((n) => make('i', n <= BARS[r.confidence] ? 'on' : '')));
  bars.setAttribute('aria-hidden', 'true');
  const b = make('button', 'choice', make('strong', '', r.name), make('span', 'conf', r.confidence[0].toUpperCase() + r.confidence.slice(1), bars), make('span', 'why', r.why), make('span', 'at', r.at));
  b.type = 'button'; b.dataset.at = `${t},${i}`; b.title = r.at;
  b.setAttribute('aria-current', String(current?.[0] === t && current[1] === i));
  b.onclick = () => vscode.postMessage({ type: 'open', at: [t, i] });
  return b;
}

addEventListener('message', ({ data: s }) => {
  if (!s) return;
  const held = document.activeElement?.dataset?.at;
  $('turns').replaceChildren(...s.turns.map((turn, t) => make('section', '', make('h2', '', turn.phrase), ...turn.rows.map((r, i) => row(r, t, i, s.current)),
    ...(turn.rows.length ? [] : [make('p', 'none', 'Haiku found nothing that fits.')]))));
  $('follow').hidden = !s.turns.length;
  $('phrase').readOnly = Boolean(s.busy);
  $('say').textContent = s.busy || s.problem; $('say').className = s.busy ? 'busy' : 'problem';
  if (s.turns.length > drawn && s.turns.length > 1) $('turns').lastElementChild.scrollIntoView({ block: 'start' });
  // A phrase that was answered is done with; one that failed stays to be tried again
  if (s.turns.length !== drawn) $('phrase').value = '';
  drawn = s.turns.length;
  if (held) document.querySelector(`[data-at="${held}"]`)?.focus();
});
$('follow').onsubmit = (e) => { e.preventDefault(); const phrase = $('phrase').value.trim(); if (phrase && !$('phrase').readOnly) vscode.postMessage({ type: 'ask', phrase }); };
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { vscode.postMessage({ type: 'stop' }); return; }
  if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.target === $('phrase')) return;
  const all = [...document.querySelectorAll('.choice')];
  const now = all.indexOf(document.activeElement);
  const next = all[(now < 0 ? all.findIndex((b) => b.getAttribute('aria-current') === 'true') : now) + (e.key === 'ArrowDown' ? 1 : -1)];
  if (next) { e.preventDefault(); next.focus(); next.click(); }
});
vscode.postMessage({ type: 'ready' });
