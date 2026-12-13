// 起動・画面の切りかえ・ひとり／COM対戦・きろく
import { $, esc, ls, sleep, toast, sfx, openModal, fmtTime, toggleSound, isSoundOn } from './util.js';
import { Play } from './play.js';
import { Com, COM_LEVELS } from './com.js';
import { renderPicker, newTopic, finalize } from './picker.js';
import { dailyPair, dailyKey } from './topics.js';
import * as wiki from './wiki.js';
import { Online } from './net.js';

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
  el.textContent = 'ショット！'; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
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
  const wins = list.filter((r) => r.res === 'win').length;
  const vs = list.filter((r) => r.res).length;
  const best = goals.length ? Math.min(...goals.map((r) => r.strokes)) : null;
  const avg = goals.length ? (goals.reduce((a, r) => a + r.strokes, 0) / goals.length).toFixed(1) : '-';
  const modeName = { solo: '練習', com: 'COM', online: 'フレンド', daily: '今日のお題' };
  $('rec-body').innerHTML = `<div class="stats">
      <div><small>プレイ</small><b>${list.length}</b></div>
      <div><small>カップイン</small><b>${goals.length}</b></div>
      <div><small>平均打数</small><b>${avg}</b></div>
      <div><small>最少打数</small><b>${best == null ? '-' : best}</b></div>
      <div><small>対戦の勝ち</small><b>${wins}<span>/${vs}</span></b></div>
    </div>
    <div class="panel"><h3>さいきんのプレイ</h3>${list.length ? `<ul class="hist">${list.slice(0, 40).map((r) => `<li class="${r.done ? '' : 'out'}">
      <span class="md">${esc(modeName[r.mode] || '')}${r.res ? ` <i class="r ${r.res}">${{ win: '勝ち', lose: '負け', draw: '引き分け' }[r.res] || esc(r.res)}</i>` : ''}</span>
      <span class="tp">${esc(r.start)} → ${esc(r.goal)}</span>
      <b>${r.done ? `${r.strokes}打` : 'ギブアップ'}</b></li>`).join('')}</ul>` : '<p class="muted center">まだ記録がありません</p>'}</div>`;
}

// ---------- 結果画面 ----------
/**
 * rows: [{ name, icon, strokes, done, gaveUp, ms, path, me, rank }]
 */
