// 起動・画面の切りかえ・ひとり／COM対戦・きろく
import { $, esc, ls, sleep, toast, sfx, openModal, fmtTime, toggleSound, isSoundOn } from './util.js';
import { Play } from './play.js';
import { Com, COM_LEVELS } from './com.js';
import { renderPicker, newTopic, finalize } from './picker.js';
import { dailyPair, dailyKey } from './topics.js';
import * as wiki from './wiki.js';
import { Online } from './net.js';
import { parWithTimeout, toPar, scoreName } from './golf.js';

const SCREENS = ['home', 'setup', 'play', 'result', 'records', 'howto', 'online', 'lobby'];
export function show(id) {
  SCREENS.forEach((s) => $(s).classList.toggle('hidden', s !== id));
  document.body.dataset.screen = id;
  window.scrollTo(0, 0);
}

export async function countdown(n = 3) {
  const el = $('countdown');
  el.classList.remove('hidden');
  for (let i = n; i > 0; i--) { el.textContent = i; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); sfx.ping(); await sleep(800); }
  el.textContent = 'TEE OFF'; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
  await sleep(500);
  el.classList.add('hidden');
}

// ---------- きろく ----------
const records = () => ls.json('wg_records', []);
export function addRecord(r) {
  const list = records();
  list.unshift({ ...r, t: Date.now() });
  ls.setJson('wg_records', list.slice(0, 100));
}

function renderRecords() {
  const list = records();
  const goals = list.filter((r) => r.done);
  const withPar = goals.filter((r) => r.par != null);
  const wins = list.filter((r) => r.res === 'win').length;
  const vs = list.filter((r) => r.res).length;
  const best = goals.length ? Math.min(...goals.map((r) => r.strokes)) : null;
  const avg = withPar.length ? withPar.reduce((a, r) => a + (r.strokes - r.par), 0) / withPar.length : null;
  const birdies = withPar.filter((r) => r.strokes < r.par).length;
  const modeName = { solo: '練習', com: 'COM', online: 'フレンド', daily: '今日のホール' };
  const fmtAvg = avg == null ? '–' : avg === 0 ? 'E' : `${avg > 0 ? '+' : '−'}${Math.abs(avg).toFixed(1)}`;
  $('rec-body').innerHTML = `<div class="stats">
      <div><small>ROUNDS</small><b>${list.length}</b><i>プレイ</i></div>
      <div><small>CUP IN</small><b>${goals.length}</b><i>カップイン</i></div>
      <div><small>AVG</small><b>${fmtAvg}</b><i>平均（対パー）</i></div>
      <div><small>BEST</small><b>${best == null ? '–' : best}</b><i>最少打数</i></div>
      <div><small>BIRDIE+</small><b>${birdies}</b><i>バーディー以上</i></div>
      <div><small>WINS</small><b>${wins}<span>/${vs}</span></b><i>対戦の勝ち</i></div>
    </div>
    <div class="card"><div class="card-h"><span>#</span><span>ホール</span><span>PAR</span><span>打</span><span>スコア</span></div>
    ${list.length ? list.slice(0, 40).map((r, i) => {
      const d = r.done && r.par != null ? toPar(r.strokes, r.par) : '';
      const nm = r.done ? scoreName(r.strokes, r.par) : null;
      return `<div class="card-r ${r.done ? '' : 'out'}"><span class="no">${list.length - i}</span>
        <span class="tp">${esc(r.start)} → ${esc(r.goal)}<small>${esc(modeName[r.mode] || '')}${r.res ? `・${{ win: '勝ち', lose: '負け', draw: '引き分け' }[r.res] || ''}` : ''}</small></span>
        <span>${r.par == null ? '–' : r.par}</span><span class="s">${r.done ? r.strokes : '–'}</span>
        <span class="d ${nm ? nm.cls : ''}">${r.done ? (d || '○') : 'GU'}</span></div>`;
    }).join('') : '<p class="muted center">まだ記録がありません</p>'}</div>`;
}

