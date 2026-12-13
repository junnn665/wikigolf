// 小物：DOM・保存・トースト・モーダル・効果音
export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* 保存できない環境 */ } },
  json(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } },
  setJson(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 無視 */ } },
};
export const ss = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch { /* 無視 */ } },
};

// 端末ごとのID（同じ端末なら再読みこみしても同じ人として戻れる）
export const PID = (() => {
  const q = new URLSearchParams(location.search).get('pid'); // テスト用
  if (q) return q;
  let p = ls.get('wg_pid');
  if (!p) { p = Math.random().toString(36).slice(2, 10) + Date.now().toString(36); ls.set('wg_pid', p); }
  return p;
})();
export const myName = () => ls.get('wg_name') || '';
export const saveName = (v) => ls.set('wg_name', String(v || '').slice(0, 10));

let toastTimer = 0;
export function toast(text, ms = 2200) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

/** モーダル：{ el, close } を返す */
export function openModal(html, { onClose } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal">${html}</div>`;
  document.body.appendChild(wrap);
  const close = () => { if (!wrap.isConnected) return; wrap.remove(); if (onClose) onClose(); };
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  return { el: wrap.querySelector('.modal'), close };
}

export function fmtTime(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// 乱数（シードつき）
export function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1e9) / 1e9; };
}
export const pick = (arr, r = Math.random) => arr[Math.floor(r() * arr.length)];

// ---------- 効果音（Web Audio で合成） ----------
let ac = null;
const soundOn = () => ls.get('wg_sound') !== '0';
function tone(freq, dur = 0.08, type = 'sine', vol = 0.12, delay = 0) {
  if (!soundOn()) return;
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    const t = ac.currentTime + delay;
    const o = ac.createOscillator(); const g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur + 0.02);
  } catch { /* 音が出せない環境 */ }
}
export const sfx = {
  click: () => tone(660, 0.05, 'triangle', 0.08),
  shot: () => { tone(300, 0.06, 'square', 0.06); tone(520, 0.08, 'triangle', 0.08, 0.05); },
  goal: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.18, 'triangle', 0.12, i * 0.1)),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, 0.2, 'sine', 0.1, i * 0.12)),
  ping: () => tone(880, 0.1, 'sine', 0.08),
};
export const toggleSound = () => { ls.set('wg_sound', soundOn() ? '0' : '1'); return soundOn(); };
export const isSoundOn = soundOn;