export function showResult({ title, cls = '', sub = '', topic, rows, buttons }) {
  show('result');
  $('res-head').className = `res-head ${cls}`;
  $('res-head').innerHTML = `<div class="res-title">${title}</div>${sub ? `<div class="res-sub">${sub}</div>` : ''}
    <div class="res-topic"><span class="tag s">START</span>${esc(topic.start)} <span class="arrow">→</span> <span class="tag g">GOAL</span>${esc(topic.goal)}</div>`;
  $('res-body').innerHTML = rows.map((r) => `<div class="res-row ${r.me ? 'me' : ''} ${r.done ? '' : 'out'}">
      <div class="rr-top">${r.rank ? `<span class="rank r${r.rank}">${r.rank}</span>` : ''}<span class="nm">${esc(r.icon || '')} ${esc(r.name)}</span>
        <b class="sc ${r.done ? '' : 'no'}">${r.done ? `${r.strokes}<small>打</small>` : r.timeUp ? '時間切れ' : 'ギブアップ'}</b>${r.ms != null && r.done ? `<span class="tm">${fmtTime(r.ms)}</span>` : ''}</div>
      <details ${r.me || rows.length <= 2 ? 'open' : ''}><summary>ルートを見る（${(r.path || []).length - 1}打）</summary>
        <ol class="route">${(r.path || []).map((t) => `<li><a href="${esc(wiki.wikiUrl(t))}" target="_blank" rel="noopener">${esc(t)}</a></li>`).join('')}</ol></details>
    </div>`).join('');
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
  return `⛳ ウィキゴルフ\n${topic.start} → ${topic.goal}\n${st.done ? `${st.strokes}打でカップイン！` : 'ギブアップ…'}\n${st.path.join(' › ')}\n${location.origin}${location.pathname}`;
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
  $('setup-title').textContent = m === 'com' ? '🤖 COMと対戦' : '🏌️ ひとりで練習';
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
    toast(err.message && /[ぁ-ん]/.test(err.message) ? err.message : '通信できませんでした。電波を確認してね');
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
  const g = { mode: m, topic: t, com: null, play: null, comPulse: 0 };
  game = g;
  if (m === 'com') {
    g.com = new Com({
      start: t.start, goal: t.goal, level: comLevel, strict: t.strict,
      onMove: (c) => {
        g.comPulse = Date.now();
        if (g.play) g.play.renderRivals();
        if (c.done && !g.play.done && !g.play.gaveUp) toast(`${lv.icon} COMが${c.strokes}打でカップイン！`, 3000);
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
    start: t.start, goal: t.goal, strict: t.strict,
    rivals: () => (g.com ? [{ name: `COM（${lv.name}）`, icon: lv.icon, strokes: g.com.strokes, cur: g.com.cur, done: g.com.done, gaveUp: g.com.gaveUp, pulse: Date.now() - g.comPulse < 900 }] : []),
    onFinish: (st) => {
      if (g.com && !g.com.done && !g.com.gaveUp) {
        g.com.rush();
        g.wait = openModal(`<h2>${st.done ? `⛳ カップイン！ ${st.strokes}打` : '🏳 ギブアップ'}</h2><p class="center">COMの結果を待っています…<br><small class="muted">（早送り中）</small></p>`);
      }
      checkEnd(g);
    },
  });
  if (g.com) g.com.run();
}

function checkEnd(g) {
  if (game !== g || !g.play) return;
  const p = g.play;
  if (!p.done && !p.gaveUp) return;
  if (g.com && !g.com.done && !g.com.gaveUp) return;
  const st = p.state();
  const t = g.topic;
  if (g.wait) { g.wait.close(); g.wait = null; }
  const again = { label: '🔁 同じお題でもう一回', cls: '', fn: () => startLocal(g.mode, t) };
  const next = { label: '⛳ 次のお題', cls: 'primary', fn: () => { topic = newTopic(topic.kind === 'custom' ? 'normal' : topic.kind); openSetup(g.mode); } };
  const share = { label: '📤 結果をシェア', cls: '', fn: () => shareResult(shareText(t, st)) };
  const home = { label: '🏠 ホーム', cls: 'ghost', fn: () => { endGame(); show('home'); } };
  const meRow = { name: 'あなた', icon: '🏌️', strokes: st.strokes, done: st.done, gaveUp: st.gaveUp, timeUp: p.timeUp, ms: st.ms, path: st.path, me: true };
  if (g.mode === 'com') {
    const c = g.com;
    const lv = COM_LEVELS[c.level];
    const comRow = { name: `COM（${lv.name}）`, icon: lv.icon, strokes: c.strokes, done: c.done, gaveUp: c.gaveUp, path: c.path };
    let res;
    if (st.done && (!c.done || st.strokes < c.strokes)) res = 'win';
    else if (c.done && (!st.done || c.strokes < st.strokes)) res = 'lose';
    else res = 'draw';
    meRow.rank = res === 'lose' ? 2 : 1;
    comRow.rank = res === 'win' ? 2 : 1;
    if (res === 'win') sfx.goal(); else if (res === 'lose') sfx.lose();
    addRecord({ mode: 'com', start: t.start, goal: t.goal, strokes: st.strokes, done: st.done, res, ms: st.ms });
    showResult({
      title: { win: '🏆 あなたの勝ち！', lose: '😣 COMの勝ち…', draw: '🤝 引き分け' }[res], cls: res, topic: t,
      sub: res === 'draw' && !st.done ? 'どちらもたどり着けませんでした' : '',
      rows: res === 'lose' ? [comRow, meRow] : [meRow, comRow],
      buttons: [next, again, share, home],
    });
  } else {
    addRecord({ mode: g.mode, start: t.start, goal: t.goal, strokes: st.strokes, done: st.done, ms: st.ms });
    let sub = '';
    if (g.mode === 'daily' && st.done) {
      const k = dailyKey();
      const d = ls.json('wg_daily', {});
      const prev = d[k];
      if (prev == null || st.strokes < prev) { d[k] = st.strokes; ls.setJson('wg_daily', d); sub = prev == null ? '今日のきろくを保存しました' : `自己ベスト更新！（前は${prev}打）`; } else sub = `今日のベストは${prev}打`;
      renderDailySub();
    }
    showResult({
      title: st.done ? `⛳ ${st.strokes}打でカップイン！` : '🏳 ギブアップ', cls: st.done ? 'win' : 'lose', sub, topic: t,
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

$('sound-btn').addEventListener('click', () => { const on = toggleSound(); $('sound-btn').textContent = on ? '🔊' : '🔇'; sfx.click(); });
$('sound-btn').textContent = isSoundOn() ? '🔊' : '🔇';

// プレイ中に戻る操作で抜けないように確認
window.addEventListener('beforeunload', (e) => {
  if (document.body.dataset.screen === 'play') { e.preventDefault(); e.returnValue = ''; }
});

renderDailySub();
show('home');
online = new Online({ show, countdown, showResult, addRecord, shareText, shareResult, endLocal: endGame });
window.__wg = { get game() { return game; }, online, startLocal };