// ---------- 結果画面 ----------
/**
 * rows: [{ name, icon, strokes, done, gaveUp, ms, path, me, rank }]
 */
export function showResult({ title, en = '', cls = '', sub = '', topic, par = null, rows, buttons }) {
  show('result');
  $('res-head').className = `res-head ${cls}`;
  $('res-head').innerHTML = `${en ? `<div class="res-en">${esc(en)}</div>` : ''}<div class="res-title">${title}</div>${sub ? `<div class="res-sub">${sub}</div>` : ''}
    <div class="res-topic"><span class="k">TEE</span>${esc(topic.start)}<span class="arr">→</span><span class="k pin">PIN</span>${esc(topic.goal)}<span class="par">PAR ${par == null ? '–' : par}</span></div>`;
  $('res-body').innerHTML = `<div class="board-h">FINAL LEADERBOARD</div>` + rows.map((r) => {
    const d = r.done ? toPar(r.strokes, par) : '';
    return `<div class="res-row ${r.me ? 'me' : ''} ${r.done ? '' : 'out'}">
      <div class="rr-top"><span class="pos">${r.rank || '–'}</span><span class="nm">${esc(r.name)}</span>
        <b class="sc ${r.done ? '' : 'no'}">${r.done ? `${r.strokes}<small>打</small>` : r.timeUp ? '時間切れ' : 'ギブアップ'}</b>
        <span class="tp ${d.startsWith('−') ? 'under' : ''}">${d}</span></div>
      <details ${r.me || rows.length <= 2 ? 'open' : ''}><summary>ショットの記録${r.ms != null && r.done ? ` ・ ${fmtTime(r.ms)}` : ''}</summary>
        <ol class="route">${(r.path || []).map((t) => `<li><a href="${esc(wiki.wikiUrl(t))}" target="_blank" rel="noopener">${esc(t)}</a></li>`).join('')}</ol></details>
    </div>`;
  }).join('');
  const box = $('res-btns');
  box.innerHTML = '';
  for (const b of buttons) {
    const el = document.createElement('button');
    el.className = `btn big ${b.cls || ''}`;
    el.textContent = b.label;
    el.onclick = () => { sfx.click(); b.fn(el); };
    box.appendChild(el);
  }
}

export function shareText(topic, st) {
  const pr = topic.par != null ? ` (PAR ${topic.par})` : '';
  const nm = st.done ? scoreName(st.strokes, topic.par) : null;
  return `⛳ ウィキゴルフ\n${topic.start} → ${topic.goal}${pr}\n${st.done ? `${st.strokes}打 ${nm.ja}${topic.par != null ? `（${toPar(st.strokes, topic.par)}）` : ''}` : 'ギブアップ…'}\n${st.path.join(' › ')}\n${location.origin}${location.pathname}`;
}
export async function shareResult(text) {
  try { if (navigator.share) { await navigator.share({ text }); return; } } catch { return; }
  try { await navigator.clipboard.writeText(text); toast('結果をコピーしました'); } catch { prompt('コピーしてね', text); }
}

// ---------- ひとり／COM ----------
let mode = 'com';
let comLevel = ls.get('wg_com') || 'normal';
let topic = newTopic('normal');
let game = null; // { play, com }

function openSetup(m) {
  mode = m;
  $('setup-title').textContent = m === 'com' ? 'COM と対戦' : 'ひとりで練習';
  $('setup-com').classList.toggle('hidden', m !== 'com');
  $('com-seg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === comLevel));
  renderPicker($('setup-topic'), topic);
  show('setup');
}

$('com-seg').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  sfx.click();
  comLevel = b.dataset.v;
  ls.set('wg_com', comLevel);
  $('com-seg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
});

$('setup-start').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  sfx.click();
  btn.disabled = true;
  const old = btn.textContent;
  btn.textContent = 'お題を確認中…';
  try {
    const t = await finalize(topic);
    await startLocal(mode, t);
  } catch (err) {
    console.error(err); toast(err.message && /[ぁ-ん]/.test(err.message) ? err.message : '通信できませんでした。電波を確認してね');
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
});

