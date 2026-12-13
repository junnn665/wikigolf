// お題えらびの部品（ひとり／COM の設定画面と、フレンド対戦の待合室で使う）
import * as wiki from './wiki.js';
import { makePair, LEVELS } from './topics.js';
import { esc, sfx, toast } from './util.js';

export const KINDS = [
  ['easy', 'かんたん'], ['normal', 'ふつう'], ['hard', 'むずかしい'], ['random', '🎲 ランダム記事'], ['custom', '✏️ じぶんで'],
];

export function newTopic(kind = 'normal') {
  const t = { kind, strict: false, start: '', goal: '' };
  if (LEVELS[kind]) Object.assign(t, makePair(kind));
  return t;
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
      ${t.kind === 'custom' ? `
        <div class="custom">
          <label class="lbl"><span class="tag s">START</span></label>
          <input class="inp" id="pk-s" list="pk-dl-s" value="${esc(t.start)}" placeholder="スタートの言葉" autocomplete="off">
          <datalist id="pk-dl-s"></datalist>
          <label class="lbl"><span class="tag g">GOAL</span></label>
          <input class="inp" id="pk-g" list="pk-dl-g" value="${esc(t.goal)}" placeholder="ゴールの言葉" autocomplete="off">
          <datalist id="pk-dl-g"></datalist>
        </div>` : `
        <div class="pair">
          <div><span class="tag s">START</span><b>${esc(t.start || '？？？')}</b></div>
          <div class="arrow">↓</div>
          <div><span class="tag g">GOAL</span><b>${esc(t.goal || '？？？')}</b></div>
        </div>
        <div class="row"><button class="btn" data-a="roll">🔄 ほかのお題</button><button class="btn" data-a="swap">⇅ 入れかえ</button></div>`}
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
  };
  el.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    sfx.click();
    if (b.dataset.k) {
      t.kind = b.dataset.k;
      if (LEVELS[t.kind]) Object.assign(t, makePair(t.kind));
      else if (t.kind === 'random') await rollRandom(t);
      else { t.start = ''; t.goal = ''; }
      draw(); onChange(t);
    } else if (b.dataset.a === 'roll') {
      if (t.kind === 'random') { b.disabled = true; await rollRandom(t); } else Object.assign(t, makePair(t.kind));
      draw(); onChange(t);
    } else if (b.dataset.a === 'swap') {
      [t.start, t.goal] = [t.goal, t.start];
      draw(); onChange(t);
    }
  };
  draw();
  return { redraw: draw };
}

async function rollRandom(t) {
  t.start = ''; t.goal = '';
  try { [t.start, t.goal] = await wiki.randomTitles(2); } catch { toast('ランダム記事を読みこめませんでした'); }
}

/** お題が本当にあるか確かめて、正式なタイトルにする。なければ別のお題にする（自分で決めたものはエラー） */
export async function finalize(t) {
  for (let i = 0; i < 6; i++) {
    if (!t.start || !t.goal) {
      if (t.kind === 'custom') throw new Error('スタートとゴールの言葉を入れてね');
      if (t.kind === 'random') await rollRandom(t); else Object.assign(t, makePair(t.kind));
      continue;
    }
    const [s, g] = await Promise.all([wiki.resolve(t.start), wiki.resolve(t.goal)]);
    if (s && g && s !== g) return { start: s, goal: g, strict: !!t.strict, kind: t.kind };
    if (t.kind === 'custom') {
      if (s && g && s === g) throw new Error('スタートとゴールが同じ記事です');
      throw new Error(`「${!s ? t.start : t.goal}」の記事が見つかりません`);
    }
    t.start = ''; t.goal = '';
  }
  throw new Error('お題を決められませんでした。通信を確認してね');
}
