// お題えらびの部品（ひとり／COM の設定画面と、フレンド対戦の待合室で使う）
import * as wiki from './wiki.js?v=10';
import { makePair, LEVELS, GENRES } from './topics.js?v=10';
import { esc, sfx, toast, ls, openModal } from './util.js?v=10';
import { favs, topicHistory, toggleFav, isFav } from './social.js?v=10';

export const KINDS = [
  ['easy', 'かんたん'], ['normal', 'ふつう'], ['hard', 'むずかしい'], ['course', 'ジャンル別コース'], ['random', 'ランダム記事'], ['custom', 'じぶんで'],
];

const listKind = (t) => !!(LEVELS[t.kind] || t.kind === 'course');
const pairOf = (t) => makePair(t.kind === 'course' ? (t.genre || 'food') : t.kind);

// 見つからなかったお題は覚えておいて、次から出さない（#2）
const bad = () => new Set(ls.json('wg_bad', []));
const markBad = (w) => { const b = bad(); b.add(w); ls.setJson('wg_bad', [...b].slice(-200)); };
function freshPair(t) {
  const b = bad();
  for (let i = 0; i < 30; i++) { const p = pairOf(t); if (!b.has(p.start) && !b.has(p.goal)) return p; }
  return pairOf(t);
}

export function newTopic(kind = 'normal', base = {}) {
  const t = { kind, genre: 'food', strict: false, hazards: false, clubs: true, start: '', goal: '', ...base, kind };
  if (listKind(t)) Object.assign(t, freshPair(t));
  return t;
}

/** 次のホールのお題（同じ種類で別のお題） */
export function nextTopic(t) {
  const n = { ...t };
  if (listKind(n)) Object.assign(n, freshPair(n));
  else if (n.kind === 'random') { n.start = ''; n.goal = ''; }
  return n;
}

/**
 * @param {HTMLElement} el
 * @param {object} t お題の状態（書きかえられる）
 * @param {Function} onChange 変わったら呼ぶ（待合室で部屋に保存する用）
 */
export function renderPicker(el, t, onChange = () => {}) {
  const draw = () => {
    el.innerHTML = `<h3>お題</h3>
      <div class="seg wrap kinds">${KINDS.map(([k, n]) => `<button data-k="${k}" class="${t.kind === k ? 'on' : ''}">${n}</button>`).join('')}</div>
      <button class="btn small hist-btn" data-a="hist">☆ 履歴・お気に入りから選ぶ</button>
      ${t.kind === 'course' ? `<div class="genres">${Object.entries(GENRES).map(([k, g]) => `<button data-g="${k}" class="${t.genre === k ? 'on' : ''}">${esc(g.name)}<small>SLOPE ${g.slope}</small></button>`).join('')}</div>` : ''}
      ${t.kind === 'custom' ? `
        <div class="custom">
          <label class="lbl" for="pk-s"><span class="k">TEE</span>スタート</label>
          <input class="inp" id="pk-s" list="pk-dl-s" value="${esc(t.start)}" placeholder="スタートの言葉" autocomplete="off">
          <datalist id="pk-dl-s"></datalist>
          <label class="lbl" for="pk-g"><span class="k pin">PIN</span>ゴール</label>
          <input class="inp" id="pk-g" list="pk-dl-g" value="${esc(t.goal)}" placeholder="ゴールの言葉" autocomplete="off">
          <datalist id="pk-dl-g"></datalist>
        </div>` : `
        <div class="pair">
          <div><span class="k">TEE</span><b>${esc(t.start || '？？？')}</b></div>
          <div class="arrow">↓</div>
          <div><span class="k pin">PIN</span><b>${esc(t.goal || '？？？')}</b></div>
        </div>
        <div class="row"><button class="btn" data-a="roll">ほかのお題</button><button class="btn" data-a="swap">TEE と PIN を入れかえ</button></div>`}
      <h3 style="margin-top:14px">ルール</h3>
      <label class="check"><input type="checkbox" id="pk-hz" ${t.hazards ? 'checked' : ''}> ハザードあり（通れない記事＝OB。踏むと+1打）</label>
      <label class="check"><input type="checkbox" id="pk-cl" ${t.clubs !== false ? 'checked' : ''}> クラブを使う（ドライバー・アイアン・パター 各1回）</label>
      <label class="check"><input type="checkbox" id="pk-strict" ${t.strict ? 'checked' : ''}> きびしいルール（ナビボックスのリンクは使えない）</label>`;
    if (t.kind === 'custom') {
      for (const [id, key] of [['pk-s', 'start'], ['pk-g', 'goal']]) {
        const inp = el.querySelector(`#${id}`);
        let timer = 0;
        inp.addEventListener('input', () => {
          t[key] = inp.value.trim();
          onChange(t);
          clearTimeout(timer);
          timer = setTimeout(async () => {
            try {
              const list = await wiki.suggest(inp.value);
              const dl = el.querySelector(`#pk-dl-${id.slice(-1)}`);
              if (dl) dl.innerHTML = list.map((w) => `<option value="${esc(w)}">`).join('');
            } catch { /* 候補なし */ }
          }, 250);
        });
      }
    }
    el.querySelector('#pk-strict').onchange = (e) => { t.strict = e.target.checked; onChange(t); };
    el.querySelector('#pk-hz').onchange = (e) => { t.hazards = e.target.checked; onChange(t); };
    el.querySelector('#pk-cl').onchange = (e) => { t.clubs = e.target.checked; onChange(t); };
  };
  el.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    sfx.click();
    if (b.dataset.k) {
      t.kind = b.dataset.k;
      if (listKind(t)) Object.assign(t, freshPair(t));
      else if (t.kind === 'random') await rollRandom(t);
      else { t.start = ''; t.goal = ''; }
      draw(); onChange(t);
    } else if (b.dataset.g) {
      t.genre = b.dataset.g;
      Object.assign(t, freshPair(t));
      draw(); onChange(t);
    } else if (b.dataset.a === 'roll') {
      if (t.kind === 'random') { b.disabled = true; await rollRandom(t); } else Object.assign(t, freshPair(t));
      draw(); onChange(t);
    } else if (b.dataset.a === 'hist') {
      pickFromHistory((p) => {
        Object.assign(t, { kind: 'custom', start: p.start, goal: p.goal });
        if ((p.hazardList || []).length) { t.hazards = true; t.hazardList = p.hazardList; } else delete t.hazardList;
        draw(); onChange(t);
      });
    } else if (b.dataset.a === 'swap') {
      [t.start, t.goal] = [t.goal, t.start];
      draw(); onChange(t);
    }
  };
  draw();
  return { redraw: draw };
}

