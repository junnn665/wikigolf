// 起動・画面の切りかえ・ひとり／COM対戦・ラウンド・今日のホール・コース・図鑑・きろく
import { $, esc, ls, sleep, toast, sfx, openModal, fmtTime, toggleSound, isSoundOn, PID } from './util.js';
import { Play, shotSquares } from './play.js';
import { Com, COM_LEVELS } from './com.js';
import { renderPicker, newTopic, nextTopic, finalize } from './picker.js';
import { dailyPair, dailyKey, GENRES } from './topics.js';
import * as wiki from './wiki.js';
import { Online } from './net.js';
import { prepareHole, deepShortest, toPar, scoreName, handicap, fmtHcp, rating, gradeName } from './golf.js';
import { caddieReview, routeMap } from './review.js';
import * as social from './social.js';

const SCREENS = ['home', 'setup', 'play', 'result', 'records', 'howto', 'online', 'lobby', 'daily', 'courses', 'dex', 'spectate'];
export function show(id) {
  SCREENS.forEach((s) => $(s) && $(s).classList.toggle('hidden', s !== id));
  document.body.dataset.screen = id;
  window.scrollTo(0, 0);
  if (id === 'home') renderHome();
}

export async function countdown(n = 3) {
  const el = $('countdown');
  el.classList.remove('hidden');
  for (let i = n; i > 0; i--) { el.textContent = i; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); sfx.ping(); await sleep(800); }
  el.textContent = 'TEE OFF'; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
  await sleep(500);
  el.classList.add('hidden');
}

/** ホールの紹介（中継のホール紹介風） */
export async function holeIntro({ hole, total, start, goal, par, exact, hazards, ms = 2200 }) {
  const el = $('intro');
  el.innerHTML = `<div class="in-card">
    <div class="in-hole"><small>HOLE</small><b>${hole}</b>${total > 1 ? `<i>/ ${total}</i>` : ''}</div>
    <div class="in-par">PAR ${par == null ? '–' : par}${par != null && !exact ? '<small>（推定）</small>' : ''}</div>
    <div class="in-topic"><div><span class="k">TEE</span><b>${esc(start)}</b></div><div class="in-line"></div><div><span class="k pin">PIN</span><b>${esc(goal)}</b></div></div>
    ${hazards && hazards.length ? `<div class="in-hz"><span class="k ob">OB</span>${hazards.map(esc).join('・')}</div>` : ''}
  </div>`;
  el.classList.remove('hidden');
  await sleep(ms);
  el.classList.add('hidden');
}

function loading(text) {
  const el = $('intro');
  if (!text) { el.classList.add('hidden'); return; }
  el.innerHTML = `<div class="in-card"><div class="ball"></div><p class="in-load">${esc(text)}</p></div>`;
  el.classList.remove('hidden');
}

// ---------- きろく ----------
const records = () => ls.json('wg_records', []);
export function addRecord(r) {
  const list = records();
  list.unshift({ ...r, t: Date.now() });
  ls.setJson('wg_records', list.slice(0, 200));
}
const fmtD = (d) => (d === 0 ? 'E' : d > 0 ? `+${d}` : `−${-d}`);

