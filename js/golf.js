// ゴルフらしさ：パー（最短打数の見積もり）とスコアの呼び名
import * as wiki from './wiki.js';

const HUBS = ['日本', 'アメリカ合衆国', '東京都', '英語', '中華人民共和国', 'イギリス', 'フランス', 'ドイツ', '日本語', 'ヨーロッパ',
  '第二次世界大戦', '20世紀', '21世紀', '江戸時代', '明治', '昭和', '世界', '動物', '植物', '科学', '歴史', '文化', '食品', '生物'];

/**
 * パー＝スタートからゴールまでの最短打数の見積もり（1〜4）
 *  1: スタートの記事にゴールへのリンクがある
 *  2: スタートのリンク先に「ゴールへリンクしている記事」がある
 *  3: リンク先のリンク先にある（候補をいくつか調べる）
 *  4: それ以外
 */
export async function estimatePar(start, goal, { check = 16 } = {}) {
  const [sl, bl] = await Promise.all([wiki.linksOf(start), wiki.backlinks(goal, 2500)]);
  const isGoal = (t) => t === goal || bl.aliases.has(t);
  if (sl.some(isGoal)) return 1;
  if (sl.some((t) => bl.set.has(t))) return 2;
  const set = new Set(sl);
  const cands = [...HUBS.filter((h) => set.has(h)), ...sl.filter((t) => !HUBS.includes(t)).sort(() => Math.random() - 0.5)].slice(0, check);
  for (let i = 0; i < cands.length; i += 4) {
    const res = await Promise.all(cands.slice(i, i + 4).map((c) => wiki.linksOf(c).catch(() => [])));
    if (res.some((ls) => ls.some((t) => isGoal(t) || bl.set.has(t)))) return 3;
  }
  return 4;
}

/** 時間がかかりすぎたらあきらめる */
export function parWithTimeout(start, goal, ms = 9000) {
  return Promise.race([estimatePar(start, goal).catch(() => null), new Promise((ok) => setTimeout(() => ok(null), ms))]);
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
