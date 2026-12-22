// リプレイ（#10）：みんなのショットを時間の順に再生する
import { esc, openModal, fmtTime, sfx } from './util.js?v=12';

/** 時刻 t（開始からのms）での位置 */
function at(run, t) {
  const times = run.times || [];
  const n = times.filter((x) => x <= t).length;
  const log = run.log || [];
  // OB（o）は記事が変わらない
  let idx = 0;
  for (let i = 0; i < n; i++) if (log[i] !== 'o') idx++;
  const path = run.path || [];
  const cur = path[Math.min(idx, path.length - 1)] || '';
  const fin = n >= times.length;
  return { n, cur, done: fin && run.done, gaveUp: fin && !run.done && t > (times[times.length - 1] || 0), last: n ? times[n - 1] : -1e9, kind: n ? log[n - 1] : '' };
}

/**
 * runs: [{ name, me, path, times, log, done }]
 */
export function openReplay(runs, { goal = '' } = {}) {
  const list = runs.filter((r) => Array.isArray(r.path) && r.path.length);
  if (!list.some((r) => (r.times || []).length)) {
    const m = openModal('<h2>リプレイ</h2><p class="center muted">再生できる記録がありません</p><div class="btns"><button class="btn primary" data-a="close">とじる</button></div>');
    m.el.querySelector('[data-a=close]').onclick = () => m.close();
    return;
  }
  const T = Math.max(...list.map((r) => (r.times || []).slice(-1)[0] || 0)) + 1500;
  let t = 0; let speed = 5; let playing = true; let timer = 0; let lastTick = 0;
  const m = openModal(`<h2>リプレイ<small>みんなの動きを時間の順に再生します</small></h2>
    <div class="rp-time"><b id="rp-clock">0:00</b><span>/ ${fmtTime(T)}</span></div>
    <input type="range" class="rp-range" id="rp-range" min="0" max="${T}" step="100" value="0" aria-label="再生位置">
    <div class="row rp-ctl"><button class="btn small" data-a="toggle" id="rp-toggle">一時停止</button>
      <div class="seg" id="rp-speed">${[2, 5, 10, 20].map((x) => `<button data-sp="${x}" class="${x === speed ? 'on' : ''}">×${x}</button>`).join('')}</div></div>
    <ul class="rp-list" id="rp-list"></ul>
    <div class="btns"><button class="btn ghost" data-a="close">とじる</button></div>`, { onClose: () => clearInterval(timer) });
  const draw = () => {
    const el = m.el.querySelector('#rp-list');
    if (!el) return;
    m.el.querySelector('#rp-clock').textContent = fmtTime(t);
    m.el.querySelector('#rp-range').value = String(Math.round(t));
    const rows = list.map((r) => ({ r, p: at(r, t) }));
    rows.sort((a, b) => (b.p.done - a.p.done) || (a.p.done ? a.p.n - b.p.n : 0));
    el.innerHTML = rows.map(({ r, p }) => {
      const fresh = t - p.last < 700 * Math.max(1, speed / 5);
      const hit = p.done && goal;
      return `<li class="${r.me ? 'me' : ''} ${p.done ? 'done' : ''} ${fresh ? 'fresh' : ''}"><span class="rp-nm">${esc(r.name)}</span>
        <span class="rp-st">${p.n}打</span><span class="rp-cur">${hit ? '⛳ CUP IN' : p.gaveUp ? '🏳 ここまで' : `${p.kind === 'o' && fresh ? 'OB！ ' : ''}${esc(p.cur)}`}</span></li>`;
    }).join('');
  };
  const tick = () => {
    const now = performance.now();
    const dt = lastTick ? now - lastTick : 0;
    lastTick = now;
    if (!playing) return;
    const prev = t;
    t = Math.min(T, t + dt * speed);
    if (list.some((r) => (r.times || []).some((x) => x > prev && x <= t))) sfx.shot();
    if (t >= T) { playing = false; m.el.querySelector('#rp-toggle').textContent = 'もう一度'; }
    draw();
  };
  timer = setInterval(tick, 100);
  m.el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.a === 'close') { m.close(); return; }
    if (b.dataset.sp) {
      speed = +b.dataset.sp;
      m.el.querySelectorAll('#rp-speed button').forEach((x) => x.classList.toggle('on', x === b));
      return;
    }
    if (b.dataset.a === 'toggle') {
      if (t >= T) t = 0;
      playing = !playing;
      lastTick = 0;
      b.textContent = playing ? '一時停止' : '再生';
    }
  });
  m.el.querySelector('#rp-range').addEventListener('input', (e) => { t = +e.target.value; draw(); });
  draw();
}