function renderRecords() {
  const list = records();
  const goals = list.filter((r) => r.done);
  const withPar = goals.filter((r) => r.par != null);
  const wins = list.filter((r) => r.res === 'win').length;
  const vs = list.filter((r) => r.res).length;
  const pts = goals.map((r) => rating(r.strokes, r.par, r.ms)).filter(Boolean).map((x) => x.pts);
  const best = pts.length ? Math.max(...pts) : null;
  const avg = withPar.length ? withPar.reduce((a, r) => a + (r.strokes - r.par), 0) / withPar.length : null;
  const birdies = withPar.filter((r) => r.strokes < r.par).length;
  const modeName = { solo: '練習', com: 'COM', online: 'フレンド', daily: '今日のホール', course: 'コース', team: 'チーム' };
  const fmtAvg = avg == null ? '–' : avg === 0 ? 'E' : `${avg > 0 ? '+' : '−'}${Math.abs(avg).toFixed(1)}`;
  $('rec-body').innerHTML = `<div class="stats">
      <div><small>HANDICAP</small><b>${fmtHcp(handicap(list))}</b><i>ハンディキャップ</i></div>
      <div><small>AVG</small><b>${fmtAvg}</b><i>平均（対パー）</i></div>
      <div><small>BEST PT</small><b>${best == null ? '–' : best}</b><i>最高の査定</i></div>
      <div><small>HOLES</small><b>${list.length}</b><i>プレイ</i></div>
      <div><small>BIRDIE+</small><b>${birdies}</b><i>バーディー以上</i></div>
      <div><small>WINS</small><b>${wins}<span>/${vs}</span></b><i>対戦の勝ち</i></div>
    </div>
    <p class="muted small">ハンディキャップ：最近20ホールのうち良い8ホールの「パーとの差」の平均（5ホール以上で計算）。フレンド対戦の「ハンデ戦」で使います</p>
    <div class="card"><div class="card-h"><span>#</span><span>ホール</span><span>PAR</span><span>打</span><span>スコア</span></div>
    ${list.length ? list.slice(0, 50).map((r, i) => {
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
 * rows: [{ name, strokes, done, gaveUp, timeUp, ms, path, me, rank, hcp, net }]
 * extra: 追加のHTML（路線図・最短ルート・キャディの振り返り）
 */
export function showResult({ title, en = '', cls = '', sub = '', topic, par = null, rows, buttons, extra = '' }) {
  show('result');
  $('res-head').className = `res-head ${cls}`;
  $('res-head').innerHTML = `${en ? `<div class="res-en">${esc(en)}</div>` : ''}<div class="res-title">${title}</div>${sub ? `<div class="res-sub">${sub}</div>` : ''}
    <div class="res-topic"><span class="k">TEE</span>${esc(topic.start)}<span class="arr">→</span><span class="k pin">PIN</span>${esc(topic.goal)}<span class="par">PAR ${par == null ? '–' : par}</span></div>`;
  $('res-body').innerHTML = `<div class="board-h">FINAL LEADERBOARD</div>${rows.map((r) => {
    const d = r.done ? toPar(r.strokes, par) : '';
    return `<div class="res-row ${r.me ? 'me' : ''} ${r.done ? '' : 'out'}">
      <div class="rr-top"><span class="pos">${r.rank || '–'}</span><span class="nm">${esc(r.name)}</span>
        <b class="sc ${r.done ? '' : 'no'}">${r.done ? `${r.strokes}<small>打</small>` : r.timeUp ? '時間切れ' : r.away ? '一時退出' : 'ギブアップ'}</b>
        <span class="tp ${d.startsWith('−') ? 'under' : ''}">${d}</span></div>
      ${(() => { const rt = r.done ? rating(r.strokes, par, r.ms) : null; return rt ? `<div class="rr-pts"><span class="g g-${rt.grade}">${rt.grade}</span>査定 <b>${rt.pts}</b>pt<small>打数 ${rt.base} ＋ タイム ${rt.bonus}（1打 ${rt.spd.toFixed(1)}秒・${gradeName(rt.grade)}）</small></div>` : ''; })()}
      ${r.net != null ? `<div class="rr-net">ハンデ ${fmtHcp(r.hcp)} ・ ネット ${r.net > 0 ? '+' : ''}${r.net.toFixed(1)}</div>` : ''}
      <details ${r.me || rows.length <= 2 ? 'open' : ''}><summary>ショットの記録${r.ms != null && r.done ? ` ・ ${fmtTime(r.ms)}` : ''}</summary>
        <ol class="route">${(r.path || []).map((t) => `<li><a href="${esc(wiki.wikiUrl(t))}" target="_blank" rel="noopener">${esc(t)}</a></li>`).join('')}</ol></details>
    </div>`;
  }).join('')}${extra}`;
  setButtons(buttons);
}

function setButtons(buttons) {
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

/** 結果画面の下に出す：ルートの路線図・最短ルート（最速の例）・みんなの記録・キャディの振り返り */
export function resultExtras({ runs, topic, prep, st }) {
  const token = (resultExtras.n = (resultExtras.n || 0) + 1);
  setTimeout(() => fillBest({ topic, prep: prep || {}, st, token }), 0);
  return `${runs.length ? `<div class="board-h" style="margin-top:16px">ROUTE MAP</div>${routeMap(runs, { goal: topic.goal })}` : ''}
    <div class="sp" id="sp-box">${spHtml(prep && prep.route ? prep : null, st, !(prep && prep.route))}</div>
    <div class="sp best hidden" id="best-box"></div>
    ${st ? '<div class="review" id="review"><div class="board-h">CADDIE REVIEW</div><p class="muted">キャディがルートをふり返っています…</p></div>' : ''}`;
}

const wl = (t) => `<a href="${esc(wiki.wikiUrl(t))}" target="_blank" rel="noopener">${esc(t)}</a>`;
function spHtml(sp, st, searching) {
  if (!sp) {
    return `<div class="board-h">SHORTEST ROUTE ・ 最速の例</div><p class="muted">${searching ? '<span class="dots">最短ルートをさがしています</span>' : '最短ルートは見つかりませんでした（5打以上かかるお題かも）'}</p>`;
  }
  if (st && st.done && st.strokes < sp.par) sp = { par: st.strokes, exact: false, route: st.path, mine: true };
  const proved = sp.exact && st && st.done && st.strokes <= sp.par;
  const tie = st && st.done && !sp.exact && st.strokes <= sp.par;
  return `<div class="board-h">SHORTEST ROUTE ・ 最速の例</div>
    ${proved ? '<div class="sp-badge">最短ルート認定</div>' : sp.mine ? '<div class="sp-badge">あなたのルートが最短</div>' : tie ? '<div class="sp-badge">最短タイ</div>' : ''}
    <div class="sp-route">${sp.route.map(wl).join('<i>→</i>')}<span>${sp.par}打で行けます${sp.exact ? '（これより少ない打数では行けないことを確認ずみ）' : '（見つかった中でいちばん短いルート）'}${st && st.done ? ` ・ あなたは${st.strokes}打${st.strokes <= sp.par ? '！' : `（あと${st.strokes - sp.par}打ちぢめられる）`}` : ''}</span></div>`;
}

async function fillBest({ topic, prep, st, token }) {
  // 最短ルート：ホールの準備で見つからなかったら、時間をかけてさがす
  if (!prep.route) {
    const sp = await deepShortest(topic.start, topic.goal, { hazards: prep.hazards || topic.hazardList || [] }).catch(() => null);
    if (resultExtras.n !== token) return;
    const el = document.getElementById('sp-box');
    if (el) el.innerHTML = spHtml(sp, st, false);
  }
  // みんなの記録：いちばん少ない打数・いちばん速いタイム
  const rec = await social.bestRecords(topic).catch(() => null);
  if (resultExtras.n !== token) return;
  const list = rec ? [rec.fewest, rec.fastest] : [];
  if (st && st.done) list.push({ name: 'あなた（今回）', path: st.path, strokes: st.strokes, ms: st.ms, me: true, now: true });
  if (!list.length) return;
  const fewest = list.reduce((a, b) => (b.strokes < a.strokes || (b.strokes === a.strokes && b.ms < a.ms) ? b : a));
  const fastest = list.reduce((a, b) => (b.ms < a.ms || (b.ms === a.ms && b.strokes < a.strokes) ? b : a));
  const row = (label, g) => `<div class="best-row"><div class="best-h"><span class="k pin">${label}</span><b>${esc(g.now ? 'あなた（今回）' : g.me ? 'あなた' : g.name)}</b><span>${g.strokes}打 ・ ${fmtTime(g.ms)}</span></div>
    <div class="sp-route">${g.path.map(wl).join('<i>→</i>')}</div></div>`;
  const el = document.getElementById('best-box');
  if (!el) return;
  el.classList.remove('hidden');
  el.innerHTML = `<div class="board-h">BEST RECORDS ・ このお題のみんなの記録${rec ? `（${rec.n}人）` : ''}</div>
    ${row('最少打数', fewest)}${fastest !== fewest && fastest.ms < fewest.ms ? row('最速タイム', fastest) : '<p class="muted small">最少打数の人がタイムもいちばん速い記録です</p>'}`;
}

export function fillReview(st, topic, hazards) {
  caddieReview({ path: st.path, goal: topic.goal, done: st.done, hazards }).then((tips) => {
    const el = document.getElementById('review');
    if (!el) return;
    el.innerHTML = `<div class="board-h">CADDIE REVIEW</div>${tips.length ? `<ul>${tips.map((t) => `<li>${t}</li>`).join('')}</ul>` : `<p>${st.done ? 'ナイスラウンド！ 見逃した近道はありませんでした。' : 'このルートから近道は見つかりませんでした。'}</p>`}`;
  }).catch(() => {});
}

export function shareText(topic, st, { spoiler = true } = {}) {
  const pr = topic.par != null ? ` (PAR ${topic.par})` : '';
  const nm = st.done ? scoreName(st.strokes, topic.par) : null;
  const head = topic.daily ? `⛳ ウィキゴルフ 今日のホール ${topic.daily}` : '⛳ ウィキゴルフ';
  const score = st.done ? `${st.strokes}打 ${nm.ja}${topic.par != null ? `（${toPar(st.strokes, topic.par)}）` : ''}` : 'ギブアップ…';
  return `${head}\n${topic.start} → ${topic.goal}${pr}\n${score}\n${spoiler ? (st.path || []).join(' › ') : shotSquares(st)}\n${location.origin}${location.pathname}`;
}
export async function shareResult(text) {
  try { if (navigator.share) { await navigator.share({ text }); return; } } catch { return; }
  try { await navigator.clipboard.writeText(text); toast('結果をコピーしました'); } catch { prompt('コピーしてね', text); }
}

// ---------- ひとり／COM／今日のホール／コース：ラウンド ----------
let mode = 'com';
let comLevel = ls.get('wg_com') || 'normal';
let holesN = +(ls.get('wg_holes') || 1);
const topic = newTopic('normal');
let sess = null;  // { mode, comLevel, holes, base, idx, card, daily, courseId }
let game = null;  // いまのホール

function openSetup(m) {
  mode = m;
  $('setup-title').textContent = m === 'com' ? 'COM と対戦' : 'ひとりで練習';
  $('setup-com').classList.toggle('hidden', m !== 'com');
  $('com-seg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === comLevel));
  $('holes-seg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.v === holesN));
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
$('holes-seg').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  sfx.click();
  holesN = +b.dataset.v;
  ls.set('wg_holes', String(holesN));
  $('holes-seg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
});

$('setup-start').addEventListener('click', (e) => {
  sfx.click();
  let n = holesN;
  if (topic.kind === 'custom' && n > 1) { toast('自分で決めたお題は1ホールだけです'); n = 1; }
  startSession({ mode, comLevel, holes: n, base: { ...topic } }, e.currentTarget);
});

function endGame() {
  if (!game) return;
  if (game.play) game.play.destroy();
  if (game.com) game.com.stop();
  if (game.wait) game.wait.close();
  game = null;
}

// 途中から再開（#4）
const SAVE = 'wg_save';
function saveProgress(extra = {}) {
  if (!sess || !game) return;
  ls.setJson(SAVE, { v: 1, t: Date.now(), sess, hole: { topic: game.topic, prep: game.prep }, st: game.play ? game.play.state() : null, com: game.com ? { path: game.com.path, strokes: game.com.strokes, done: game.com.done, gaveUp: game.com.gaveUp } : null, ...extra });
}
const clearProgress = () => ls.set(SAVE, '');

async function startSession(s, btn) {
  endGame();
  sess = { idx: 0, card: [], ...s };
  await playHole({ btn });
}

/** 1ホールを準備して始める（resume があれば途中から） */
async function playHole({ btn, resume } = {}) {
  const s = sess;
  let t; let prep;
  const old = btn && btn.textContent;
  try {
    if (btn) { btn.disabled = true; btn.textContent = 'コースを準備中…'; }
    if (resume) { t = resume.hole.topic; prep = resume.hole.prep; } else {
      const base = s.idx === 0 ? s.base : nextTopic(s.base);
      loading('お題を確認中…');
      t = await finalize(base);
      if (s.base.hazardList) t.hazardList = s.base.hazardList;
      loading('コースを下見中…（パーとハザード）');
      prep = await prepareHole({ ...t, hazards: t.hazards || !!t.hazardList });
      t.hazardList = prep.hazards;
      t.par = prep.par;
      if (s.daily) t.daily = s.daily;
    }
  } catch (err) {
    loading(null);
    console.error(err);
    toast(err.message && /[ぁ-ん]/.test(err.message) ? err.message : '通信できませんでした。電波を確認してね');
    return;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = old; }
  }
  if (sess !== s) return;
  const ghostP = social.loadGhost(t);
  const g = { topic: t, prep, com: null, play: null, comPulse: 0, ghost: null };
  game = g;
  const lv = COM_LEVELS[s.comLevel] || COM_LEVELS.normal;
  if (s.mode === 'com') {
    g.com = new Com({
      start: t.start, goal: t.goal, level: s.comLevel, strict: t.strict, hazards: prep.hazards, resume: resume && resume.com,
      onMove: (c) => {
        g.comPulse = Date.now();
        if (g.play) g.play.renderRivals();
        saveProgress();
        if (c.done && g.play && !g.play.done && !g.play.gaveUp) toast(`COMが${c.strokes}打でカップイン`, 3000);
      },
      onFinish: () => checkEnd(g),
    });
    g.com.prepare();
  }
  g.ghost = await ghostP;
  loading(null);
  if (!resume) {
    await holeIntro({ hole: s.idx + 1, total: s.holes, start: t.start, goal: t.goal, par: prep.par, exact: prep.exact, hazards: prep.hazards });
    await countdown();
  }
  if (game !== g) return;
  show('play');
  $('pl-stamp').classList.add('hidden');
  const st0 = resume && resume.st;
  g.play = new Play({
    start: t.start, goal: t.goal, strict: t.strict, par: prep.par, hole: s.idx + 1, hazards: prep.hazards, clubs: t.clubs !== false,
    resume: st0, t0: st0 ? Date.now() - (st0.ms || 0) : undefined,
    rivals: () => {
      const out = [];
      if (g.com) out.push({ name: `COM（${lv.name}）`, strokes: g.com.strokes, cur: g.com.cur, done: g.com.done, gaveUp: g.com.gaveUp, pulse: Date.now() - g.comPulse < 900 });
      if (g.ghost && g.play) out.push(social.ghostAt(g.ghost, g.play.elapsed));
      return out;
    },
    onSave: () => saveProgress(),
    onFinish: (st) => {
      if (g.com && !g.com.done && !g.com.gaveUp) {
        g.com.rush();
        setTimeout(() => { if (game === g && !g.ended) g.wait = openModal(`<h2>${st.done ? `CUP IN ・ ${st.strokes}打` : 'ギブアップ'}</h2><p class="center">COMのプレイを待っています…<br><small class="muted">（早送り中）</small></p>`); }, st.done ? 2300 : 0);
      }
      setTimeout(() => checkEnd(g), st.done ? 2300 : 0);
    },
  });
  if (g.com) g.com.run();
  saveProgress();
}

function checkEnd(g) {
  if (game !== g || !g.play) return;
  const p = g.play;
  if (!p.done && !p.gaveUp) return;
  if (g.com && !g.com.done && !g.com.gaveUp) return;
  if (g.ended) return;
  g.ended = true;
  const s = sess;
  const st = p.state();
  const t = g.topic;
  const par = g.prep.par;
  if (g.wait) { g.wait.close(); g.wait = null; }
  let res = null;
  const meRow = { name: 'あなた', strokes: st.strokes, done: st.done, gaveUp: st.gaveUp, timeUp: p.timeUp, ms: st.ms, path: st.path, me: true, rank: st.done ? 1 : null };
  const rows = [meRow];
  const runs = [{ name: 'あなた', path: st.path, me: true }];
  let comRow = null;
  if (g.com) {
    const c = g.com;
    const lv = COM_LEVELS[c.level];
    comRow = { name: `COM（${lv.name}）`, strokes: c.strokes, done: c.done, gaveUp: c.gaveUp, path: c.path };
    if (st.done && (!c.done || st.strokes < c.strokes)) res = 'win';
    else if (c.done && (!st.done || c.strokes < st.strokes)) res = 'lose';
    else res = 'draw';
    meRow.rank = res === 'lose' ? 2 : 1;
    comRow.rank = res === 'win' ? 2 : 1;
    if (res === 'lose') rows.unshift(comRow); else rows.push(comRow);
    runs.push({ name: 'COM', path: c.path });
  }
  if (g.ghost) runs.push({ name: 'ゴースト', path: g.ghost.path });
  // 記録・図鑑・ゴースト・バッジ
  addRecord({ mode: s.daily ? 'daily' : s.courseId ? 'course' : s.mode, start: t.start, goal: t.goal, strokes: st.strokes, done: st.done, res, ms: st.ms, par });
  social.addDex(st.path);
  social.saveGhost(t, st);
  if (res === 'win') sfx.goal(); else if (res === 'lose') sfx.lose();
  s.card.push({ start: t.start, goal: t.goal, par, strokes: st.strokes, done: st.done, com: comRow ? { strokes: comRow.strokes, done: comRow.done } : null });
  // 今日のホール：ベストと全国ランキング
  let sub = '';
  if (s.daily) {
    const d = ls.json('wg_daily', {});
    const prev = d[s.daily];
    if (prev == null || (st.done && st.strokes < prev)) { d[s.daily] = st.done ? st.strokes : (prev ?? 99); ls.setJson('wg_daily', d); }
    if (prev == null) social.submitDaily(s.daily, { strokes: st.strokes, done: st.done, ms: Math.round(st.ms), par, path: st.path.slice(0, 40), log: st.log });
    sub = prev == null ? '全国ランキングに登録しました' : 'ランキングに入るのは最初の1回だけです';
  }
  social.holeBadges({ st, par, exact: g.prep.exact, hazards: g.prep.hazards, clubs: t.clubs !== false, mode: s.daily ? 'daily' : s.mode, res, comLevel: s.comLevel, ghostStrokes: g.ghost && !g.ghost.self ? g.ghost.strokes : null, genre: t.kind === 'course' && st.done ? t.genre : null });
  if (s.courseId) social.playedCourse(s.courseId);
  const last = s.idx + 1 >= s.holes;
  const btns = [];
  if (!last) btns.push({ label: `次のホールへ（${s.idx + 2} / ${s.holes}）`, cls: 'primary', fn: () => { s.idx++; playHole(); } });
  else if (s.holes > 1) btns.push({ label: 'ラウンドの結果を見る', cls: 'primary', fn: () => showRound() });
  else if (s.daily) btns.push({ label: 'ランキングとみんなの地図', cls: 'primary', fn: () => openDaily() });
  else if (!s.courseId) btns.push({ label: '次のホールへ', cls: 'primary', fn: () => startSession({ mode: s.mode, comLevel: s.comLevel, holes: 1, base: nextTopic(s.base) }) });
  if (s.holes === 1) btns.push({ label: '同じホールをもう一回', fn: () => startSession({ mode: s.mode, comLevel: s.comLevel, holes: 1, daily: s.daily, courseId: s.courseId, base: { ...t, kind: 'custom', hazards: !!g.prep.hazards.length, hazardList: g.prep.hazards } }) });
  btns.push({ label: s.daily ? '結果をシェア（ネタバレなし）' : '結果をシェア', fn: () => shareResult(shareText(t, st, { spoiler: !s.daily })) });
  btns.push({ label: 'クラブハウスへ（ホーム）', cls: 'ghost', fn: () => { endGame(); sess = null; clearProgress(); show('home'); } });
  if (last) clearProgress(); else saveProgress({ between: true });
  const nm = st.done ? scoreName(st.strokes, par) : null;
  const head = s.mode === 'com'
    ? { title: { win: 'あなたの勝ち', lose: 'COMの勝ち', draw: '引き分け' }[res], en: { win: 'WINNER', lose: 'DEFEAT', draw: 'TIE' }[res], cls: res }
    : { title: st.done ? nm.ja : 'ギブアップ', en: st.done ? nm.en : 'NO RETURN', cls: st.done ? 'win' : 'lose' };
  const rt = st.done ? rating(st.strokes, par, st.ms) : null;
  const subLine = [st.done ? `${nm.ja}（${st.strokes}打${par != null ? `・${toPar(st.strokes, par)}` : ''}）` : 'カップインならず', rt ? `査定 ${rt.pts}pt・スピード${rt.grade}` : '', s.holes > 1 ? `HOLE ${s.idx + 1} / ${s.holes}` : '', sub].filter(Boolean).join(' ・ ');
  showResult({ ...head, sub: subLine, topic: t, par, rows, buttons: btns, extra: resultExtras({ runs, topic: t, prep: g.prep, st }) });
  fillReview(st, t, g.prep.hazards);
  game = null;
  p.destroy();
  if (g.com) g.com.stop();
}

/** ラウンドのスコアカード（#6） */
function showRound() {
  const s = sess;
  const pp = (h) => (h.par == null ? 4 : h.par);
  const sum = (f) => s.card.reduce((a, h) => a + f(h), 0);
  const parT = sum(pp);
  const meT = sum((h) => (h.done ? h.strokes : pp(h) + 4));
  const comT = s.mode === 'com' ? sum((h) => (h.com && h.com.done ? h.com.strokes : pp(h) + 4)) : null;
  const ids = [];
  if (s.holes >= 9) ids.push('round9');
  if (s.holes >= 18) ids.push('round18');
  if (meT < parT) ids.push('underround');
  if (s.mode === 'com' && comT != null && meT < comT && s.comLevel === 'strong') ids.push('comstrong');
  social.award(ids);
  const d = meT - parT;
  const res = comT == null ? null : meT < comT ? 'win' : meT > comT ? 'lose' : 'draw';
  show('result');
  $('res-head').className = `res-head ${res || (d <= 0 ? 'win' : '')}`;
  $('res-head').innerHTML = `<div class="res-en">${res === 'win' ? 'CHAMPION' : res === 'lose' ? 'RUNNER-UP' : res === 'draw' ? 'PLAYOFF' : 'ROUND COMPLETE'}</div>
    <div class="res-title">${s.holes}ホール ${meT}打（${fmtD(d)}）</div>
    ${comT != null ? `<div class="res-sub">COM ${comT}打 ・ ${{ win: 'あなたの勝ち', lose: 'COMの勝ち', draw: '引き分け' }[res]}</div>` : ''}`;
  $('res-body').innerHTML = `<div class="card round"><div class="card-h"><span>H</span><span>ホール</span><span>PAR</span><span>打</span>${comT != null ? '<span>COM</span>' : '<span>差</span>'}</div>
    ${s.card.map((h, i) => {
      const nm = h.done ? scoreName(h.strokes, h.par) : null;
      return `<div class="card-r"><span class="no">${i + 1}</span><span class="tp">${esc(h.start)} → ${esc(h.goal)}</span><span>${h.par ?? '–'}</span>
        <span class="d ${nm ? nm.cls : ''}">${h.done ? h.strokes : 'GU'}</span><span>${comT != null ? (h.com && h.com.done ? h.com.strokes : 'GU') : (h.done ? toPar(h.strokes, h.par) : '')}</span></div>`;
    }).join('')}
    <div class="card-r total"><span></span><span class="tp">TOTAL</span><span>${parT}</span><span class="s">${meT}</span><span>${comT != null ? comT : fmtD(d)}</span></div></div>
    <p class="muted small">ギブアップしたホールは「パー+4」、パーがわからないホールはパー4で数えます</p>`;
  const sq = (h) => { if (!h.done) return '⬛'; const c = scoreName(h.strokes, h.par).cls; return c === 'par' ? '🟩' : c === 'bogey' ? '🟨' : '🟥'; };
  setButtons([
    { label: 'もう1ラウンド', cls: 'primary', fn: () => startSession({ mode: s.mode, comLevel: s.comLevel, holes: s.holes, base: nextTopic(s.base) }) },
    { label: 'スコアをシェア', fn: () => shareResult(`⛳ ウィキゴルフ ${s.holes}ホール\n${meT}打（PAR ${parT}・${fmtD(d)}）\n${s.card.map(sq).join('')}\n${location.origin}${location.pathname}`) },
    { label: 'クラブハウスへ（ホーム）', cls: 'ghost', fn: () => { sess = null; clearProgress(); show('home'); } },
  ]);
}

// ---------- 今日のホール（#12・#18） ----------
async function startDaily(btn) {
  const p = dailyPair();
  await startSession({ mode: 'solo', holes: 1, daily: dailyKey(), base: { kind: 'custom', ...p, strict: false, hazards: false, clubs: true } }, btn);
}
function renderDailySub() {
  const p = dailyPair();
  const best = ls.json('wg_daily', {})[dailyKey()];
  $('daily-sub').textContent = `${p.start} → ${p.goal}${best != null && best < 99 ? `（ベスト ${best}打）` : ''}`;
}
async function openDaily() {
  show('daily');
  const day = dailyKey();
  const p = dailyPair();
  $('dy-title').textContent = `${day}　${p.start} → ${p.goal}`;
  $('dy-body').innerHTML = '<p class="muted center">読みこみ中…</p>';
  const list = await social.dailyBoard(day).catch(() => null);
  if (!list) { $('dy-body').innerHTML = '<p class="muted center">ランキングを読みこめませんでした</p>'; return; }
  const played = ls.json('wg_daily', {})[day] != null;
  const mine = list.findIndex((e) => e.pid === PID);
  const first = list.find((e) => Array.isArray(e.path) && e.path.length);
  const km = social.knowledgeMap(list, first ? first.path[0] : p.start, first && first.done ? first.path[first.path.length - 1] : p.goal);
  $('dy-body').innerHTML = `<div class="stats"><div><small>PLAYERS</small><b>${list.length}</b><i>参加者</i></div><div><small>CUP IN</small><b>${list.filter((e) => e.done).length}</b><i>カップイン</i></div><div><small>YOU</small><b>${mine >= 0 ? `${mine + 1}位` : '–'}</b><i>あなたの順位</i></div></div>
    ${played ? '' : '<button class="btn big primary" data-go="daily">今日のホールを回る</button>'}
    <div class="card"><div class="card-h"><span>#</span><span>なまえ</span><span>PAR</span><span>打</span><span>タイム</span></div>
    ${list.slice(0, 50).map((e, i) => `<div class="card-r ${e.pid === PID ? 'meline' : ''} ${e.done ? '' : 'out'}"><span class="no">${i + 1}</span><span class="tp">${esc(e.name)}<small>${esc(shotSquares(e))}</small></span><span>${e.par ?? '–'}</span><span class="s">${e.done ? e.strokes : 'GU'}</span><span>${fmtTime(e.ms || 0)}</span></div>`).join('') || '<p class="muted center">まだだれもいません。一番乗りしよう</p>'}</div>
    <div class="panel"><div class="board-h">みんなのルート地図</div>${played ? social.renderKnowledgeMap(km) : '<p class="muted center">ネタバレ防止のため、自分が回ったあとに見られます</p>'}</div>`;
}

// ---------- みんなのコース（#19） ----------
let courseSort = 'plays';
async function openCourses() {
  show('courses');
  $('cs-list').innerHTML = '<p class="muted center">読みこみ中…</p>';
  $('cs-sort').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.s === courseSort));
  const list = await social.listCourses(courseSort).catch(() => []);
  $('cs-list').innerHTML = list.length ? list.map((c) => `<button class="cs-item" data-id="${esc(c.id)}">
      <span class="cs-name">${esc(c.name)}<small>by ${esc(c.by)}</small></span>
      <span class="cs-topic"><span class="k">TEE</span>${esc(c.start)}<span class="arr">→</span><span class="k pin">PIN</span>${esc(c.goal)}${(c.hazardList || []).length ? `<span class="k ob">OB ${c.hazardList.length}</span>` : ''}</span>
      <span class="cs-meta">${c.plays || 0}回プレイ ・ いいね ${c.likes || 0}</span></button>`).join('') : '<p class="muted center">まだコースがありません。最初のコースを作ろう</p>';
}
$('cs-sort').addEventListener('click', (e) => { const b = e.target.closest('button[data-s]'); if (!b) return; sfx.click(); courseSort = b.dataset.s; openCourses(); });
$('cs-list').addEventListener('click', (e) => { const it = e.target.closest('[data-id]'); if (!it) return; sfx.click(); openCourse(it.dataset.id); });
$('cs-new').addEventListener('click', () => { sfx.click(); courseEditor(); });

async function openCourse(id) {
  const c = await social.getCourse(id).catch(() => null);
  if (!c) { toast('コースが見つかりません'); return; }
  const m = openModal(`<h2>${esc(c.name)}<small>by ${esc(c.by)} ・ ${c.plays || 0}回プレイ ・ いいね ${c.likes || 0}</small></h2>
    <div class="pair"><div><span class="k">TEE</span><b>${esc(c.start)}</b></div><div class="arrow">↓</div><div><span class="k pin">PIN</span><b>${esc(c.goal)}</b></div></div>
    ${(c.hazardList || []).length ? `<p class="center"><span class="k ob">OB</span>${c.hazardList.map(esc).join('・')}</p>` : ''}
    <div class="btns col"><button class="btn primary" data-a="solo">ひとりで回る</button><button class="btn" data-a="com">COM（ふつう）と回る</button>
    <div class="row"><button class="btn" data-a="like">いいね</button><button class="btn" data-a="share">コースを送る</button></div><button class="btn ghost" data-a="close">閉じる</button></div>`);
  m.el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    sfx.click();
    const a = b.dataset.a;
    if (a === 'close') m.close();
    else if (a === 'like') toast((await social.likeCourse(id)) ? 'いいねしました' : 'いいねずみです');
    else if (a === 'share') shareResult(`ウィキゴルフのコース「${c.name}」\n${c.start} → ${c.goal}\n${social.courseUrl(id)}`);
    else { m.close(); startSession({ mode: a, comLevel: 'normal', holes: 1, courseId: id, base: { kind: 'custom', start: c.start, goal: c.goal, strict: !!c.strict, hazards: !!(c.hazardList || []).length, hazardList: c.hazardList || [], clubs: true } }); }
  });
}

function courseEditor() {
  const m = openModal(`<h2>コースを作る<small>作ったコースはみんなが遊べます</small></h2>
    <label class="lbl" for="ce-name">コースの名前</label><input class="inp" id="ce-name" maxlength="24" placeholder="例：寿司から宇宙へ">
    <label class="lbl" for="ce-s"><span class="k">TEE</span>スタート</label><input class="inp" id="ce-s" placeholder="スタートの記事">
    <label class="lbl" for="ce-g"><span class="k pin">PIN</span>ゴール</label><input class="inp" id="ce-g" placeholder="ゴールの記事">
    <label class="lbl" for="ce-h"><span class="k ob">OB</span>通れない記事（「、」で区切って3つまで・なくてもOK）</label><input class="inp" id="ce-h" placeholder="例：日本、アメリカ合衆国">
    <p class="msg" id="ce-msg"></p>
    <div class="btns"><button class="btn primary" data-a="ok">公開する</button><button class="btn ghost" data-a="close">やめる</button></div>`);
  m.el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    if (b.dataset.a === 'close') { m.close(); return; }
    const msg = m.el.querySelector('#ce-msg');
    b.disabled = true; msg.textContent = '記事を確認中…';
    try {
      const v = (id) => m.el.querySelector(id).value.trim();
      const [s, g] = await Promise.all([wiki.resolve(v('#ce-s')), wiki.resolve(v('#ce-g'))]);
      if (!s || !g) throw new Error(`「${!s ? v('#ce-s') : v('#ce-g')}」の記事が見つかりません`);
      if (s === g) throw new Error('スタートとゴールが同じです');
      const hz = [];
      for (const w of v('#ce-h').split(/[、,，\s]+/).filter(Boolean).slice(0, 3)) {
        const r = await wiki.resolve(w);
        if (!r) throw new Error(`「${w}」の記事が見つかりません`);
        if (r === s || r === g) throw new Error('スタート・ゴールはOBにできません');
        hz.push(r);
      }
      msg.textContent = '公開中…';
      const id = await social.createCourse({ name: v('#ce-name'), start: s, goal: g, hazardList: hz });
      social.award(['maker']);
      m.close();
      toast('コースを公開しました');
      if (document.body.dataset.screen === 'courses') openCourses();
      openCourse(id);
    } catch (err) { msg.textContent = err.message || '公開できませんでした'; } finally { b.disabled = false; }
  });
}

// ---------- 図鑑・バッジ（#20） ----------
function openDex() {
  show('dex');
  const b = social.badges();
  const entries = Object.entries(social.dex()).sort((x, y) => y[1] - x[1]);
  const star = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 2l2.9 6.3 6.9.7-5.2 4.6 1.5 6.8L12 17l-6.1 3.4 1.5-6.8L2.2 9l6.9-.7z" fill="currentColor"/></svg>';
  const lock = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
  $('dex-body').innerHTML = `<div class="stats"><div><small>BADGES</small><b>${Object.keys(b).length}<span>/${social.BADGES.length}</span></b><i>バッジ</i></div><div><small>ARTICLES</small><b>${entries.length}</b><i>図鑑の記事</i></div><div><small>GENRES</small><b>${ls.json('wg_genres', []).length}<span>/${Object.keys(GENRES).length}</span></b><i>制覇したコース</i></div></div>
    <div class="board-h">BADGES</div>
    <div class="badges">${social.BADGES.map(([id, name, desc]) => `<div class="bdg ${b[id] ? 'got' : ''}"><div class="bdg-i">${b[id] ? star : lock}</div><b>${esc(name)}</b><small>${esc(desc)}</small></div>`).join('')}</div>
    <div class="board-h" style="margin-top:16px">ARTICLE DEX ・ たどった記事</div>
    <input class="inp" id="dex-q" placeholder="図鑑をさがす" aria-label="図鑑をさがす">
    <ul class="dex-list" id="dex-list"></ul>`;
  const draw = () => {
    const q = $('dex-q').value.trim();
    const hits = entries.filter(([t]) => !q || t.includes(q)).slice(0, 200);
    $('dex-list').innerHTML = hits.map(([t, n]) => `<li><a href="${esc(wiki.wikiUrl(t))}" target="_blank" rel="noopener">${esc(t)}</a><b>${n}回</b></li>`).join('') || '<li class="muted">まだありません</li>';
  };
  $('dex-q').addEventListener('input', draw);
  draw();
}

// ---------- ホーム ----------
function renderHome() {
  renderDailySub();
  const sv = ls.json(SAVE, null);
  const el = $('resume');
  if (sv && sv.sess && sv.hole && Date.now() - sv.t < 12 * 3600 * 1000) {
    const h = sv.hole.topic;
    const n = sv.between ? sv.sess.idx + 2 : sv.sess.idx + 1;
    el.classList.remove('hidden');
    el.innerHTML = `<span class="bt">続きから</span><small>HOLE ${n}${sv.sess.holes > 1 ? ` / ${sv.sess.holes}` : ''}${sv.between ? '' : ` ・ ${esc(h.start)} → ${esc(h.goal)}${sv.st ? ` ・ ${sv.st.strokes}打` : ''}`}</small>`;
  } else el.classList.add('hidden');
  const hc = handicap();
  $('home-hcp').textContent = hc == null ? '' : `HANDICAP ${fmtHcp(hc)}`;
}
$('resume').addEventListener('click', () => {
  sfx.click();
  const sv = ls.json(SAVE, null);
  if (!sv) return;
  endGame();
  sess = sv.sess;
  if (sv.between || (sv.st && (sv.st.done || sv.st.gaveUp))) {
    sess.idx++;
    if (sess.idx >= sess.holes) { clearProgress(); show('home'); return; }
    playHole();
    return;
  }
  playHole({ resume: sv });
});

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
  else if (to === 'daily-board') openDaily();
  else if (to === 'courses') openCourses();
  else if (to === 'dex') openDex();
  else if (to === 'records') { renderRecords(); show('records'); }
  else if (to === 'online') online.open();
  else show(to);
});

const SPK = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/>';
const drawSound = () => { $('sound-btn').innerHTML = `${SPK}${isSoundOn() ? '<path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>' : '<path d="M17 9l5 6M22 9l-5 6"/>'}</svg>`; };
$('sound-btn').addEventListener('click', () => { toggleSound(); drawSound(); sfx.click(); });
drawSound();

// プレイ中にページを閉じようとしたら確認
window.addEventListener('beforeunload', (e) => {
  if (document.body.dataset.screen === 'play') { e.preventDefault(); e.returnValue = ''; }
});

show('home');
online = new Online({ show, countdown, holeIntro, showResult, resultExtras, fillReview, addRecord, shareText, shareResult, endLocal: () => { endGame(); sess = null; } });
window.__wg = { get game() { return game; }, get sess() { return sess; }, online, startSession };
// ?course=ID でコースを開く
const qc = new URLSearchParams(location.search).get('course');
if (qc) { history.replaceState(null, '', location.pathname); openCourse(qc); }
