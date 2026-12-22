// キャディの振り返り（#16）とルートのリプレイ地図（#13）
import * as wiki from './wiki.js?v=11';
import { esc } from './util.js?v=11';

/**
 * 打ったルートをふり返って、近道があった所を教える
 * @returns {Promise<string[]>} コメント（HTML）
 */
export async function caddieReview({ path, goal, done, hazards = [] }, { max = 3, look = 8 } = {}) {
  const tips = [];
  const hz = new Set(hazards);
  let bl;
  try { bl = await wiki.backlinksCached(goal); } catch { return tips; }
  const isGoal = (t) => t === goal || bl.aliases.has(t);
  const stops = path.slice(0, done ? -1 : undefined);
  const total = path.length - 1;
  for (let i = 0; i < stops.length && i < look && tips.length < max; i++) {
    const here = stops[i];
    const used = done ? total - i : Infinity; // ここからゴールまでに実際にかかった打数
    let links;
    try { links = (await wiki.linksOf(here)).filter((t) => !hz.has(t)); } catch { continue; }
    if (links.some(isGoal) && used > 1) {
      tips.push(`<b>${i}打目の「${esc(here)}」</b>には、ゴール「${esc(goal)}」への<b>直接のリンク</b>がありました（あと1打で行けた）`);
      continue;
    }
    const b = links.find((t) => bl.set.has(t));
    if (b && used > 2) tips.push(`<b>${i}打目の「${esc(here)}」</b>から「${esc(b)}」へ行けば、<b>あと2打</b>でゴールできました`);
  }
  return tips;
}

/**
 * みんなのルートを路線図にして重ねる（#13）
 * runs: [{ name, path, color, me }]
 */
export function routeMap(runs, { goal } = {}) {
  const COLORS = ['#d8b34a', '#ff8a7a', '#7fb8ff', '#8ee0a8', '#d9a6ff', '#ffc27a', '#9fe6e6', '#f3efe2'];
  const lanes = runs.slice(0, 8).map((r, i) => ({ ...r, color: r.color || COLORS[i % COLORS.length] }));
  if (!lanes.length) return '';
  const steps = Math.max(...lanes.map((r) => r.path.length));
  const dx = 78; const dy = 46; const x0 = 20; const y0 = 30;
  const W = x0 * 2 + (steps - 1) * dx + 40; const H = y0 + lanes.length * dy + 10;
  // みんなに共通の最初の部分（ここで分かれた）
  let split = 0;
  while (lanes.every((r) => r.path[split] && r.path[split] === lanes[0].path[split])) split++;
  const where = {}; // 記事 → [[lane, step]...]
  lanes.forEach((r, li) => r.path.forEach((t, si) => { (where[t] = where[t] || []).push([li, si]); }));
  let svg = '';
  // 同じ記事をつなぐ点線
  for (const [t, pts] of Object.entries(where)) {
    if (pts.length < 2 || t === lanes[0].path[0] || t === goal) continue;
    for (let k = 1; k < pts.length; k++) {
      const [a, b] = [pts[k - 1], pts[k]];
      if (a[0] === b[0]) continue;
      svg += `<line x1="${x0 + a[1] * dx}" y1="${y0 + a[0] * dy}" x2="${x0 + b[1] * dx}" y2="${y0 + b[0] * dy}" stroke="#9fc3ae" stroke-dasharray="3 4" stroke-width="1.2"/>`;
    }
  }
  lanes.forEach((r, li) => {
    const y = y0 + li * dy;
    const pts = r.path.map((_, si) => `${x0 + si * dx},${y}`).join(' ');
    svg += `<polyline points="${pts}" fill="none" stroke="${r.color}" stroke-width="${r.me ? 6 : 4}" stroke-linecap="round" stroke-linejoin="round" opacity=".95"/>`;
    r.path.forEach((t, si) => {
      const x = x0 + si * dx;
      const isPin = t === goal;
      const shared = (where[t] || []).some(([l]) => l !== li);
      svg += isPin
        ? `<rect x="${x - 7}" y="${y - 7}" width="14" height="14" rx="2" fill="#071d14" stroke="${r.color}" stroke-width="3"/>`
        : `<circle cx="${x}" cy="${y}" r="${shared ? 7 : 5.5}" fill="${shared ? r.color : '#071d14'}" stroke="${r.color}" stroke-width="3"/>`;
      const label = t.length > 7 ? `${t.slice(0, 6)}…` : t;
      svg += `<text x="${x}" y="${y + 20}" font-size="10" text-anchor="middle" fill="#d6dfd6">${esc(label)}<title>${esc(t)}</title></text>`;
    });
    svg += `<text x="${x0 + (r.path.length - 1) * dx + 16}" y="${y + 4}" font-size="11" fill="${r.color}" font-weight="700">${esc(r.name.slice(0, 8))}</text>`;
  });
  if (lanes.length > 1 && split > 0 && split < steps) {
    const x = x0 + (split - 1) * dx;
    svg += `<text x="${x + 6}" y="14" font-size="10" fill="#d8b34a">▼ ここで分かれた</text>`;
  }
  return `<div class="rmap"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="ルートの路線図">${svg}</svg></div>`;
}
