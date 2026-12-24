// 起動・画面の切りかえ・ひとり／COM対戦・ラウンド・今日のホール・コース・図鑑・きろく
import { $, esc, ls, ss, sleep, toast, sfx, openModal, fmtTime, toggleSound, isSoundOn, PID, myName } from './util.js?v=20';
import { Play, shotSquares } from './play.js?v=20';
import { Com, COM_LEVELS, COM_ORDER, COM_STYLES, COM_STYLE_ORDER, MAX_COMS, comName } from './com.js?v=20';
import { renderPicker, newTopic, nextTopic, finalize } from './picker.js?v=20';
import { dailyPair, dailyKey, GENRES } from './topics.js?v=20';
import * as wiki from './wiki.js?v=20';
import { Online } from './net.js?v=20';
import { onConn, isConnected } from './cloud.js?v=20';
import { prepareHole, deepShortest, toPar, scoreName, handicap, fmtHcp, rating, gradeName } from './golf.js?v=20';
import { caddieReview, routeMap } from './review.js?v=20';
import * as social from './social.js?v=20';
import { openReplay } from './replay.js?v=20';
import * as bingo from './bingo.js?v=20';
import { apply as applyHD, mood as sceneMood } from './scenehd.js?v=20';

const SCREENS = ['home', 'setup', 'play', 'result', 'records', 'howto', 'online', 'lobby', 'daily', 'courses', 'dex', 'spectate', 'bingo'];
export function show(id) {
  SCREENS.forEach((s) => $(s) && $(s).classList.toggle('hidden', s !== id));
  document.body.dataset.screen = id;
  window.scrollTo(0, 0);
  if (id === 'home') { renderHome(); bonusSoon(homeIntroNext ? 2700 : 700); homeAnim(homeIntroNext ? 'a-intro' : 'a-enter'); homeIntroNext = false; }
  else screenAnim($(id), id === 'result' ? 'a-reveal' : 'a-enter');
}
// ---------- ログインボーナス ----------
let bonusT = 0;
function bonusSoon(ms) {
  clearTimeout(bonusT);
  if (ls.get('wg_nobonus') === '1') return; // テスト用
  bonusT = setTimeout(() => {
    if (document.body.dataset.screen !== 'home' || document.querySelector('.modal-wrap, .lbx')) return;
    const r = social.claimLogin() || social.pendingLot();
    if (r) loginBonus(r);
  }, ms);
}
const LOOK_KIND = { ball: 'ボール', pin: 'ピン', mark: 'マーク' };
const RANK_JA = { N: 'ノーマル', R: 'レア', SR: 'スーパーレア' };
/** ログインボーナス：スタンプカード → 今日のくじ（カップを1つえらぶ） */
function loginBonus(r) {
  const cells = social.LOGIN_XP.map((xp, i) => {
    const d = i + 1;
    const cls = d < r.day ? 'got' : d === r.day ? `got${r.again ? '' : ' now'}` : '';
    return `<div class="lb7 ${cls} ${d === 7 ? 'big' : ''}" style="--i:${i}"><small>${d}日目</small><b>+${xp}</b><i>${d === 7 ? 'XP・くじはレア以上' : 'XP'}</i>${d <= r.day ? '<span class="lb-st">✓</span>' : ''}</div>`;
  }).join('');
  const nx = social.nextLoginLook(r.total);
  const got = r.got.map((it) => `<p class="lb-got">着せかえ：${LOOK_KIND[it.kind] || ''}「${esc(it.name)}」をゲット！</p>`).join('');
  const el = document.createElement('div');
  el.className = 'lbx';
  el.innerHTML = `<div class="lbx-rays"></div><div class="lbx-in">
    <div class="lb-en">LOGIN BONUS</div>
    <h2 class="lbx-h">連続 <b>${r.streak}</b> 日目</h2>
    <p class="lbx-sub">${r.broke ? '連続がとぎれたので1日目から・' : ''}通算${r.total}日${nx ? `・あと${nx.need.login - r.total}日で${LOOK_KIND[nx.kind] || ''}「${esc(nx.name)}」` : ''}</p>
    <div class="lb-card">${cells}</div>
    ${r.again ? '' : `<p class="lb-xp">スタンプ <b>+${r.xp} XP</b></p>`}${got}
    <div class="lot">
      <p class="lot-h">${r.day === 7 ? '7日目の特別くじ（レア以上）' : '今日のくじ'}　<span>カップを1つえらんでね</span></p>
      <div class="cups">${[0, 1, 2].map((i) => `<button class="cup" data-i="${i}" aria-label="${i + 1}番目のカップ"><i class="flag"></i><i class="hole"></i><span class="pz"></span></button>`).join('')}</div>
    </div>
    <div class="lot-res"></div>
    <button class="btn primary lbx-ok hidden">受けとる</button>
  </div>`;
  document.body.appendChild(el);
  setTimeout(() => sfx.ping(), 500);
  const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 300); renderHome(); };
  el.querySelectorAll('.cup').forEach((b) => b.addEventListener('click', () => {
    if (el.classList.contains('picked')) return;
    el.classList.add('picked');
    const i = +b.dataset.i;
    const p = social.pickLot(i);
    if (!p) { close(); return; }
    b.classList.add('chosen');
    const ball = document.createElement('i');
    ball.className = 'lbx-ball';
    b.appendChild(ball);
    sfx.ping();
    setTimeout(() => {
      const all = (social.loginPrizes() || []);
      el.querySelectorAll('.cup').forEach((c, k) => {
        const q = all[k] || p;
        c.classList.add('open', `r-${q.rank}`);
        c.querySelector('.pz').innerHTML = `<em>${q.rank}</em>${esc(social.prizeText(q))}`;
      });
      const res = el.querySelector('.lot-res');
      res.className = `lot-res show r-${p.rank}`;
      res.innerHTML = `<div class="rk">${RANK_JA[p.rank]}</div><div class="pz-big">${esc(social.prizeText(p))}</div><small>${p.type === 'x2' ? '次にホールを回ったとき、経験値が2倍に（1枚で1ホール）' : p.type === 'look' ? 'ログインくじでしか手に入らない着せかえ。ホームの「着せかえ」から使えます' : 'ほかのカップの中身も見えるよ'}</small>`;
      if (p.rank !== 'N') { sfx.goal(); confetti(el, p.rank === 'SR' ? 70 : 36); }
      el.querySelector('.lbx-ok').classList.remove('hidden');
    }, 900);
  }));
  el.querySelector('.lbx-ok').onclick = close;
}
function confetti(host, n) {
  const cols = ['#d8b34a', '#f3efe2', '#5fe0c0', '#f07ab3', '#4fa3e8', '#ffd84a'];
  for (let i = 0; i < n; i++) {
    const c = document.createElement('i');
    c.className = 'cf';
    c.style.cssText = `left:${Math.random() * 100}%;background:${cols[i % cols.length]};--d:${1.6 + Math.random() * 1.6}s;--dl:${Math.random() * 0.4}s;--x:${(Math.random() - 0.5) * 120}px;--r:${Math.random() * 720}deg`;
    host.appendChild(c);
    setTimeout(() => c.remove(), 3800);
  }
}

/** 画面に入ったときの動き（中身が少し下から順に出る／結果は中継風に出る） */
const animT = {};
function screenAnim(el, kind) {
  if (!el) return;
  el.classList.remove('a-enter', 'a-reveal');
  void el.offsetWidth;
  el.classList.add(kind);
  clearTimeout(animT[el.id]);
  animT[el.id] = setTimeout(() => el.classList.remove(kind), kind === 'a-reveal' ? 2600 : 900);
}