function endGame() {
  if (!game) return;
  game.play.destroy();
  if (game.com) game.com.stop();
  if (game.wait) game.wait.close();
  game = null;
}

async function startLocal(m, t) {
  endGame();
  const lv = COM_LEVELS[comLevel];
  const g = { mode: m, topic: t, com: null, play: null, comPulse: 0, par: t.par == null ? null : t.par };
  game = g;
  if (g.par == null) parWithTimeout(t.start, t.goal, 15000).then((p) => { if (p == null || game !== g) return; g.par = p; t.par = p; if (g.play) g.play.setPar(p); });
  if (m === 'com') {
    g.com = new Com({
      start: t.start, goal: t.goal, level: comLevel, strict: t.strict,
      onMove: (c) => {
        g.comPulse = Date.now();
        if (g.play) g.play.renderRivals();
        if (c.done && !g.play.done && !g.play.gaveUp) toast(`COMが${c.strokes}打でカップイン`, 3000);
      },
      onFinish: () => checkEnd(g),
    });
    g.com.prepare();
  }
  await countdown();
  if (game !== g) return;
  show('play');
  $('pl-stamp').classList.add('hidden');
  g.play = new Play({
    start: t.start, goal: t.goal, strict: t.strict, par: g.par, hole: (records().length % 18) + 1,
    rivals: () => (g.com ? [{ name: `COM（${lv.name}）`, strokes: g.com.strokes, cur: g.com.cur, done: g.com.done, gaveUp: g.com.gaveUp, pulse: Date.now() - g.comPulse < 900 }] : []),
    onFinish: (st) => {
      if (g.com && !g.com.done && !g.com.gaveUp) {
        g.com.rush();
        setTimeout(() => { if (game === g && !g.ended) g.wait = openModal(`<h2>${st.done ? `CUP IN ・ ${st.strokes}打` : 'ギブアップ'}</h2><p class="center">COMのプレイを待っています…<br><small class="muted">（早送り中）</small></p>`); }, st.done ? 2300 : 0);
      }
      setTimeout(() => checkEnd(g), st.done ? 2300 : 0);
    },
  });
  if (g.com) g.com.run();
}

