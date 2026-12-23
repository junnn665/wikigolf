// ビンゴ：5×5のマスに記事名が並ぶ。通った記事のマスが埋まり、決めた列数そろえたら勝ち
// まんなかは FREE。カードは「今日のビンゴ」（日付で決まるのでみんな同じ）か、ランダム
import { $, esc, ls, toast, sfx, openModal, fmtTime, rng } from './util.js?v=19';
import { TOPICS, dailyKey } from './topics.js?v=19';
import * as wiki from './wiki.js?v=19';
import { Play } from './play.js?v=19';
import * as social from './social.js?v=19';

const FREE = 12;
/** そろう列：よこ5・たて5・ななめ2 */
export const LINES = (() => {
  const L = [];
  for (let i = 0; i < 5; i++) { L.push([0, 1, 2, 3, 4].map((j) => i * 5 + j)); L.push([0, 1, 2, 3, 4].map((j) => j * 5 + i)); }
  L.push([0, 6, 12, 18, 24], [4, 8, 12, 16, 20]);
  return L;
})();
export const doneLines = (marked) => LINES.filter((l) => l.every((i) => marked[i]));

function hash(s) { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
function shuffle(a, r) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

/** カードを作る（記事があるか確かめて、正式な記事名にする） */
export async function makeCard(daily = null) {
  const r = daily ? rng(hash(`bingo-${daily}`)) : Math.random;
  const pool = shuffle([...TOPICS.E, ...TOPICS.N], r);
  const starts = shuffle([...TOPICS.E], r);
  const cells = [];
  let k = 0;
  while (cells.length < 24 && k < pool.length) {
    const batch = pool.slice(k, k + 24 - cells.length + 3);
    k += batch.length;
    const res = await Promise.all(batch.map((w) => wiki.resolve(w, { allowDisambig: false }).catch(() => null)));
    for (const t of res) if (t && !cells.includes(t) && cells.length < 24) cells.push(t);
  }
  if (cells.length < 24) throw new Error('ビンゴカードを作れませんでした。通信を確認してね');
  let start = null;
  for (const w of starts) {
    const t = await wiki.resolve(w, { allowDisambig: false }).catch(() => null);
    if (t && !cells.includes(t)) { start = t; break; }
  }
  if (!start) throw new Error('スタートの記事を決められませんでした');
  cells.splice(FREE, 0, null);
  return { cells, start };
}

const short = (t) => { const s = String(t).replace(/\s*\(.*?\)$/, ''); return [...s].length > 5 ? `${[...s].slice(0, 4).join('')}…` : s; };
const bestKey = (daily, lines) => `${daily ? 'd' : 'r'}${lines}`;
const shareGrid = (marked) => [0, 1, 2, 3, 4].map((i) => [0, 1, 2, 3, 4].map((j) => { const x = i * 5 + j; return x === FREE ? '⭐' : marked[x] ? '🟩' : '⬜'; }).join('')).join('\n');

/** オンライン用：埋まったマスを '0'/'1' の25文字に */
export const marksStr = (marked) => marked.map((x) => (x ? '1' : '0')).join('');
const fromStr = (s) => [...String(s || '')].map((c) => c === '1');
/** 25マスの小さなグリッド（相手の進み具合・結果用） */
export function tinyGrid(mk) {
  const m = fromStr(mk);
  const ln = new Set(doneLines(m).flat());
  return `<span class="bg-tiny">${Array.from({ length: 25 }, (_, i) => `<i class="${i === FREE ? 'free' : ''} ${m[i] || i === FREE ? 'on' : ''} ${ln.has(i) ? 'line' : ''}"></i>`).join('')}</span>`;
}
/** ビンゴ対戦の順位：先にそろえた人（少ない打数→速い）、そろわなければ列の数→マスの数 */
export function rankBingo(rows) {
  const key = (r) => (r.done ? [0, r.strokes, Math.round(r.ms || 0)] : [1, -(r.bl || 0), -(r.bg || 0), r.strokes || 0]);
  const cmp = (a, b) => { const x = key(a); const y = key(b); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
  rows.sort((a, b) => cmp(a, b) || (b.me ? 1 : 0) - (a.me ? 1 : 0));
  for (const r of rows) {
    const first = rows.findIndex((x) => cmp(x, r) === 0);
    const same = rows.filter((x) => cmp(x, r) === 0).length > 1;
    r.rank = first + 1;
    r.pos = `${same ? 'T' : ''}${first + 1}`;
  }
  return rows;
}
const progText = (r, lines) => (r.done ? `BINGO ${r.strokes}打` : `${r.bl || 0}/${lines}列・${r.bg || 0}マス${r.gaveUp ? '（終了）' : ''}`);

let cur = null; // いまのビンゴ
export function stopBingo() { if (cur && cur.play) cur.play.destroy(); cur = null; }

/**
 * ビンゴを始める
 * app: { show, countdown, addRecord, shareResult, home }
 * opt: { cells, start, lines, daily }
 */
export async function playBingo(app, opt) {
  stopBingo();
  const { cells, start, lines, daily = null } = opt;
  const net = opt.net || null;
  const marked = cells.map((c, i) => i === FREE);
  const left = new Set(cells.filter(Boolean));
  const g = { opt, marked, left, got: [] };
  cur = g;
  // 再読みこみ：通った記事からマスを埋めなおす
  if (net && net.resume && net.resume.path) {
    net.resume.path.forEach((t, n) => { const i = cells.indexOf(t); if (n > 0 && i >= 0 && !marked[i]) { marked[i] = true; left.delete(t); g.got.push({ t, n }); } });
  }
  g.count = () => marked.filter(Boolean).length - 1;
  g.lines = () => doneLines(marked).length;
  g.mk = () => marksStr(marked);
  const lineSet = () => new Set(doneLines(marked).flat());
  const miniHtml = () => {
    const ls_ = lineSet();
    return `<div class="bg-mini">${cells.map((c, i) => `<span class="${i === FREE ? 'free' : ''} ${marked[i] ? 'on' : ''} ${ls_.has(i) ? 'line' : ''} ${i === g.gotI && Date.now() - g.gotAt < 900 ? 'got' : ''}">${i === FREE ? '★' : esc(short(c))}</span>`).join('')}</div>`;
  };
  const head = () => `BINGO<span class="bh-sub">${doneLines(marked).length} / ${lines}列 ・ マス ${marked.filter(Boolean).length - 1}/24 ・ タップでカード</span>`;
  const rivalsHtml = () => {
    if (!net) return '';
    const rows = rankBingo([{ name: 'あなた', me: true, done: g.play && g.play.done, gaveUp: g.play && g.play.gaveUp, strokes: g.play ? g.play.strokes : 0, ms: g.play && g.play.done ? g.play.elapsed : null, bl: g.lines(), bg: g.count(), mk: g.mk() }, ...net.rivals()]);
    return rows.map((r) => `<div class="lb ${r.me ? 'me' : ''} ${r.done ? 'done' : ''} ${r.gaveUp ? 'out' : ''}"><span class="pos">${esc(r.pos)}</span><span class="nm">${r.me ? `<b>${esc(r.name)}</b>` : esc(r.name)}<small>${esc(progText(r, lines))}</small></span><span class="st">${tinyGrid(r.mk)}</span><span class="tp">${r.strokes || 0}打</span></div>`).join('');
  };
  if (!net) await app.countdown();
  if (cur !== g) return;
  app.show('play');
  $('pl-stamp').classList.add('hidden');
  g.play = new Play({
    start, goal: `ビンゴ ${lines}列`, strict: false, par: null, hole: '🎱', hazards: [], clubs: false, noGoal: true, mark: left,
    ...(net ? { limitAt: net.limitAt || null, now: net.now, t0: net.t0, resume: net.resume || null, onSave: net.onSave } : {}),
    boardHtml: () => ({ head: head(), html: miniHtml() + rivalsHtml() }),
    onStandings: () => openCard(g),
    onGoalInfo: () => openCard(g),
    onMove: (st) => {
      const i = cells.indexOf(st.cur);
      if (i >= 0 && !marked[i]) {
        const before = doneLines(marked).length;
        marked[i] = true;
        g.gotI = i; g.gotAt = Date.now();
        left.delete(st.cur);
        g.got.push({ t: st.cur, n: st.strokes });
        sfx.ping();
        const n = doneLines(marked).length;
        if (n > before) toast(n >= lines ? 'BINGO！' : `${n}列そろった！ あと${lines - n}列`, 2600);
        else {
          const reach = LINES.some((l) => l.filter((x) => !marked[x]).length === 1);
          toast(`「${st.cur}」のマスをゲット！${reach && n < lines ? ' リーチ！' : ''}`, 2200);
        }
        if (n >= lines) setTimeout(() => { if (cur === g && g.play && !g.play.done) g.play.finish(true); }, 50);
      }
      if (net && net.onMove) net.onMove(st, g);
      g.play.renderRivals();
    },
    finishFx: () => bingoFx(lines),
    onFinish: (st) => {
      if (net) { net.onFinish(st, g); return; }
      setTimeout(() => { if (cur === g) showResult(app, g, st); }, st.done ? 2200 : 0);
    },
  });
  g.play.renderRivals();
  return g;
}

function bingoFx(lines) {
  const el = document.createElement('div');
  el.className = 'cupin ace';
  el.innerHTML = `<div class="ci-band"><div class="ci-en">BINGO!</div><div class="ci-ja">ビンゴ<span>${lines}列そろいました</span></div></div>`;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add('out'), 1700);
  setTimeout(() => el.remove(), 2200);
}

/** カードを大きく見る。マスをタップすると、いまの記事のそのリンクの場所へ */
function openCard(g) {
  const { cells } = g.opt;
  const ln = new Set(doneLines(g.marked).flat());
  const m = openModal(`<h2>ビンゴカード<small>${g.opt.daily ? `今日のビンゴ ${esc(g.opt.daily)}` : 'ランダムカード'} ・ ${g.opt.lines}列そろえたら勝ち。マスをタップすると、いまの記事のリンクをさがします</small></h2>
    <div class="bg-card">${cells.map((c, i) => `<button class="${i === FREE ? 'free' : ''} ${g.marked[i] ? 'on' : ''} ${ln.has(i) ? 'line' : ''}" data-i="${i}" ${i === FREE ? 'disabled' : ''}>${i === FREE ? 'FREE' : esc(c)}</button>`).join('')}</div>
    <div class="btns"><button class="btn primary" data-a="close">とじる</button></div>`);
  m.el.addEventListener('click', (e) => {
    if (e.target.closest('[data-a=close]')) { m.close(); return; }
    const b = e.target.closest('[data-i]');
    if (!b) return;
    const t = cells[+b.dataset.i];
    if (g.marked[+b.dataset.i]) { toast(`「${t}」はもうゲットしています`); return; }
    const a = document.querySelector(`#article a.wg-a[data-t="${CSS.escape(t)}"]`);
    m.close();
    if (!a) { toast(`いまの記事には「${t}」へのリンクがありません`); return; }
    const det = a.closest('details');
    if (det) det.open = true;
    a.scrollIntoView({ behavior: 'smooth', block: 'center' });
    a.classList.remove('wg-flash'); void a.offsetWidth; a.classList.add('wg-flash');
  });
}

function showResult(app, g, st) {
  const { cells, lines, daily, start } = g.opt;
  const n = doneLines(g.marked).length;
  const ok = st.done;
  const key = bestKey(daily, lines);
  const best = ls.json('wg_bingo_best', {});
  const prev = best[daily ? `${key}-${daily}` : key];
  const isBest = ok && (!prev || st.strokes < prev.strokes || (st.strokes === prev.strokes && st.ms < prev.ms));
  if (isBest) { best[daily ? `${key}-${daily}` : key] = { strokes: st.strokes, ms: Math.round(st.ms) }; ls.setJson('wg_bingo_best', best); }
  app.addRecord({ mode: 'bingo', start, goal: `ビンゴ${lines}列`, strokes: st.strokes, done: ok, ms: st.ms, par: null });
  social.addDex(st.path);
  const ids = [];
  if (n >= 1) ids.push('bingo');
  if (n >= 3) ids.push('bingo3');
  social.award(ids);
  app.show('result');
  $('res-head').className = `res-head ${ok ? 'win' : 'lose'}`;
  $('res-head').innerHTML = `<div class="res-en">${ok ? 'BINGO!' : 'NO BINGO'}</div>
    <div class="res-title">${ok ? `${st.strokes}打でビンゴ` : `${n}列 / ${lines}列`}</div>
    <div class="res-sub">${[daily ? `今日のビンゴ ${esc(daily)}` : 'ランダムカード', `${lines}列`, fmtTime(st.ms), `マス ${g.marked.filter(Boolean).length - 1}/24`, isBest ? '自己ベスト！' : prev ? `ベスト ${prev.strokes}打` : ''].filter(Boolean).join(' ・ ')}</div>`;
  const ln = new Set(doneLines(g.marked).flat());
  $('res-body').innerHTML = `<div class="board-h">BINGO CARD</div>
    <div class="bg-card result">${cells.map((c, i) => `<a class="${i === FREE ? 'free' : ''} ${g.marked[i] ? 'on' : ''} ${ln.has(i) ? 'line' : ''}" ${c ? `href="${esc(wiki.wikiUrl(c))}" target="_blank" rel="noopener"` : ''}>${i === FREE ? 'FREE' : esc(c)}</a>`).join('')}</div>
    <div class="board-h" style="margin-top:16px">ゲットした順</div>
    <ol class="route">${g.got.map((x) => `<li>${esc(x.t)}<small class="muted"> ・ ${x.n}打目</small></li>`).join('') || '<li class="muted">なし</li>'}</ol>
    <details><summary>ショットの記録（${st.path.length - 1}打）</summary><ol class="route">${st.path.map((t) => `<li><a href="${esc(wiki.wikiUrl(t))}" target="_blank" rel="noopener">${esc(t)}</a></li>`).join('')}</ol></details>`;
  const btns = [
    { label: 'もう一回（新しいカード）', cls: 'primary', fn: () => { stopBingo(); app.openBingo(); } },
    { label: '同じカードでもう一回', fn: () => playBingo(app, g.opt) },
    { label: '結果をシェア', fn: () => app.shareResult(`🎱 ウィキゴルフ ビンゴ${daily ? ` ${daily}` : ''}（${lines}列）\n${ok ? `${st.strokes}打でBINGO！` : `${n}列でギブアップ`} ${fmtTime(st.ms)}\n${shareGrid(g.marked)}\n${location.origin}${location.pathname}`) },
    { label: 'クラブハウスへ（ホーム）', cls: 'ghost', fn: () => { stopBingo(); app.show('home'); } },
  ];
  const box = $('res-btns');
  box.innerHTML = '';
  for (const b of btns) {
    const el = document.createElement('button');
    el.className = `btn big ${b.cls || ''}`;
    el.textContent = b.label;
    el.onclick = () => { sfx.click(); b.fn(el); };
    box.appendChild(el);
  }
  if (g.play) { g.play.destroy(); g.play = null; }
}

/** オンライン対戦の結果（rows は rankBingo ずみ） */
export function showNetResult(app, { g, rows, opt, title, en, cls, buttons }) {
  const { cells, lines, daily } = opt;
  app.show('result');
  $('res-head').className = `res-head ${cls}`;
  $('res-head').innerHTML = `<div class="res-en">${esc(en)}</div><div class="res-title">${esc(title)}</div>
    <div class="res-sub">ビンゴ対戦 ・ ${lines}列 ・ ${daily ? `今日のカード ${esc(daily)}` : 'ランダムカード'}</div>`;
  const marked = g ? g.marked : cells.map((c, i) => i === FREE);
  const ln = new Set(doneLines(marked).flat());
  $('res-body').innerHTML = `<div class="board-h">FINAL LEADERBOARD</div>${rows.map((r) => `<div class="res-row ${r.me ? 'me' : ''} ${r.done ? '' : 'out'}">
      <div class="rr-top"><span class="pos">${esc(r.pos)}</span><span class="nm">${esc(r.name)}</span>
        <b class="sc ${r.done ? '' : 'no'}">${r.done ? `${r.strokes}<small>打</small>` : `${r.bl || 0}<small>列</small>`}</b>
        <span class="tp">${r.done ? fmtTime(r.ms) : `${r.bg || 0}マス`}</span>${tinyGrid(r.mk)}</div>
      <details ${r.me ? 'open' : ''}><summary>ショットの記録（${Math.max(0, (r.path || []).length - 1)}打）</summary><ol class="route">${(r.path || []).map((t) => `<li><a href="${esc(wiki.wikiUrl(t))}" target="_blank" rel="noopener">${esc(t)}${cells.includes(t) ? ' 🎱' : ''}</a></li>`).join('')}</ol></details>
    </div>`).join('')}
    <div class="board-h" style="margin-top:16px">あなたのカード</div>
    <div class="bg-card result">${cells.map((c, i) => `<a class="${i === FREE ? 'free' : ''} ${marked[i] ? 'on' : ''} ${ln.has(i) ? 'line' : ''}" ${c ? `href="${esc(wiki.wikiUrl(c))}" target="_blank" rel="noopener"` : ''}>${i === FREE ? 'FREE' : esc(c)}</a>`).join('')}</div>`;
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

/** ビンゴの設定画面のベスト表示 */
export function bestText(daily, lines) {
  const best = ls.json('wg_bingo_best', {});
  const b = best[daily ? `${bestKey(daily, lines)}-${daily}` : bestKey(null, lines)];
  return b ? `ベスト ${b.strokes}打（${fmtTime(b.ms)}）` : 'まだ記録なし';
}
export const todayKey = () => dailyKey();