// ---------- ホームの動き（空撮のカメラ・メニューが順に出る） ----------
let homeIntroNext = false;
let homeAnimT = 0;
[...document.querySelectorAll('#home .menu > *')].forEach((el, i) => el.style.setProperty('--i', i));
function homeAnim(kind) {
  const h = $('home');
  h.classList.remove('a-intro', 'a-enter');
  void h.offsetWidth;
  h.classList.add(kind);
  clearTimeout(homeAnimT);
  homeAnimT = setTimeout(() => h.classList.remove(kind), kind === 'a-intro' ? 2600 : 1200);
}

/** タイトル画面（TAP TO START → ボールがカップイン → ホーム）。リンクから来たとき・同じタブで2回目は出さない */
function titleScreen() {
  const q = new URLSearchParams(location.search);
  if (ss.get('wg_titled') || q.has('room') || q.has('course') || ss.get('wg_room')) return false;
  const el = $('title');
  el.classList.remove('hidden');
  el.focus({ preventScroll: true });
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.addEventListener('click', () => {
    if (el.classList.contains('go')) return;
    ss.set('wg_titled', '1');
    sfx.click();
    el.classList.add('go');
    setTimeout(() => sfx.ping(), calm ? 0 : 1000);
    setTimeout(() => {
      homeIntroNext = true;
      show('home');
      el.classList.add('out');
      setTimeout(() => el.remove(), 600);
    }, calm ? 0 : 1300);
  });
  return true;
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
export async function holeIntro({ hole, total, start, goal, par, exact, hazards, crowd = '', crowdPar = false, ms = 2200 }) {
  const el = $('intro');
  el.innerHTML = `<div class="in-card">
    <div class="in-hole"><small>HOLE</small><b>${hole}</b>${total > 1 ? `<i>/ ${total}</i>` : ''}</div>
    <div class="in-par">PAR ${par == null ? '–' : par}${crowdPar ? '<small>（みんなの記録から）</small>' : par != null && !exact ? '<small>（推定）</small>' : ''}</div>
    ${crowd ? `<div class="in-crowd">${esc(crowd)}</div>` : ''}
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
  // 経験値（#18）
  const rt = r.done ? rating(r.strokes, r.par, r.ms, true, r.cl) : null;
  let x = social.holeXp({ done: r.done, pts: rt ? rt.pts : 0, res: r.res });
  if (social.useXp2()) { x *= 2; setTimeout(() => toast(`経験値2倍チケットを使いました（+${x} XP）`, 2600), 2400); }
  social.addXp(x);
}
// レベルの仕組みができる前の記録からも経験値を計算しておく
if (!social.hasXp()) {
  const xp = records().reduce((a, r) => { const rt = r.done ? rating(r.strokes, r.par, r.ms, true, r.cl) : null; return a + social.holeXp({ done: r.done, pts: rt ? rt.pts : 0, res: r.res }); }, 0);
  ls.set('wg_xp', String(xp));
}
const fmtD = (d) => (d === 0 ? 'E' : d > 0 ? `+${d}` : `−${-d}`);

function renderRecords() {
  const list = records();
  const goals = list.filter((r) => r.done && r.mode !== 'bingo');
  const withPar = goals.filter((r) => r.par != null);
  const wins = list.filter((r) => r.res === 'win').length;
  const vs = list.filter((r) => r.res).length;
  const pts = goals.map((r) => rating(r.strokes, r.par, r.ms, true, r.cl)).filter(Boolean).map((x) => x.pts);
  const best = pts.length ? Math.max(...pts) : null;
  const avg = withPar.length ? withPar.reduce((a, r) => a + (r.strokes - r.par), 0) / withPar.length : null;
  const birdies = withPar.filter((r) => r.strokes < r.par).length;
  const modeName = { solo: '練習', com: 'COM', online: 'フレンド', daily: '今日のホール', course: 'コース', team: 'チーム', bingo: 'ビンゴ' };
  const fmtAvg = avg == null ? '–' : avg === 0 ? 'E' : `${avg > 0 ? '+' : '−'}${Math.abs(avg).toFixed(1)}`;
  $('rec-body').innerHTML = `<div class="stats">
      <div><small>LEVEL</small><b>${social.level().lv}</b><i>${esc(social.level().title)}</i></div>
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
export function showResult({ title, en = '', cls = '', sub = '', topic, par = null, rows, buttons, extra = '', ptsRule = false }) {
  show('result');
  $('res-head').className = `res-head ${cls}`;
  $('res-head').innerHTML = `${en ? `<div class="res-en">${esc(en)}</div>` : ''}<div class="res-title">${title}</div>${sub ? `<div class="res-sub">${sub}</div>` : ''}
    <div class="res-topic"><span class="k">TEE</span>${esc(topic.start)}<span class="arr">→</span><span class="k pin">PIN</span>${esc(topic.goal)}<span class="par">PAR ${par == null ? '–' : par}</span></div>`;
  $('res-body').innerHTML = `<div class="board-h">FINAL LEADERBOARD</div>${rows.map((r) => {
    const d = r.done ? toPar(r.strokes, par) : '';
    return `<div class="res-row ${r.me ? 'me' : ''} ${r.done ? '' : 'out'}">
      <div class="rr-top"><span class="pos">${r.rank || '–'}</span><span class="nm">${esc(r.name)}</span>
        <b class="sc ${r.done ? '' : 'no'}">${r.done ? `${r.strokes}<small>打</small>` : r.timeUp ? '時間切れ' : r.away ? '一時退出' : 'ギブアップ'}</b>
        <span class="tp ${d.startsWith('−') ? 'under' : ''}">${d}</span>
        ${(() => { const rt = r.done ? rating(r.strokes, par, r.ms, true, r.clubs) : null; return `<span class="ptb ${ptsRule ? 'main' : ''}">${rt ? `${rt.pts}<small>pt</small>` : '–'}</span>`; })()}</div>
      ${(() => { const rt = r.done ? rating(r.strokes, par, r.ms, true, r.clubs) : null; return rt ? `<div class="rr-pts"><span class="g g-${rt.grade}">${rt.grade}</span>査定 <b>${rt.pts}</b>pt<small>打数 ${rt.base} ＋ タイム ${rt.bonus}${rt.pen ? ` − クラブ ${rt.pen}` : ''}（ペース ${rt.spd.toFixed(1)}秒・${gradeName(rt.grade)}）</small></div>` : ''; })()}
      ${r.net != null ? `<div class="rr-net">ハンデ ${fmtHcp(r.hcp)} ・ ネット ${r.net > 0 ? '+' : ''}${r.net.toFixed(1)}</div>` : ''}
      <details ${r.me || rows.length <= 2 ? 'open' : ''}><summary>ショットの記録${r.ms != null && r.done ? ` ・ ${fmtTime(r.ms)}` : ''}</summary>
        <ol class="route">${(r.path || []).map((t) => `<li><a href="${esc(wiki.wikiUrl(t))}" target="_blank" rel="noopener">${esc(t)}</a></li>`).join('')}</ol></details>
    </div>`;
  }).join('')}${extra}`;
  setButtons(buttons);
}

/** お題をお気に入りにするボタン（#19） */
export function favBtn(t) {
  const label = () => (social.isFav(t) ? '★ お気に入りのお題（外す）' : '☆ このお題をお気に入りに');
  return { label: label(), fn: (el) => { const on = social.toggleFav(t); el.textContent = label(); toast(on ? 'お気に入りに入れました（お題えらびの「履歴・お気に入り」から遊べます）' : 'お気に入りから外しました'); } };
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
// 対戦するCOMの強さの並び（1人ずつ選べる）
// 1人ぶん：{ lv: 強さ, st: 性格 }（古いデータは強さの文字列だけ）
const okLv = (v) => (COM_LEVELS[v] ? v : 'normal');
const okCom = (v) => (v && typeof v === 'object' ? { lv: okLv(v.lv), st: COM_STYLES[v.st] ? v.st : 'balanced' } : { lv: okLv(v), st: 'balanced' });
let coms = (() => {
  const v = ls.json('wg_coms', null);
  if (Array.isArray(v) && v.length) return v.slice(0, MAX_COMS).map(okCom);
  return [okCom(ls.get('wg_com') || 'normal')];
})();
const saveComs = () => ls.setJson('wg_coms', coms);
let comAuto = ls.get('wg_comauto') === '1';
let comRule = ls.get('wg_comrule') === 'pts' ? 'pts' : 'stroke';
const RULE_D = { stroke: '打数が少ない人が勝ち（同じ打数なら引き分け）。ptは参考に表示', pts: '査定pt（打数＋タイム−クラブ）が高い人が勝ち。遠回りでも速ければ逆転できる' };
function renderRule() {
  $('com-rule').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.r === comRule));
  $('com-rule-d').textContent = RULE_D[comRule];
}
$('com-rule').addEventListener('click', (e) => { const b = e.target.closest('button[data-r]'); if (!b) return; sfx.click(); comRule = b.dataset.r; ls.set('wg_comrule', comRule); renderRule(); });
/** pt（カップインしていなければ null） */
const ptOf = (r, par) => (r.done && r.ms != null ? (rating(r.strokes, par, r.ms, true, r.clubs) || { pts: 0 }).pts : null);
/** COM戦の順位：rule=pts なら pt の高い順、ふつうは打数の少ない順。rows に rank・pts を付けて並べる */
function rankCom(rows, par, rule) {
  for (const r of rows) r.pts = ptOf(r, par);
  const better = (x, r) => (rule === 'pts' ? x.pts > r.pts : x.strokes < r.strokes);
  for (const r of rows) r.rank = r.done ? 1 + rows.filter((x) => x.done && better(x, r)).length : null;
  rows.sort((a, b) => (b.done - a.done) || (a.done ? (rule === 'pts' ? b.pts - a.pts : a.strokes - b.strokes) : a.strokes - b.strokes) || (b.me ? 1 : 0) - (a.me ? 1 : 0));
  return rows;
}
/** 古い保存データ（comLevel だけ）にも対応 */
const sessComs = (s) => (Array.isArray(s.coms) && s.coms.length ? s.coms.map(okCom) : s.mode === 'com' ? [okCom(s.comLevel)] : []);
const cName = (c, i, n) => comName(c.lv, i, n, c.st);
// COMの強さごとの対戦成績（#3）
const comStats = () => ls.json('wg_comstats', {});
function addComStat(lv, r) {
  const st = comStats();
  const x = st[lv] || { w: 0, l: 0, d: 0 };
  x[r]++;
  st[lv] = x;
  ls.setJson('wg_comstats', st);
}
/** 強さの自動調整（#4）：勝ったら1段強く、2回続けて負けたら1段弱く */
function autoAdjust(s, res) {
  if (!s.auto || !s.coms.length || !res) return '';
  const step = (c, d) => ({ ...c, lv: COM_ORDER[Math.max(0, Math.min(COM_ORDER.length - 1, COM_ORDER.indexOf(c.lv) + d))] });
  let streak = +(ls.get('wg_comstreak') || 0);
  let msg = '';
  if (res === 'win') {
    streak = 0;
    const up = s.coms.map((c) => step(c, 1));
    if (up.some((c, i) => c.lv !== s.coms[i].lv)) msg = 'COMが1段強くなりました';
    s.coms = up;
  } else if (res === 'lose') {
    streak++;
    if (streak >= 2) {
      streak = 0;
      const dn = s.coms.map((c) => step(c, -1));
      if (dn.some((c, i) => c.lv !== s.coms[i].lv)) msg = 'COMが1段弱くなりました';
      s.coms = dn;
    }
  }
  ls.set('wg_comstreak', String(streak));
  if (msg) { coms = s.coms.map((c) => ({ ...c })); saveComs(); }
  return msg;
}
let holesN = +(ls.get('wg_holes') || 1);
const topic = newTopic('normal');
let sess = null;  // { mode, coms, holes, base, idx, card, daily, courseId }
let game = null;  // いまのホール

function openSetup(m) {
  mode = m;
  $('setup-title').textContent = m === 'com' ? 'COM と対戦' : 'ひとりで練習';
  $('setup-com').classList.toggle('hidden', m !== 'com');
  renderComs();
  renderRule();
  $('holes-seg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.v === holesN));
  renderPicker($('setup-topic'), topic);
  show('setup');
}

function renderComs() {
  $('com-list').innerHTML = coms.map((c, i) => `<div class="com-row" data-i="${i}">
      <span class="com-nm">${coms.length > 1 ? `COM ${'ABCD'[i]}` : 'COM'}</span>
      <div class="seg">${COM_ORDER.map((k) => `<button data-v="${k}" class="${k === c.lv ? 'on' : ''}">${COM_LEVELS[k].name}</button>`).join('')}</div>
      ${coms.length > 1 ? `<button class="btn icon small com-del" data-del="${i}" aria-label="COM ${'ABCD'[i]}をはずす">✕</button>` : '<span></span>'}
      <select class="inp small com-st" data-st="${i}" aria-label="性格">${COM_STYLE_ORDER.map((k) => `<option value="${k}" ${k === c.st ? 'selected' : ''}>性格：${COM_STYLES[k].name}</option>`).join('')}</select>
    </div>`).join('');
  $('com-add').disabled = coms.length >= MAX_COMS;
  $('com-add').textContent = coms.length >= MAX_COMS ? `COMは${MAX_COMS}人まで` : '＋ COMを追加';
  $('com-all').classList.toggle('hidden', coms.length < 2);
  $('com-all').value = '';
  const uniq = [...new Set(coms.map((c) => c.lv))];
  const sts = [...new Set(coms.map((c) => c.st))].filter((k) => k !== 'balanced');
  const rec = comStats();
  const recTxt = uniq.filter((k) => rec[k]).map((k) => `${COM_LEVELS[k].name} ${rec[k].w}勝${rec[k].l}敗${rec[k].d ? `${rec[k].d}分` : ''}`).join('・');
  $('com-desc').innerHTML = `${coms.length + 1}人で対戦。${uniq.map((k) => `${esc(COM_LEVELS[k].name)}：${esc(COM_LEVELS[k].desc)}`).join('／')}${sts.length ? `<br>${sts.map((k) => `${esc(COM_STYLES[k].name)}：${esc(COM_STYLES[k].desc)}`).join('／')}` : ''}${recTxt ? `<br><b>対戦成績</b> ${esc(recTxt)}` : ''}`;
  $('com-auto').checked = comAuto;
}
$('com-list').addEventListener('click', (e) => {
  const del = e.target.closest('[data-del]');
  if (del) { sfx.click(); coms.splice(+del.dataset.del, 1); saveComs(); renderComs(); return; }
  const b = e.target.closest('button[data-v]');
  const row = e.target.closest('.com-row');
  if (!b || !row) return;
  sfx.click();
  coms[+row.dataset.i].lv = b.dataset.v;
  saveComs();
  renderComs();
});
$('com-list').addEventListener('change', (e) => {
  const sel = e.target.closest('select[data-st]');
  if (!sel) return;
  coms[+sel.dataset.st].st = sel.value;
  saveComs();
  renderComs();
});
$('com-auto').addEventListener('change', (e) => { comAuto = e.target.checked; ls.set('wg_comauto', comAuto ? '1' : '0'); });
$('com-add').addEventListener('click', () => {
  if (coms.length >= MAX_COMS) return;
  sfx.click();
  coms.push({ ...(coms[coms.length - 1] || { lv: 'normal', st: 'balanced' }) });
  saveComs();
  renderComs();
});
$('com-all').addEventListener('change', (e) => {
  const v = e.target.value;
  if (!COM_LEVELS[v]) return;
  sfx.click();
  coms = coms.map((c) => ({ ...c, lv: v }));
  saveComs();
  renderComs();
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
  startSession({ mode, coms: mode === 'com' ? coms.map((c) => ({ ...c })) : [], auto: mode === 'com' && comAuto, rule: mode === 'com' ? comRule : 'stroke', holes: n, base: { ...topic } }, e.currentTarget);
});

function endGame() {
  if (!game) return;
  if (game.play) game.play.destroy();
  for (const c of game.coms || []) c.stop();
  if (game.wait) game.wait.close();
  game = null;
}

// 途中から再開（#4）
const SAVE = 'wg_save';
function saveProgress(extra = {}) {
  if (!sess || !game) return;
  ls.setJson(SAVE, { v: 1, t: Date.now(), sess, hole: { topic: game.topic, prep: game.prep }, st: game.play ? game.play.state() : null, coms: (game.coms || []).map((c) => ({ path: c.path, strokes: c.strokes, done: c.done, gaveUp: c.gaveUp, times: c.times })), ...extra });
}
const clearProgress = () => ls.set(SAVE, '');

async function startSession(s, btn) {
  endGame();
  bingo.stopBingo();
  sess = { idx: 0, card: [], ...s };
  sess.coms = sessComs(sess);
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
      const base = s.fixed && s.fixed[s.idx] ? { ...s.fixed[s.idx] } : s.idx === 0 ? s.base : nextTopic(s.base);
      loading('お題を確認中…');
      t = await finalize(base);
      if (s.base.hazardList) t.hazardList = s.base.hazardList;
      loading('コースを下見中…（パーとハザード）');
      prep = await prepareHole({ ...t, hazards: t.hazards || !!t.hazardList });
      t.hazardList = prep.hazards;
      // みんなの記録でパーを直す（#20）
      const stats = await social.topicStats(t);
      const cp = social.crowdPar(prep, stats);
      if (cp != null) { prep.par = cp; prep.crowdPar = true; }
      prep.crowd = social.crowdText(stats);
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
  const g = { topic: t, prep, coms: [], play: null, ghost: null };
  game = g;
  if (s.mode === 'com') {
    const lvs = sessComs(s);
    const saved = resume ? (Array.isArray(resume.coms) ? resume.coms : resume.com ? [resume.com] : []) : [];
    g.coms = lvs.map((cc, i) => {
      const c = new Com({
        start: t.start, goal: t.goal, level: cc.lv, style: cc.st, strict: t.strict, hazards: prep.hazards, resume: saved[i] || null,
        onMove: (x) => {
          x.pulse = Date.now();
          if (g.play) g.play.renderRivals();
          saveProgress();
          if (x.done && g.play && !g.play.done && !g.play.gaveUp) toast(`${x.name}が${x.strokes}打でカップイン`, 3000);
        },
        onFinish: () => checkEnd(g),
      });
      c.name = cName(cc, i, lvs.length);
      c.pulse = 0;
      return c;
    });
    g.coms.forEach((c) => c.prepare());
  }
  g.ghost = await ghostP;
  loading(null);
  if (!resume) {
    await holeIntro({ hole: s.idx + 1, total: s.holes, start: t.start, goal: t.goal, par: prep.par, exact: prep.exact, hazards: prep.hazards, crowd: prep.crowd, crowdPar: prep.crowdPar });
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
      for (const c of g.coms) out.push({ name: c.name, strokes: c.strokes, cur: c.cur, done: c.done, gaveUp: c.gaveUp, ms: c.ms, think: c.done || c.gaveUp ? '' : c.think, pulse: Date.now() - c.pulse < 900 });
      if (g.ghost && g.play) out.push(social.ghostAt(g.ghost, g.play.elapsed));
      return out;
    },
    // COM戦：勝負のしかたに合わせた順位と、カップインした人のpt
    rankRows: g.coms.length ? (rows, pl) => {
      const me = rows.find((r) => r.me);
      if (me) { me.ms = pl.done ? pl.elapsed : null; me.clubs = pl.clubsUsed; }
      const others = rows.filter((r) => r.ghost);
      const main = rankCom(rows.filter((r) => !r.ghost), pl.par, s.rule);
      for (const r of main) {
        const same = main.filter((x) => x.rank != null && x.rank === r.rank).length > 1;
        r.pos = r.rank == null ? (r.gaveUp ? '–' : '') : `${same ? 'T' : ''}${r.rank}`;
        r.st = s.rule === 'pts' && r.pts != null ? `${r.pts}pt` : `${r.strokes}打`;
        r.tp = r.done ? (s.rule === 'pts' ? `${r.strokes}打` : r.pts != null ? `${r.pts}pt` : toPar(r.strokes, pl.par)) : '';
      }
      for (const r of others) { r.pos = '👻'; r.st = `${r.strokes}打`; r.tp = ''; }
      return { rows: [...main, ...others], head: `LEADERBOARD<span class="bh-sub">${s.rule === 'pts' ? 'タイム込み（ptで勝負）' : '打数で勝負 ・ 右はpt'}</span>` };
    } : undefined,
    onSave: () => saveProgress(),
    onFinish: (st) => {
      const left = g.coms.filter((c) => !c.done && !c.gaveUp);
      if (left.length) {
        left.forEach((c) => c.rush());
        setTimeout(() => { if (game === g && !g.ended) g.wait = openModal(`<h2>${st.done ? `CUP IN ・ ${st.strokes}打` : 'ギブアップ'}</h2><p class="center">COMのプレイを待っています…<br><small class="muted">（早送り中）</small></p>`); }, st.done ? 2300 : 0);
      }
      setTimeout(() => checkEnd(g), st.done ? 2300 : 0);
    },
  });
  g.coms.forEach((c) => c.run());
  saveProgress();
}

