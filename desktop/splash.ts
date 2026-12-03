// The small window shown while Photo Studio starts: each step, which one it's on, how long it has taken, and
// what to do if it's unusually slow. Steps are reported by the backend as it goes.

export type StepId = 'database' | 'server' | 'worker' | 'browser';

export const STEPS: { id: StepId; label: string }[] = [
  { id: 'database', label: 'Starting the database' },
  { id: 'server', label: 'Starting Photo Studio (and updating its database if needed)' },
  { id: 'worker', label: 'Starting the image worker' },
  { id: 'browser', label: 'Opening the Photo Studio window' },
];

/** The splash page. `update(step, detail)` is called on it as each step starts. */
export function splashHtml(version: string, preparedSeconds: number | null = null) {
  // Started straight after Photo Studio.exe unpacked this version (desktop/splash/Splash.cs showed that step,
  // in a window that looks just like this one): it carries on the same list, with that step done.
  const prepared = preparedSeconds !== null && Number.isFinite(preparedSeconds) ? Math.max(0, Math.round(preparedSeconds)) : null;
  const steps = JSON.stringify(prepared === null ? STEPS : [{ id: 'prepare', label: 'Getting Photo Studio ready' }, ...STEPS]);
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { margin: 0; height: 100vh; background: #262626; color: #ededed; box-shadow: inset 0 0 0 1px #474747; font: 13px/1.45 "Segoe UI", system-ui, sans-serif; display: grid; grid-template-rows: auto auto 1fr auto; gap: 12px; padding: 20px 22px; -webkit-app-region: drag; user-select: none; }
  h1 { margin: 0; font-size: 17px; font-weight: 600; display: flex; justify-content: space-between; align-items: baseline; }
  h1 span { font-size: 12px; font-weight: 400; opacity: .55; }
  .bar { height: 4px; border-radius: 2px; background: rgba(255,255,255,.1); overflow: hidden; }
  .bar i { display: block; height: 100%; width: 0; background: #3fb8a9; transition: width .4s ease; }
  ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 7px; align-content: start; }
  li { display: grid; grid-template-columns: 18px 1fr auto; gap: 8px; align-items: start; opacity: .45; }
  li.active, li.done { opacity: 1; }
  li .t { font-variant-numeric: tabular-nums; opacity: .6; font-size: 12px; }
  li .d { display: block; font-size: 12px; opacity: .65; }
  .mark { width: 14px; height: 14px; margin-top: 2px; border-radius: 50%; border: 2px solid rgba(255,255,255,.25); }
  li.done .mark { border: 0; background: #4fc47f; position: relative; }
  li.done .mark::after { content: ""; position: absolute; left: 4px; top: 2px; width: 4px; height: 7px; border: solid #1f1f1f; border-width: 0 2px 2px 0; transform: rotate(45deg); }
  li.active .mark { border-color: rgba(63,184,169,.3); border-top-color: #3fb8a9; animation: spin .8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .slow { font-size: 12px; opacity: .8; display: none; gap: 8px; }
  .slow.show { display: grid; }
  button { -webkit-app-region: no-drag; justify-self: start; background: #3a3a3a; color: #ededed; border: 1px solid #4a4a4a; border-radius: 6px; padding: 4px 10px; font: inherit; cursor: pointer; }
  </style></head><body>
  <h1>Photo Studio <span>v${version}</span></h1>
  <div class="bar" role="progressbar" aria-label="Starting"><i id="bar"></i></div>
  <ol id="steps"></ol>
  <div class="slow" id="slow"><span id="slowText"></span><button id="logs" style="display:none">Open log folder</button></div>
  <script>
  const STEPS = ${steps};
  const started = Date.now();
  const PREPARED = ${prepared === null ? 'null' : prepared};
  let current = PREPARED === null ? -1 : 0, stepStart = PREPARED === null ? Date.now() : Date.now() - PREPARED * 1000;
  const details = {};
  const fmt = (ms) => { const s = Math.floor(ms / 1000); return s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + String(s % 60).padStart(2, '0') + 's'; };
  const took = {};
  function render() {
    document.getElementById('steps').innerHTML = STEPS.map((s, i) => {
      const cls = i < current ? 'done' : i === current ? 'active' : '';
      const t = i < current ? (took[s.id] ?? '') : i === current ? fmt(Date.now() - stepStart) : '';
      return '<li class="' + cls + '"><span class="mark"></span><span>' + s.label + (details[s.id] && i === current ? '<span class="d">' + details[s.id] + '</span>' : '') + '</span><span class="t">' + t + '</span></li>';
    }).join('');
    const total = Date.now() - started;
    const done = Math.max(0, current) / STEPS.length;
    const within = current >= 0 ? Math.min(0.9, (Date.now() - stepStart) / 60000) / STEPS.length : 0;
    document.getElementById('bar').style.width = Math.round((done + within) * 100) + '%';
    const slow = document.getElementById('slow');
    if (total > 40000) {
      slow.classList.add('show');
      document.getElementById('slowText').textContent = total > 120000
        ? 'This is taking much longer than usual (' + fmt(total) + '). If it doesn\\'t move on, the log folder shows why.'
        : 'Taking a little longer than usual. The first start after installing or updating can take a minute or two while Windows checks the new files.';
      if (total > 120000) document.getElementById('logs').style.display = '';
    }
  }
  window.update = (id, detail) => {
    const i = STEPS.findIndex((s) => s.id === id);
    if (i < 0) return;
    if (i !== current) {
      if (current >= 0) took[STEPS[current].id] = fmt(Date.now() - stepStart);
      for (let j = current + 1; j < i; j++) took[STEPS[j].id] = '';
      current = i;
      stepStart = Date.now();
    }
    if (detail) details[id] = detail;
    render();
  };
  document.getElementById('logs').onclick = () => { location.href = 'photostudio://open-logs'; };
  setInterval(render, 500);
  render();
  </script></body></html>`;
}