/** 履歴とお気に入りのお題から選ぶ（#19） */
function pickFromHistory(onPick) {
  const m = openModal('<div id="hs-body"></div><div class="btns"><button class="btn ghost" data-a="close">閉じる</button></div>');
  const draw = () => {
    const fv = favs();
    const hs = topicHistory(20);
    const row = (x, i, src) => `<li><button class="hs-pick" data-src="${src}" data-i="${i}"><span>${esc(x.start)} → ${esc(x.goal)}</span>${x.strokes != null ? `<small>${x.done ? `${x.strokes}打` : 'GU'}</small>` : ''}</button><button class="hs-star ${isFav(x) ? 'on' : ''}" data-star="${src}" data-i="${i}" aria-label="お気に入り">${isFav(x) ? '★' : '☆'}</button></li>`;
    m.el.querySelector('#hs-body').innerHTML = `<h2>お題を選ぶ</h2>
      <h3>★ お気に入り</h3>${fv.length ? `<ul class="hs-list">${fv.map((x, i) => row(x, i, 'f')).join('')}</ul>` : '<p class="muted small">☆を押すとお気に入りに入ります</p>'}
      <h3>最近あそんだお題</h3>${hs.length ? `<ul class="hs-list">${hs.map((x, i) => row(x, i, 'h')).join('')}</ul>` : '<p class="muted small">まだありません</p>'}`;
    m.lists = { f: fv, h: hs };
  };
  draw();
  m.el.addEventListener('click', (e) => {
    if (e.target.closest('[data-a=close]')) { m.close(); return; }
    const st = e.target.closest('[data-star]');
    if (st) { sfx.click(); toggleFav(m.lists[st.dataset.star][+st.dataset.i]); draw(); return; }
    const pk = e.target.closest('.hs-pick');
    if (pk) { sfx.click(); m.close(); onPick(m.lists[pk.dataset.src][+pk.dataset.i]); }
  });
}

async function rollRandom(t) {
  t.start = ''; t.goal = '';
  try { [t.start, t.goal] = await wiki.randomTitles(2); } catch { toast('ランダム記事を読みこめませんでした'); }
}

/** お題が本当にあるか確かめて、正式なタイトルにする。なければ別のお題にする（自分で決めたものはエラー） */
export async function finalize(t) {
  const custom = t.kind === 'custom';
  for (let i = 0; i < 8; i++) {
    if (!t.start || !t.goal) {
      if (custom) throw new Error('スタートとゴールの言葉を入れてね');
      if (t.kind === 'random') await rollRandom(t); else Object.assign(t, freshPair(t));
      continue;
    }
    // 自分で決めたお題以外は、曖昧さ回避ページ（同じ名前の記事が並ぶだけのページ）を使わない
    const [s, g] = await Promise.all([wiki.resolve(t.start, { allowDisambig: custom }), wiki.resolve(t.goal, { allowDisambig: custom })]);
    if (s && g && s !== g) return { start: s, goal: g, strict: !!t.strict, hazards: !!t.hazards, clubs: t.clubs !== false, kind: t.kind, genre: t.genre };
    if (custom) {
      if (s && g && s === g) throw new Error('スタートとゴールが同じ記事です');
      throw new Error(`「${!s ? t.start : t.goal}」の記事が見つかりません`);
    }
    if (!s) markBad(t.start);
    if (!g) markBad(t.goal);
    t.start = ''; t.goal = '';
  }
  throw new Error('お題を決められませんでした。通信を確認してね');
}