function checkEnd(g) {
  if (game !== g || !g.play) return;
  const p = g.play;
  if (!p.done && !p.gaveUp) return;
  if (g.com && !g.com.done && !g.com.gaveUp) return;
  if (g.ended) return;
  g.ended = true;
  const st = p.state();
  const t = g.topic;
  const par = g.par;
  t.par = par;
  if (g.wait) { g.wait.close(); g.wait = null; }
  const again = { label: '同じホールをもう一回', cls: '', fn: () => startLocal(g.mode, t) };
  const next = { label: '次のホールへ', cls: 'primary', fn: () => { topic = newTopic(topic.kind === 'custom' ? 'normal' : topic.kind); openSetup(g.mode); } };
  const share = { label: '結果をシェア', cls: '', fn: () => shareResult(shareText(t, st)) };
  const home = { label: 'クラブハウスへ（ホーム）', cls: 'ghost', fn: () => { endGame(); show('home'); } };
  const meRow = { name: 'あなた', strokes: st.strokes, done: st.done, gaveUp: st.gaveUp, timeUp: p.timeUp, ms: st.ms, path: st.path, me: true };
  if (g.mode === 'com') {
    const c = g.com;
    const lv = COM_LEVELS[c.level];
    const comRow = { name: `COM（${lv.name}）`, strokes: c.strokes, done: c.done, gaveUp: c.gaveUp, path: c.path };
    let res;
    if (st.done && (!c.done || st.strokes < c.strokes)) res = 'win';
    else if (c.done && (!st.done || c.strokes < st.strokes)) res = 'lose';
    else res = 'draw';
    meRow.rank = res === 'lose' ? 2 : 1;
    comRow.rank = res === 'win' ? 2 : 1;
    if (res === 'win') sfx.goal(); else if (res === 'lose') sfx.lose();
    addRecord({ mode: 'com', start: t.start, goal: t.goal, strokes: st.strokes, done: st.done, res, ms: st.ms, par });
    const nm = st.done ? scoreName(st.strokes, par) : null;
    showResult({
      title: { win: 'あなたの勝ち', lose: 'COMの勝ち', draw: '引き分け' }[res], en: { win: 'WINNER', lose: 'DEFEAT', draw: 'TIE' }[res], cls: res, topic: t, par,
      sub: !st.done ? (res === 'draw' ? 'どちらもたどり着けませんでした' : 'カップインならず') : `${nm.ja}（${st.strokes}打${par != null ? `・${toPar(st.strokes, par)}` : ''}）`,
      rows: res === 'lose' ? [comRow, meRow] : [meRow, comRow],
      buttons: [next, again, share, home],
    });
  } else {
    meRow.rank = st.done ? 1 : null;
    addRecord({ mode: g.mode, start: t.start, goal: t.goal, strokes: st.strokes, done: st.done, ms: st.ms, par });
    let sub = '';
    if (g.mode === 'daily' && st.done) {
      const k = dailyKey();
      const d = ls.json('wg_daily', {});
      const prev = d[k];
      if (prev == null || st.strokes < prev) { d[k] = st.strokes; ls.setJson('wg_daily', d); sub = prev == null ? '今日のきろくを保存しました' : `自己ベスト更新！（前は${prev}打）`; } else sub = `今日のベストは${prev}打`;
      renderDailySub();
    }
    showResult({
      title: st.done ? scoreName(st.strokes, par).ja : 'ギブアップ', en: st.done ? scoreName(st.strokes, par).en : 'NO RETURN', cls: st.done ? 'win' : 'lose', topic: t, par,
      sub: [st.done ? `${st.strokes}打${par != null ? `・${toPar(st.strokes, par)}` : ''}` : '', sub].filter(Boolean).join(' ・ '),
      rows: [meRow],
      buttons: g.mode === 'daily' ? [share, again, home] : [next, again, share, home],
    });
  }
}

async function startDaily(btn) {
  const p = dailyPair();
  btn.disabled = true;
  try {
    const t = await finalize({ kind: 'normal', ...p, strict: false });
    await startLocal('daily', t);
  } catch { toast('通信できませんでした。電波を確認してね'); } finally { btn.disabled = false; }
}
function renderDailySub() {
  const p = dailyPair();
  const best = ls.json('wg_daily', {})[dailyKey()];
  $('daily-sub').textContent = `${p.start} → ${p.goal}${best != null ? `（ベスト ${best}打）` : ''}`;
}

// ---------- ナビゲーション ----------
let online = null;
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-go]');
  if (!b) return;
  sfx.click();
  const to = b.dataset.go;
  if (to === 'setup-com') openSetup('com');
  else if (to === 'setup-solo') openSetup('solo');
  else if (to === 'daily') startDaily(b);
  else if (to === 'records') { renderRecords(); show('records'); }
  else if (to === 'online') online.open();
  else show(to);
});

const SPK = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/>';
const drawSound = () => { $('sound-btn').innerHTML = `${SPK}${isSoundOn() ? '<path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>' : '<path d="M17 9l5 6M22 9l-5 6"/>'}</svg>`; };
$('sound-btn').addEventListener('click', () => { toggleSound(); drawSound(); sfx.click(); });
drawSound();

// プレイ中に戻る操作で抜けないように確認
window.addEventListener('beforeunload', (e) => {
  if (document.body.dataset.screen === 'play') { e.preventDefault(); e.returnValue = ''; }
});

renderDailySub();
show('home');
online = new Online({ show, countdown, showResult, addRecord, shareText, shareResult, endLocal: endGame });
window.__wg = { get game() { return game; }, online, startLocal };