function checkEnd(g) {
  if (game !== g || !g.play) return;
  const p = g.play;
  if (!p.done && !p.gaveUp) return;
  if (g.coms.some((c) => !c.done && !c.gaveUp)) return;
  if (g.ended) return;
  g.ended = true;
  const s = sess;
  const st = p.state();
  const t = g.topic;
  const par = g.prep.par;
  if (g.wait) { g.wait.close(); g.wait = null; }
  let res = null;
  const meRow = { name: 'あなた', strokes: st.strokes, done: st.done, gaveUp: st.gaveUp, timeUp: p.timeUp, ms: st.ms, path: st.path, clubs: st.clubsUsed, me: true, rank: st.done ? 1 : null };
  let rows = [meRow];
  const runs = [{ name: 'あなた', path: st.path, me: true }];
  const comRows = g.coms.map((c) => ({ name: c.name, level: c.level, strokes: c.strokes, done: c.done, gaveUp: c.gaveUp, path: c.path, times: c.times, ms: c.ms }));
  let myRank = null;
  if (comRows.length) {
    // 順位：カップインした人の中で打数が少ない順（COM戦は同じ打数なら同じ順位）
    rows = rankCom([meRow, ...comRows], par, s.rule);
    myRank = meRow.rank;
    const anyDone = rows.some((r) => r.done);
    if (!anyDone) res = 'draw';
    else if (myRank === 1) res = rows.filter((r) => r.rank === 1).length > 1 ? 'draw' : 'win';
    else res = 'lose';
    comRows.forEach((c, i) => runs.push({ name: comRows.length > 1 ? `COM ${'ABCD'[i]}` : 'COM', path: c.path }));
    // COMの強さごとの成績
    const beat = (a, b) => a.done && (!b.done || (s.rule === 'pts' ? a.pts > b.pts : a.strokes < b.strokes));
    for (const c of comRows) addComStat(c.level, beat(meRow, c) ? 'w' : beat(c, meRow) ? 'l' : 'd');
  }
  const adj = s.holes === 1 ? autoAdjust(s, res) : '';
  if (g.ghost) runs.push({ name: 'ゴースト', path: g.ghost.path });
  // 記録・図鑑・ゴースト・バッジ
  addRecord({ mode: s.daily ? 'daily' : s.courseId ? 'course' : s.mode, start: t.start, goal: t.goal, strokes: st.strokes, done: st.done, res, ms: st.ms, par, cl: st.clubsUsed, ...(comRows.length > 1 ? { rank: myRank, n: rows.length } : {}) });
  social.addDex(st.path);
  social.saveGhost(t, st);
  social.addTopicStat(t, st);
  if (res === 'win') sfx.goal(); else if (res === 'lose') sfx.lose();
  s.card.push({ start: t.start, goal: t.goal, par, strokes: st.strokes, done: st.done, pt: ptOf(meRow, par) || 0, coms: comRows.map((c) => ({ strokes: c.strokes, done: c.done, pt: c.pts || 0 })), topic: { kind: 'custom', start: t.start, goal: t.goal, strict: !!t.strict, hazards: !!g.prep.hazards.length, hazardList: g.prep.hazards, clubs: t.clubs !== false } });
  // 今日のホール：ベストと全国ランキング
  let sub = '';
  if (s.daily) {
    const d = ls.json('wg_daily', {});
    const prev = d[s.daily];
    if (prev == null || (st.done && st.strokes < prev)) { d[s.daily] = st.done ? st.strokes : (prev ?? 99); ls.setJson('wg_daily', d); }
    if (prev == null) social.submitDaily(s.daily, { strokes: st.strokes, done: st.done, ms: Math.round(st.ms), par, path: st.path.slice(0, 40), log: st.log });
    sub = prev == null ? '全国ランキングに登録しました' : 'ランキングに入るのは最初の1回だけです';
  }
  social.holeBadges({ st, par, exact: g.prep.exact, hazards: g.prep.hazards, clubs: t.clubs !== false, mode: s.daily ? 'daily' : s.mode, res, coms: sessComs(s).map((c) => c.lv), beaten: res === 'win' ? comRows.length : 0, ghostStrokes: g.ghost && !g.ghost.self ? g.ghost.strokes : null, genre: t.kind === 'course' && st.done ? t.genre : null });
  if (s.courseId) social.playedCourse(s.courseId);
  const last = s.idx + 1 >= s.holes;
  const btns = [];
  if (!last) btns.push({ label: `次のホールへ（${s.idx + 2} / ${s.holes}）`, cls: 'primary', fn: () => { s.idx++; playHole(); } });
  else if (s.holes > 1) btns.push({ label: 'ラウンドの結果を見る', cls: 'primary', fn: () => showRound() });
  else if (s.daily) btns.push({ label: 'ランキングとみんなの地図', cls: 'primary', fn: () => openDaily() });
  else if (!s.courseId) btns.push({ label: '次のホールへ', cls: 'primary', fn: () => startSession({ mode: s.mode, coms: s.coms, auto: s.auto, rule: s.rule, holes: 1, base: nextTopic(s.base) }) });
  if (s.holes === 1) btns.push({ label: s.mode === 'com' && res === 'lose' ? 'リベンジ（同じホール・同じCOM）' : '同じホールをもう一回', fn: () => startSession({ mode: s.mode, coms: res === 'lose' && !s.auto ? sessComs(s) : s.coms, auto: s.auto, rule: s.rule, holes: 1, daily: s.daily, courseId: s.courseId, base: { ...t, kind: 'custom', hazards: !!g.prep.hazards.length, hazardList: g.prep.hazards } }) });
  if (comRows.length || g.ghost) {
    const rp = [{ name: 'あなた', me: true, path: st.path, times: st.times, log: st.log, done: st.done }, ...comRows.map((c) => ({ name: c.name, path: c.path, times: c.times, done: c.done }))];
    if (g.ghost && g.ghost.times) rp.push({ name: g.ghost.label, path: g.ghost.path, times: g.ghost.times, done: true });
    btns.push({ label: 'リプレイ（動きを再生）', fn: () => openReplay(rp, { goal: t.goal }) });
  }
  btns.push({ label: s.daily ? '結果をシェア（ネタバレなし）' : '結果をシェア', fn: () => shareResult(shareText(t, st, { spoiler: !s.daily })) });
  btns.push(favBtn(t));
  btns.push({ label: 'クラブハウスへ（ホーム）', cls: 'ghost', fn: () => { endGame(); sess = null; clearProgress(); show('home'); } });
  if (last) clearProgress(); else saveProgress({ between: true });
  const nm = st.done ? scoreName(st.strokes, par) : null;
  const multi = comRows.length > 1;
  const winners = rows.filter((r) => r.rank === 1);
  const winner = winners[0];
  const wsc = (r) => (s.rule === 'pts' ? `${r.pts}pt` : `${r.strokes}打`);
  const winText = winners.length > 1 ? `${winners.map((r) => (r.me ? 'あなた' : r.name)).join('・')}が同率1位（${wsc(winner)}）` : winner ? `優勝は${winner.name}（${wsc(winner)}）` : '';
  const head = s.mode === 'com'
    ? {
      title: res === 'win' ? (multi ? '優勝！' : 'あなたの勝ち')
        : res === 'lose' ? (multi ? (myRank ? `${myRank}位 / ${rows.length}人` : winners.length > 1 ? 'COMの勝ち' : `${winner.name}の勝ち`) : 'COMの勝ち')
          : (multi && rows.some((r) => r.done) ? '同率1位' : '引き分け'),
      en: { win: multi ? 'CHAMPION' : 'WINNER', lose: 'DEFEAT', draw: 'TIE' }[res],
      cls: res,
    }
    : { title: st.done ? nm.ja : 'ギブアップ', en: st.done ? nm.en : 'NO RETURN', cls: st.done ? 'win' : 'lose' };
  const rt = st.done ? rating(st.strokes, par, st.ms, true, st.clubsUsed) : null;
  const subLine = [s.mode === 'com' && s.rule === 'pts' ? 'タイム込み（ptで勝負）' : '', adj, g.prep.crowd || '', multi && res !== 'win' && winner ? winText : '', st.done ? `${nm.ja}（${st.strokes}打${par != null ? `・${toPar(st.strokes, par)}` : ''}）` : 'カップインならず', rt ? `査定 ${rt.pts}pt・スピード${rt.grade}` : '', s.holes > 1 ? `HOLE ${s.idx + 1} / ${s.holes}` : '', sub].filter(Boolean).join(' ・ ');
  showResult({ ...head, ptsRule: s.rule === 'pts', sub: subLine, topic: t, par, rows, buttons: btns, extra: resultExtras({ runs, topic: t, prep: g.prep, st }) });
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
  const lvs = sessComs(s);
  const hc = (h, i) => (h.coms ? h.coms[i] : i === 0 ? h.com : null);  // 古い保存データは com ひとつ
  const comT = lvs.map((c, i) => sum((h) => { const c = hc(h, i); return c && c.done ? c.strokes : pp(h) + 4; }));
  const vs = comT.length > 0;
  // pt の合計（ギブアップのホールは0pt）
  const mePt = sum((h) => h.pt || 0);
  const comPt = lvs.map((c, i) => sum((h) => { const x = hc(h, i); return (x && x.pt) || 0; }));
  const ptsRule = s.rule === 'pts';
  // 小さいほど上（pt勝負なら pt をマイナスにして比べる）
  const meK = ptsRule ? -mePt : meT;
  const comK = comT.map((x, i) => (ptsRule ? -comPt[i] : x));
  const myPlace = 1 + comK.filter((x) => x < meK).length;
  const ids = [];
  if (s.holes >= 9) ids.push('round9');
  if (s.holes >= 18) ids.push('round18');
  if (meT < parT) ids.push('underround');
  if (vs && myPlace === 1 && comK.every((x) => x > meK)) {
    if (lvs.some((c) => c.lv === 'strong' || c.lv === 'oni')) ids.push('comstrong');
    if (lvs.some((c) => c.lv === 'oni')) ids.push('comoni');
    if (lvs.length >= 3) ids.push('comrumble');
  }
  social.award(ids);
  const d = meT - parT;
  const res = !vs ? null : comK.every((x) => meK < x) ? 'win' : comK.some((x) => x < meK) ? 'lose' : 'draw';
  const names = lvs.map((c, i) => cName(c, i, lvs.length));
  const adj = autoAdjust(s, res);
  show('result');
  $('res-head').className = `res-head ${res || (d <= 0 ? 'win' : '')}`;
  $('res-head').innerHTML = `<div class="res-en">${res === 'win' ? 'CHAMPION' : res === 'lose' ? 'RUNNER-UP' : res === 'draw' ? 'PLAYOFF' : 'ROUND COMPLETE'}</div>
    <div class="res-title">${s.holes}ホール ${meT}打（${fmtD(d)}）<span class="res-pt">${mePt}<small>pt</small></span></div>
    ${vs ? `<div class="res-sub">${ptsRule ? 'タイム込み（ptで勝負） ・ ' : ''}${lvs.length > 1 ? `${myPlace}位 / ${lvs.length + 1}人 ・ ` : ''}${names.map((n, i) => `${esc(n)} ${ptsRule ? `${comPt[i]}pt` : `${comT[i]}打`}`).join(' ・ ')} ・ ${{ win: 'あなたの勝ち', lose: 'COMの勝ち', draw: '引き分け' }[res]}${adj ? ` ・ ${adj}` : ''}</div>` : ''}`;
  // 列：H・ホール・PAR・あなた・（COMごと／差）
  const cols = vs ? lvs.length : 1;
  const grid = `style="grid-template-columns:24px 1fr 30px 32px repeat(${cols}, ${vs && cols > 1 ? 30 : 40}px)"`;
  const standings = vs ? [{ name: 'あなた', t: meT, pt: mePt, k: meK, me: true }, ...names.map((n, i) => ({ name: n, t: comT[i], pt: comPt[i], k: comK[i] }))].sort((a, b) => a.k - b.k || (b.me ? 1 : 0) - (a.me ? 1 : 0)) : [];
  $('res-body').innerHTML = `${vs ? `<div class="board-h">ROUND STANDINGS ・ ${ptsRule ? 'ptで勝負' : '打数で勝負'}</div><div class="card"><div class="card-h"><span>#</span><span>なまえ</span><span>打</span><span>差</span><span>pt</span></div>
      ${standings.map((r) => `<div class="card-r ${r.me ? 'meline' : ''}"><span class="no">${1 + standings.filter((x) => x.k < r.k).length}</span><span class="tp">${esc(r.name)}</span><span class="${ptsRule ? '' : 's'}">${r.t}</span><span>${fmtD(r.t - parT)}</span><span class="${ptsRule ? 's' : ''}">${r.pt}</span></div>`).join('')}</div>
      <div class="board-h" style="margin-top:16px">SCORECARD</div>` : ''}
    <div class="card round"><div class="card-h" ${grid}><span>H</span><span>ホール</span><span>PAR</span><span>${vs ? '自分' : '打'}</span>${vs ? lvs.map((lv, i) => `<span>${lvs.length > 1 ? 'ABCD'[i] : 'COM'}</span>`).join('') : '<span>差</span>'}</div>
    ${s.card.map((h, i) => {
      const nm = h.done ? scoreName(h.strokes, h.par) : null;
      return `<div class="card-r" ${grid}><span class="no">${i + 1}</span><span class="tp">${esc(h.start)} → ${esc(h.goal)}</span><span>${h.par ?? '–'}</span>
        <span class="d ${nm ? nm.cls : ''}">${h.done ? h.strokes : 'GU'}</span>${vs ? lvs.map((lv, j) => { const c = hc(h, j); return `<span>${c && c.done ? c.strokes : 'GU'}</span>`; }).join('') : `<span>${h.done ? toPar(h.strokes, h.par) : ''}</span>`}</div>`;
    }).join('')}
    <div class="card-r total" ${grid}><span></span><span class="tp">TOTAL</span><span>${parT}</span><span class="s">${meT}</span>${vs ? comT.map((x) => `<span>${x}</span>`).join('') : `<span>${fmtD(d)}</span>`}</div>
    <div class="card-r total pt" ${grid}><span></span><span class="tp">PT</span><span></span><span class="s">${mePt}</span>${vs ? comPt.map((x) => `<span>${x}</span>`).join('') : '<span></span>'}</div></div>
    <p class="muted small">ギブアップしたホールは「パー+4」、パーがわからないホールはパー4で数えます${lvs.length > 1 ? `。${names.map((n, i) => `${'ABCD'[i]}＝${esc(n)}`).join('・')}` : ''}</p>`;
  const sq = (h) => { if (!h.done) return '⬛'; const c = scoreName(h.strokes, h.par).cls; return c === 'par' ? '🟩' : c === 'bogey' ? '🟨' : '🟥'; };
  setButtons([
    { label: 'もう1ラウンド', cls: 'primary', fn: () => startSession({ mode: s.mode, coms: s.coms, auto: s.auto, rule: s.rule, holes: s.holes, base: nextTopic(s.base) }) },
    ...(res === 'lose' ? [{ label: `リベンジ（同じ${s.holes}ホール・同じCOM）`, fn: () => startSession({ mode: s.mode, coms: s.coms, auto: s.auto, rule: s.rule, holes: s.holes, base: s.base, fixed: s.card.map((h) => h.topic).filter(Boolean) }) }] : []),
    { label: 'スコアをシェア', fn: () => shareResult(`⛳ ウィキゴルフ ${s.holes}ホール\n${meT}打（PAR ${parT}・${fmtD(d)}）・${mePt}pt\n${s.card.map(sq).join('')}\n${location.origin}${location.pathname}`) },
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
let dailyTab = 'today';
$('dy-tabs').addEventListener('click', (e) => { const b = e.target.closest('button[data-t]'); if (!b) return; sfx.click(); dailyTab = b.dataset.t; openDaily(); });
async function openDaily() {
  show('daily');
  const day = dailyKey();
  const p = dailyPair();
  $('dy-tabs').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.t === dailyTab));
  $('dy-title').textContent = dailyTab === 'week' ? '今週の今日のホールの合計（月曜から）' : `${day}　${p.start} → ${p.goal}`;
  $('dy-body').innerHTML = '<p class="muted center">読みこみ中…</p>';
  if (dailyTab === 'week') { renderWeekly(); return; }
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

/** 週間リーグ（#17） */
async function renderWeekly() {
  const w = await social.weeklyBoard().catch(() => null);
  if (dailyTab !== 'week') return;
  if (!w) { $('dy-body').innerHTML = '<p class="muted center">リーグを読みこめませんでした</p>'; return; }
  const mine = w.list.findIndex((e) => e.pid === PID);
  $('dy-body').innerHTML = `<div class="stats"><div><small>DAYS</small><b>${w.days.length}<span>/7</span></b><i>今週の日数</i></div><div><small>PLAYERS</small><b>${w.list.length}</b><i>参加者</i></div><div><small>YOU</small><b>${mine >= 0 ? `${mine + 1}位` : '–'}</b><i>あなたの順位</i></div></div>
    <div class="card"><div class="card-h"><span>#</span><span>なまえ</span><span>日</span><span>⛳</span><span>差</span></div>
    ${w.list.slice(0, 50).map((e, i) => `<div class="card-r ${e.pid === PID ? 'meline' : ''}"><span class="no">${i + 1}</span><span class="tp">${esc(e.name)}</span><span>${e.days}</span><span>${e.cups}</span><span class="s">${fmtD(e.total)}</span></div>`).join('') || '<p class="muted center">今週はまだだれもいません</p>'}</div>
    <p class="muted small">差＝パーとの差の合計。ギブアップした日は+5、まだ回っていない日も+5で数えます。毎日回るほど有利！</p>`;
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
    <div class="btns col"><button class="btn primary" data-a="solo">ひとりで回る</button><button class="btn" data-a="com">COM（${esc(coms.map((c) => COM_LEVELS[c.lv].name).join('・'))}）と回る</button>
    <div class="row"><button class="btn" data-a="like">いいね</button><button class="btn" data-a="share">コースを送る</button></div><button class="btn ghost" data-a="close">閉じる</button></div>`);
  m.el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    sfx.click();
    const a = b.dataset.a;
    if (a === 'close') m.close();
    else if (a === 'like') toast((await social.likeCourse(id)) ? 'いいねしました' : 'いいねずみです');
    else if (a === 'share') shareResult(`ウィキゴルフのコース「${c.name}」\n${c.start} → ${c.goal}\n${social.courseUrl(id)}`);
    else { m.close(); startSession({ mode: a, coms: a === 'com' ? coms.map((c) => ({ ...c })) : [], holes: 1, courseId: id, base: { kind: 'custom', start: c.start, goal: c.goal, strict: !!c.strict, hazards: !!(c.hazardList || []).length, hazardList: c.hazardList || [], clubs: true } }); }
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
    <div class="badges">${social.BADGES.map(([id, name, desc], i) => `<div class="bdg ${b[id] ? 'got' : ''}" style="--i:${Math.min(i, 30)}"><div class="bdg-i">${b[id] ? star : lock}</div><b>${esc(name)}</b><small>${esc(desc)}</small></div>`).join('')}</div>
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
  { const p = dailyPair(); $('sc-topic').textContent = `${p.start} → ${p.goal}`; setMood(p); }
  const sv = ls.json(SAVE, null);
  const el = $('resume');
  if (sv && sv.sess && sv.hole && Date.now() - sv.t < 12 * 3600 * 1000) {
    const h = sv.hole.topic;
    const n = sv.between ? sv.sess.idx + 2 : sv.sess.idx + 1;
    el.classList.remove('hidden');
    el.innerHTML = `<span class="bt">続きから</span><small>HOLE ${n}${sv.sess.holes > 1 ? ` / ${sv.sess.holes}` : ''}${sv.between ? '' : ` ・ ${esc(h.start)} → ${esc(h.goal)}${sv.st ? ` ・ ${sv.st.strokes}打` : ''}`}</small>`;
  } else el.classList.add('hidden');
  const hc = handicap();
  const L = social.level();
  $('home-hcp').innerHTML = `<span class="lvl">Lv${L.lv} ${esc(L.title)}</span>${hc == null ? '' : ` ・ HANDICAP ${fmtHcp(hc)}`}
    <span class="xpbar" title="次のレベルまで ${L.next - L.xp}"><i style="width:${Math.round((L.xp / L.next) * 100)}%"></i></span>${social.xp2Left() ? `<span class="x2chip">経験値2倍 ×${social.xp2Left()}</span>` : ''}`;
}
$('resume').addEventListener('click', () => {
  sfx.click();
  const sv = ls.json(SAVE, null);
  if (!sv) return;
  endGame();
  sess = sv.sess;
  sess.coms = sessComs(sess);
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
  else if (to === 'bingo') openBingo();
  else if (to === 'looks') openLooks();
  else show(to);
});

const SPK = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/>';
const drawSound = () => { $('sound-btn').innerHTML = `${SPK}${isSoundOn() ? '<path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>' : '<path d="M17 9l5 6M22 9l-5 6"/>'}</svg>`; };
$('sound-btn').addEventListener('click', () => { toggleSound(); drawSound(); sfx.click(); });
drawSound();

// ---------- ビンゴ ----------
let bgKind = ls.get('wg_bgkind') === 'random' ? 'random' : 'daily';
let bgLines = +(ls.get('wg_bglines') || 1);
const bingoApp = () => ({ show, countdown, addRecord, shareResult, openBingo });
function renderBingoSetup() {
  $('bg-kind').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.k === bgKind));
  $('bg-lines').querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.n === bgLines));
  $('bg-kind-d').textContent = bgKind === 'daily' ? `${dailyKey()} のカード。今日はみんな同じカードで、同じスタート` : '毎回ちがうカード';
  $('bg-best').textContent = bingo.bestText(bgKind === 'daily' ? dailyKey() : null, bgLines);
}
function openBingo() { endGame(); sess = null; bingo.stopBingo(); renderBingoSetup(); show('bingo'); }
$('bg-kind').addEventListener('click', (e) => { const b = e.target.closest('button[data-k]'); if (!b) return; sfx.click(); bgKind = b.dataset.k; ls.set('wg_bgkind', bgKind); renderBingoSetup(); });
$('bg-lines').addEventListener('click', (e) => { const b = e.target.closest('button[data-n]'); if (!b) return; sfx.click(); bgLines = +b.dataset.n; ls.set('wg_bglines', String(bgLines)); renderBingoSetup(); });
$('bg-start').addEventListener('click', async (e) => {
  sfx.click();
  const btn = e.currentTarget;
  btn.disabled = true; btn.textContent = 'カードを作っています…';
  try {
    const daily = bgKind === 'daily' ? dailyKey() : null;
    const card = await bingo.makeCard(daily);
    await bingo.playBingo(bingoApp(), { ...card, lines: bgLines, daily });
  } catch (err) {
    toast(err.message && /[ぁ-ん]/.test(err.message) ? err.message : '通信できませんでした。電波を確認してね');
  } finally { btn.disabled = false; btn.textContent = 'スタート'; }
});

// ---------- 着せかえ ----------
function openLooks() {
  const m = openModal('<div id="lk-body"></div><div class="btns"><button class="btn primary" data-a="close">とじる</button></div>');
  const draw = () => {
    const L = social.look();
    const sec = (k, title, cell) => `<h3>${title}</h3><div class="lk-grid">${social.LOOKS[k].map((it) => {
      const okk = social.lookUnlocked(it);
      const on = L[k].id === it.id;
      return `<button class="lk ${on ? 'on' : ''} ${okk ? '' : 'locked'}" data-k="${k}" data-id="${esc(it.id)}" ${okk ? '' : 'disabled'} title="${esc(okk ? it.name : social.needText(it))}">${cell(it)}<small>${okk ? esc(it.name) : `🔒 ${esc(social.needText(it))}`}</small></button>`;
    }).join('')}</div>`;
    m.el.querySelector('#lk-body').innerHTML = `<h2>着せかえ<small>レベルを上げたりバッジを取ったりすると増えます</small></h2>
      <div class="lk-preview"><span class="lk-ball" style="background:${L.ball.css}"></span><span class="lk-flag" style="color:${L.pin.color}">▶</span><b>${esc(social.withMark(myName() || 'あなた', L.mark.id))}</b></div>
      ${sec('ball', 'ボール', (it) => `<span class="lk-ball" style="background:${it.css}"></span>`)}
      ${sec('pin', 'ピンの旗', (it) => `<span class="lk-flag" style="color:${it.color}">▶</span>`)}
      ${sec('mark', '名前のマーク', (it) => `<span class="lk-mark">${it.id || '–'}</span>`)}`;
  };
  draw();
  m.el.addEventListener('click', (e) => {
    if (e.target.closest('[data-a=close]')) { m.close(); return; }
    const b = e.target.closest('.lk[data-k]');
    if (!b || b.disabled) return;
    sfx.click();
    social.setLook(b.dataset.k, b.dataset.id);
    if (online) online.updateLook();
    draw();
  });
}
social.applyLook();

// 文字の大きさ（#16）：ふつう → 大 → 特大
const FS = ['ふつう', '大きめ', '特大'];
const applyFs = () => { document.body.dataset.fs = ls.get('wg_fs') || '0'; };
const cycleFs = () => { const n = (+(ls.get('wg_fs') || 0) + 1) % FS.length; ls.set('wg_fs', String(n)); applyFs(); toast(`文字の大きさ：${FS[n]}`); };
$('pl-fs').addEventListener('click', () => { sfx.click(); cycleFs(); });
$('fs-btn').addEventListener('click', () => { sfx.click(); cycleFs(); });
applyFs();

// 通信が切れたときの帯（#15）
let wasOff = false;
function renderNet() {
  const off = !navigator.onLine || (online && online.code && !isConnected());
  const el = $('net-banner');
  el.classList.toggle('hidden', !off);
  if (off) el.textContent = !navigator.onLine ? 'インターネットにつながっていません。電波のよい所へ…（つながると自動で戻ります）' : '対戦の通信が切れています。再接続しています…';
  else if (wasOff) toast('通信が戻りました');
  wasOff = off;
}
window.addEventListener('online', renderNet);
window.addEventListener('offline', renderNet);
onConn(() => renderNet());

// プレイ中にページを閉じようとしたら確認
window.addEventListener('beforeunload', (e) => {
  if (document.body.dataset.screen === 'play') { e.preventDefault(); e.returnValue = ''; }
});

/** ホームの空撮の季節と時間帯：お題のことばで決まり、なければ今日の日付と時刻で決まる */
const SEASON_JA = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };
const TIME_JA = { morning: '朝', day: '昼', dusk: '夕方', night: '夜' };
function pickMood(pair, now = new Date()) {
  const txt = `${pair.start} ${pair.goal}`;
  const m = now.getMonth() + 1; const h = now.getHours();
  let season = m >= 3 && m <= 5 ? 'spring' : m >= 6 && m <= 8 ? 'summer' : m >= 9 && m <= 11 ? 'autumn' : 'winter';
  let time = h >= 5 && h < 10 ? 'morning' : h >= 10 && h < 16 ? 'day' : h >= 16 && h < 19 ? 'dusk' : 'night';
  let byTopic = false;
  const kw = [
    [/雪|冬|スキー|スケート|氷|クリスマス|正月|サンタ|ペンギン|北極|南極/, 'season', 'winter'],
    [/桜|サクラ|春|花見|入学|卒業|ひな祭り|梅/, 'season', 'spring'],
    [/紅葉|秋|ハロウィン|月見|もみじ|栗|きのこ|キノコ|稲/, 'season', 'autumn'],
    [/夏|海|花火|祭|プール|かき氷|ひまわり|ヒマワリ|カブトムシ|セミ|甲子園/, 'season', 'summer'],
    [/夜|月$|^月|星|宇宙|銀河|ホタル|フクロウ|吸血鬼|ドラキュラ|オーロラ|天体/, 'time', 'night'],
    [/夕|日没|黄昏|たそがれ/, 'time', 'dusk'],
    [/朝|日の出|夜明け|ニワトリ|ラジオ体操|モーニング/, 'time', 'morning'],
  ];
  for (const [re, k, v] of kw) if (re.test(txt)) { if (k === 'season') season = v; else time = v; byTopic = true; }
  return { season, time, byTopic };
}
let moodKey = '';
function setMood(pair) {
  const sc = document.querySelector('#home .scene');
  const svg = sc && sc.querySelector('svg');
  if (!svg || !svg.querySelector('#hd-tod1')) return;
  const q = new URLSearchParams(location.search).get('mood'); // テスト用：?mood=autumn-dusk
  let { season, time } = pickMood(pair);
  if (q && /^(spring|summer|autumn|winter)-(morning|day|dusk|night)$/.test(q)) [season, time] = q.split('-');
  const key = `${season}-${time}`;
  if (key === moodKey) return;
  moodKey = key;
  sceneMood(svg, season, time);
  sc.dataset.season = season;
  sc.dataset.time = time;
  // 舞うもの：春は花びら、秋は落ち葉、冬は雪
  sc.querySelectorAll('.sc-fx').forEach((e) => e.remove());
  if (season !== 'summer') {
    for (let i = 0; i < 14; i++) {
      const e = document.createElement('i');
      e.className = 'sc-fx';
      e.style.cssText = `left:${(i * 37) % 100}%;--d:${7 + ((i * 13) % 7)}s;--dl:-${(i * 1.7) % 9}s;--x:${((i * 29) % 60) - 30}px;--s:${0.6 + ((i * 7) % 5) / 6}`;
      sc.appendChild(e);
    }
  }
  const tag = $('sc-mood');
  if (tag) tag.textContent = `${SEASON_JA[season]}の${TIME_JA[time]}`;
}

// 比較用（compare.html から使う）：?scene=plain で前の絵、?scene=3d で3D版、?scenePhoto=<Commonsの画像URL> で写真版
(() => {
  const q = new URLSearchParams(location.search);
  const sc = document.querySelector('#home .scene');
  const kind = q.get('scene');
  // 案3（描きこみ版）をふつうのホームに。?scene=plain で前の絵
  if (kind !== 'plain' && kind !== '3d' && !q.get('scenePhoto')) { applyHD(sc.querySelector('svg')); return; }
  if (kind === 'plain') return;
  if (kind === '3d') {
    import('./scene3d.js?v=20').then((m) => {
      sc.classList.add('three');
      const box = document.createElement('div');
      box.className = 'sc-3dbox';
      sc.querySelector('.sc-cam').replaceWith(box);
      m.mount(box);
    }).catch(() => {});
    return;
  }
  const url = q.get('scenePhoto');
  if (!url || !/^https:\/\/upload\.wikimedia\.org\//.test(url)) return;
  const img = document.createElement('img');
  img.src = url;
  img.alt = '';
  img.className = 'sc-photo';
  const w = sc.querySelector('.sc-world');
  w.querySelector('svg').replaceWith(img);
  w.querySelector('.sc-pin').remove();
  sc.classList.add('photo');
  if (q.get('tilt') !== '1') sc.classList.add('flat');
  if (q.get('tint') !== '0') sc.classList.add('tint');
  const cr = q.get('credit');
  if (cr) { const c = document.createElement('div'); c.className = 'sc-credit'; c.textContent = cr.slice(0, 120); sc.appendChild(c); }
})();
if (titleScreen()) renderHome();
else { homeIntroNext = !ss.get('wg_titled') && !new URLSearchParams(location.search).has('room'); show('home'); }
online = new Online({ openReplay, favBtn, show, countdown, holeIntro, showResult, resultExtras, fillReview, addRecord, shareText, shareResult, endLocal: () => { endGame(); sess = null; bingo.stopBingo(); } });
window.__wg = { get game() { return game; }, get sess() { return sess; }, online, startSession, bingo: (o) => bingo.playBingo(bingoApp(), o) };
// ?course=ID でコースを開く
const qc = new URLSearchParams(location.search).get('course');
if (qc) { history.replaceState(null, '', location.pathname); openCourse(qc); }
