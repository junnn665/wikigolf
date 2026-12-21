// ビンゴ：5×5のマスに記事名が並ぶ。通った記事のマスが埋まり、決めた列数そろえたら勝ち
// まんなかは FREE。カードは「今日のビンゴ」（日付で決まるのでみんな同じ）か、ランダム
import { $, esc, ls, toast, sfx, openModal, fmtTime, rng } from './util.js?v=8';
import { TOPICS, dailyKey } from './topics.js?v=8';
import * as wiki from './wiki.js?v=8';
import { Play } from './play.js?v=8';
import * as social from './social.js?v=8';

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
  const marked = cells.map((c, i) => i === FREE);
  const left = new Set(cells.filter(Boolean));
  const g = { opt, marked, left, got: [] };
  cur = g;
  const lineSet = () => new Set(doneLines(marked).flat());
  const miniHtml = () => {
    const ls_ = lineSet();
    return `<div class="bg-mini">${cells.map((c, i) => `<span class="${i === FREE ? 'free' : ''} ${marked[i] ? 'on' : ''} ${ls_.has(i) ? 'line' : ''}">${i === FREE ? '★' : esc(short(c))}</span>`).join('')}</div>`;
  };
  const head = () => `BINGO<span class="bh-sub">${doneLines(marked).length} / ${lines}列 ・ マス ${marked.filter(Boolean).length - 1}/24 ・ タップでカード</span>`;
  await app.countdown();
  if (cur !== g) return;
  app.show('play');
  $('pl-stamp').classList.add('hidden');
  g.play = new Play({
    start, goal: `ビンゴ ${lines}列`, strict: false, par: null, hole: '🎱', hazards: [], clubs: false, noGoal: true, mark: left,
    boardHtml: () => ({ head: head(), html: miniHtml() }),
    onStandings: () => openCard(g),
    onGoalInfo: () => openCard(g),
    onMove: (st) => {
      const i = cells.indexOf(st.cur);
      if (i >= 0 && !marked[i]) {
        const before = doneLines(marked).length;
        marked[i] = true;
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
      g.play.renderRivals();
    },
    finishFx: () => bingoFx(lines),
    onFinish: (st) => setTimeout(() => { if (cur === g) showResult(app, g, st); }, st.done ? 2200 : 0),
  });
  g.play.renderRivals();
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

/** ビンゴの設定画面のベスト表示 */
export function bestText(daily, lines) {
  const best = ls.json('wg_bingo_best', {});
  const b = best[daily ? `${bestKey(daily, lines)}-${daily}` : bestKey(null, lines)];
  return b ? `ベスト ${b.strokes}打（${fmtTime(b.ms)}）` : 'まだ記録なし';
}
export const todayKey = () => dailyKey();
