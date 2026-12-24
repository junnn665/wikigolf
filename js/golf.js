// ゴルフらしさ：パー（最短打数）・ハザード・スコアの呼び名・ハンディキャップ
import * as wiki from './wiki.js?v=20';
import { ls } from './util.js?v=20';

const HUBS = ['日本', 'アメリカ合衆国', '東京都', '英語', '中華人民共和国', 'イギリス', 'フランス', 'ドイツ', '日本語', 'ヨーロッパ',
  '第二次世界大戦', '20世紀', '21世紀', '江戸時代', '明治', '昭和', '世界', '動物', '植物', '科学', '歴史', '文化', '食品', '生物'];
// ハザード（OB）にしやすい「なんでもつながる」記事
const BIG = ['日本', 'アメリカ合衆国', '東京都', '英語', '日本語', '中華人民共和国', 'イギリス'];

/**
 * 最短ルートを調べる（#17）。
 *  { par, exact, route }
 *  par 1・2 は必ず正確。3 はルートが見つかれば正確（2打では行けないことを確かめたうえで3打のルートがある）。
 *  見つからなければ par 4（exact:false＝推定）。hazards の記事は通らない
 */
export async function shortest(start, goal, { hazards = [], check = 16 } = {}) {
  const hz = new Set(hazards);
  const [sl0, bl] = await Promise.all([wiki.linksOf(start), wiki.backlinksCached(goal)]);
  const sl = sl0.filter((t) => !hz.has(t));
  const isGoal = (t) => t === goal || bl.aliases.has(t);
  const near = (t) => bl.set.has(t) && !hz.has(t);
  const hit1 = sl.find(isGoal);
  if (hit1) return { par: 1, exact: true, route: [start, goal] };
  const mid = sl.find(near);
  if (mid) return { par: 2, exact: true, route: [start, mid, goal] };
  const set = new Set(sl);
  const cands = [...HUBS.filter((h) => set.has(h)), ...sl.filter((t) => !HUBS.includes(t)).sort(() => Math.random() - 0.5)].slice(0, check);
  for (let i = 0; i < cands.length; i += 4) {
    const chunk = cands.slice(i, i + 4);
    const res = await Promise.all(chunk.map((c) => wiki.linksOf(c).catch(() => [])));
    for (let k = 0; k < chunk.length; k++) {
      const g = res[k].find(isGoal);
      if (g) return { par: 2, exact: true, route: [start, chunk[k], goal] }; // 転送経由でつながっていた
      const b = res[k].find(near);
      if (b) return { par: 3, exact: true, route: [start, chunk[k], b, goal] };
    }
  }
  return { par: 4, exact: false, route: null };
}

/**
 * 結果画面用の、時間をかけた最短ルートさがし（最速の例）。
 * 前から（スタートのリンクのリンク）と後ろから（ゴールへリンクしている記事へリンクしている記事）を広げて、出会ったところをつなぐ。
 *  { par, exact, route } … 見つからなければ null
 */
export async function deepShortest(start, goal, { hazards = [], budget = 25000, fwd = 80, back = 24 } = {}) {
  const t0 = Date.now();
  const left = () => budget - (Date.now() - t0);
  const quick = await shortest(start, goal, { hazards, check: 24 }).catch(() => null);
  if (quick && quick.route) return quick;
  const hz = new Set(hazards);
  const ok = (t) => !hz.has(t) && t !== start;
  const [sl0, bl] = await Promise.all([wiki.linksOf(start), wiki.backlinksCached(goal)]);
  const isGoal = (t) => t === goal || bl.aliases.has(t);
  const B1 = new Set([...bl.set].filter(ok));
  const F1 = sl0.filter(ok);
  // 前から2段目：F2[記事] = 経由したF1の記事
  const F2 = new Map();
  const cands = [...HUBS.filter((h) => F1.includes(h)), ...F1.filter((t) => !HUBS.includes(t))].slice(0, fwd);
  for (let i = 0; i < cands.length && left() > 0; i += 6) {
    const chunk = cands.slice(i, i + 6);
    const res = await Promise.all(chunk.map((c) => wiki.linksOf(c).catch(() => [])));
    for (let k = 0; k < chunk.length; k++) {
      for (const t of res[k]) {
        if (!ok(t)) continue;
        if (isGoal(t)) return { par: 2, exact: true, route: [start, chunk[k], goal] };
        if (B1.has(t)) return { par: 3, exact: true, route: [start, chunk[k], t, goal] };
        if (!F2.has(t)) F2.set(t, chunk[k]);
      }
    }
  }
  // 後ろから2段目：ゴールの手前の記事へリンクしている記事が、前から2段目にあれば4打
  const bc = [...B1].filter((t) => !t.includes('一覧')).slice(0, back);
  for (let i = 0; i < bc.length && left() > 0; i += 4) {
    const chunk = bc.slice(i, i + 4);
    const res = await Promise.all(chunk.map((c) => wiki.backlinksCached(c, 500).catch(() => ({ set: new Set() }))));
    for (let k = 0; k < chunk.length; k++) {
      for (const t of res[k].set) {
        if (!ok(t)) continue;
        if (F1.includes(t)) return { par: 3, exact: true, route: [start, t, chunk[k], goal] };
        if (F2.has(t)) return { par: 4, exact: false, route: [start, F2.get(t), t, chunk[k], goal] };
      }
    }
  }
  return null;
}

/** ハザードをえらぶ（#8）：大きな記事2つ＋ゴールの近くの記事1つ */
export async function pickHazards(start, goal) {
  const out = BIG.filter((t) => t !== start && t !== goal).slice(0, 2);
  try {
    const [sl, bl] = await Promise.all([wiki.linksOf(start), wiki.backlinksCached(goal)]);
    const s = new Set(sl);
    const cand = [...bl.set].filter((t) => t !== start && t !== goal && !out.includes(t) && !s.has(t));
    if (cand.length) out.push(cand[Math.floor(Math.random() * cand.length)]);
  } catch { /* 2つだけ */ }
  return out;
}

/** ホールの準備：ハザードとパー。時間がかかりすぎたら par:null */
export async function prepareHole(t, { ms = 9000 } = {}) {
  const hazards = t.hazards ? (Array.isArray(t.hazardList) ? t.hazardList : await Promise.race([pickHazards(t.start, t.goal), new Promise((ok) => setTimeout(() => ok([]), 5000))])) : [];
  const sp = await Promise.race([shortest(t.start, t.goal, { hazards }).catch(() => null), new Promise((ok) => setTimeout(() => ok(null), ms))]);
  return { hazards, par: sp ? sp.par : null, exact: !!(sp && sp.exact), route: sp ? sp.route : null };
}

/**
 * 査定ポイント：打数（パーとの差）＋タイム（合計時間をパーで割った「ペース」）
 *  打数：パーで100、1打少ないごとに+25、多いごとに−25（0〜175）
 *  タイム：ペース12秒以内で最大50、60秒で0。さらに打数の点に比例（打数が悪いと速くても伸びない）
 *  ※ むかしは「1打あたりの秒数」で見ていたため、たくさん打つほど速い判定になっていた
 *  スピード評価 S（ペース〜12秒）A（〜20）B（〜35）C（〜60）D
 */
/** クラブを使ったぶんの減点（#13）：アイアン −10・パター −15（ドライバーは1打かかるので減点なし） */
export const clubPenalty = (clubs) => (clubs ? (clubs.i ? 10 : 0) + (clubs.p ? 15 : 0) : 0);
export function rating(strokes, par, ms, done = true, clubs = null) {
  if (!done || ms == null) return null;
  const p = par == null ? 4 : par;
  const base = Math.max(0, Math.min(175, 100 - 25 * (strokes - p)));
  const spd = ms / 1000 / Math.max(1, p);
  const bonus = Math.round(Math.max(0, Math.min(1, (60 - spd) / 48)) * 50 * Math.min(1, base / 100));
  const grade = spd <= 12 ? 'S' : spd <= 20 ? 'A' : spd <= 35 ? 'B' : spd <= 60 ? 'C' : 'D';
  const pen = clubPenalty(clubs);
  return { pts: Math.max(0, base + bonus - pen), base, bonus, pen, spd, grade };
}
const GRADE_JA = { S: '電光石火', A: 'はやい', B: 'ふつう', C: 'じっくり', D: 'のんびり' };
export const gradeName = (g) => GRADE_JA[g] || '';

/** 互換用 */
export async function parWithTimeout(start, goal, ms = 9000) {
  const r = await prepareHole({ start, goal }, { ms });
  return r.par;
}

/** パーとの差の表示（E / −1 / +2） */
export function toPar(strokes, par) {
  if (par == null) return '';
  const d = strokes - par;
  return d === 0 ? 'E' : d < 0 ? `−${-d}` : `+${d}`;
}

/** スコアの呼び名 { en, ja, cls } */
export function scoreName(strokes, par) {
  if (strokes === 1) return { en: 'HOLE IN ONE', ja: 'ホールインワン', cls: 'ace' };
  if (par == null) return { en: 'CUP IN', ja: `${strokes}打でカップイン`, cls: 'par' };
  const d = strokes - par;
  if (d <= -3) return { en: 'ALBATROSS', ja: 'アルバトロス', cls: 'eagle' };
  if (d === -2) return { en: 'EAGLE', ja: 'イーグル', cls: 'eagle' };
  if (d === -1) return { en: 'BIRDIE', ja: 'バーディー', cls: 'birdie' };
  if (d === 0) return { en: 'PAR', ja: 'パー', cls: 'par' };
  if (d === 1) return { en: 'BOGEY', ja: 'ボギー', cls: 'bogey' };
  if (d === 2) return { en: 'DOUBLE BOGEY', ja: 'ダブルボギー', cls: 'bogey' };
  if (d === 3) return { en: 'TRIPLE BOGEY', ja: 'トリプルボギー', cls: 'bogey' };
  return { en: `+${d}`, ja: `${d}オーバー`, cls: 'bogey' };
}

/**
 * ハンディキャップ（#10）：最近20ホールのうち良い8ホールの「パーとの差」の平均×0.96。
 * ギブアップはパー+4として数える。5ホール未満なら null
 */
export function handicap(records = ls.json('wg_records', [])) {
  const xs = records.filter((r) => r.par != null).slice(0, 20).map((r) => (r.done ? r.strokes - r.par : 4));
  if (xs.length < 5) return null;
  const best = xs.sort((a, b) => a - b).slice(0, Math.min(8, xs.length));
  const v = (best.reduce((a, b) => a + b, 0) / best.length) * 0.96;
  return Math.max(0, Math.round(v * 10) / 10);
}
export const fmtHcp = (h) => (h == null ? '–' : h.toFixed(1));
