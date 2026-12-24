// ゴースト（#11）・今日のホールの全国ランキング（#12）・みんなの地図（#18）・コース作り（#19）・バッジと図鑑（#20）
import { ls, PID, myName, esc, toast, sfx } from './util.js?v=20';
import { NET, ensureNet, hashKey, top } from './cloud.js?v=20';
import { dailyKey } from './topics.js?v=20';

const GHOSTS = 'rooms/wgolf-ghosts';
const DAILY = 'rooms/wgolf-daily';
const COURSES = 'rooms/wgolf-courses';
const STATS = 'rooms/wgolf-stats';
const withTimeout = (p, ms, d = null) => Promise.race([p, new Promise((ok) => setTimeout(() => ok(d), ms))]);
const topicKey = (t) => hashKey(`${t.start}|${t.goal}|${(t.hazardList || []).join(',')}`);

// ---------------- ゴースト ----------------
const better = (a, b) => !b || a.strokes < b.strokes || (a.strokes === b.strokes && a.ms < b.ms);

/** カップインしたルートをゴーストとして残す（自分のベスト：端末とサーバー） */
export async function saveGhost(topic, st) {
  if (!st.done) return;
  const g = { name: myName() || 'ななし', path: st.path.slice(0, 40), times: (st.times || []).slice(0, 40), strokes: st.strokes, ms: Math.round(st.ms), t: Date.now() };
  const key = topicKey(topic);
  const local = ls.json('wg_ghosts', {});
  if (better(g, local[key])) { local[key] = g; const ks = Object.keys(local); if (ks.length > 150) delete local[ks[0]]; ls.setJson('wg_ghosts', local); }
  try {
    if (!(await ensureNet())) return;
    await NET.tx(`${GHOSTS}/${key}/${PID}`, (cur) => (better(g, cur) ? g : undefined));
  } catch { /* 保存できなくてもよい */ }
}

/** このお題のゴースト：ほかの人のいちばん良い記録。なければ自分のベスト */
export async function loadGhost(topic, { timeout = 2500 } = {}) {
  const key = topicKey(topic);
  let best = null;
  try {
    const all = await Promise.race([(async () => ((await ensureNet()) ? NET.get(`${GHOSTS}/${key}`) : null))(), new Promise((ok) => setTimeout(() => ok(null), timeout))]);
    for (const [pid, g] of Object.entries(all || {})) if (pid !== PID && g && Array.isArray(g.path) && better(g, best)) best = { ...g, pid };
  } catch { /* なし */ }
  if (best) return { ...best, label: `ゴースト：${best.name}` };
  const mine = ls.json('wg_ghosts', {})[key];
  return mine ? { ...mine, label: 'ゴースト：自己ベスト', self: true } : null;
}

/** このお題のみんなの記録：いちばん少ない打数と、いちばん速いタイム（自分もふくむ） */
export async function bestRecords(topic, { timeout = 3000 } = {}) {
  const key = topicKey(topic);
  const list = [];
  try {
    const all = await Promise.race([(async () => ((await ensureNet()) ? NET.get(`${GHOSTS}/${key}`) : null))(), new Promise((ok) => setTimeout(() => ok(null), timeout))]);
    for (const [pid, g] of Object.entries(all || {})) if (g && Array.isArray(g.path)) list.push({ ...g, me: pid === PID });
  } catch { /* なし */ }
  const mine = ls.json('wg_ghosts', {})[key];
  if (mine && !list.some((g) => g.me)) list.push({ ...mine, me: true });
  if (!list.length) return null;
  const fewest = list.reduce((a, b) => (better(b, a) ? b : a));
  const fastest = list.reduce((a, b) => (b.ms < a.ms || (b.ms === a.ms && b.strokes < a.strokes) ? b : a));
  return { fewest, fastest, n: list.length };
}

/** 経過時間に合わせたゴーストの位置 */
export function ghostAt(g, elapsed) {
  const n = (g.times || []).filter((t) => t <= elapsed).length;
  const done = n >= g.path.length - 1;
  return { name: g.label, strokes: n, cur: g.path[Math.min(n, g.path.length - 1)], done, gaveUp: false, ghost: true };
}

// ---------------- 今日のホール ----------------
/** 最初の1回だけランキングに登録する */
export async function submitDaily(day, entry) {
  try {
    if (!(await ensureNet())) return false;
    const r = await NET.tx(`${DAILY}/${day}/${PID}`, (cur) => (cur ? undefined : { name: myName() || 'ななし', ...entry, t: Date.now() }));
    return r.committed;
  } catch { return false; }
}

export async function dailyBoard(day) {
  if (!(await ensureNet())) return null;
  const v = (await NET.get(`${DAILY}/${day}`)) || {};
  return Object.entries(v).filter(([, e]) => e && typeof e === 'object').map(([pid, e]) => ({ pid, ...e }))
    .sort((a, b) => (!!b.done - !!a.done) || (a.strokes - b.strokes) || (a.ms - b.ms));
}

/** みんなのルートから「よく通った記事」と「よく使われた道」を数える（#18） */
export function knowledgeMap(entries, start, goal) {
  const node = {}; const edge = {};
  for (const e of entries) {
    const p = Array.isArray(e.path) ? e.path : [];
    new Set(p).forEach((t) => { if (t !== start && t !== goal) node[t] = (node[t] || 0) + 1; });
    for (let i = 0; i + 1 < p.length; i++) { const k = `${p[i]}→${p[i + 1]}`; edge[k] = (edge[k] || 0) + 1; }
  }
  const nodes = Object.entries(node).sort((a, b) => b[1] - a[1]).slice(0, 12);
  const edges = Object.entries(edge).sort((a, b) => b[1] - a[1]).slice(0, 8);
  return { nodes, edges, n: entries.length };
}

export function renderKnowledgeMap(km) {
  if (!km.n) return '<p class="muted center">まだだれも回っていません</p>';
  const max = Math.max(1, ...km.nodes.map(([, c]) => c));
  return `<div class="km">
    <h3>よく通った記事</h3>
    ${km.nodes.map(([t, c]) => `<div class="km-row"><span class="km-t">${esc(t)}</span><span class="km-bar"><i style="width:${Math.round((c / max) * 100)}%"></i></span><b>${Math.round((c / km.n) * 100)}%</b></div>`).join('') || '<p class="muted">（スタートからゴールへ直行した人ばかり）</p>'}
    <h3>よく使われた道</h3>
    <ul class="km-edges">${km.edges.map(([k, c]) => `<li>${esc(k)}<b>×${c}</b></li>`).join('')}</ul></div>`;
}

// ---------------- コース作り（#19） ----------------
export async function createCourse(c) {
  if (!(await ensureNet())) throw new Error('通信できませんでした');
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const data = { name: String(c.name || '').slice(0, 24) || `${c.start}→${c.goal}`, by: myName() || 'ななし', byPid: PID, start: c.start, goal: c.goal, hazardList: (c.hazardList || []).slice(0, 5), strict: !!c.strict, plays: 0, likes: 0, t: NET.now() };
  await NET.set(`${COURSES}/${id}`, data);
  const mine = ls.json('wg_mycourses', []);
  mine.unshift(id);
  ls.setJson('wg_mycourses', mine.slice(0, 50));
  return id;
}
export async function getCourse(id) {
  if (!/^[a-z0-9]{6,20}$/.test(String(id)) || !(await ensureNet())) return null;
  const c = await NET.get(`${COURSES}/${id}`);
  return c ? { id, ...c } : null;
}
export async function listCourses(sort = 'plays') { return top(COURSES, sort === 'new' ? 't' : sort, 40); }
export async function playedCourse(id) { try { await NET.tx(`${COURSES}/${id}/plays`, (n) => (n || 0) + 1); } catch { /* 無視 */ } }
export async function likeCourse(id) {
  const liked = new Set(ls.json('wg_liked', []));
  if (liked.has(id)) return false;
  liked.add(id); ls.setJson('wg_liked', [...liked]);
  try { await NET.tx(`${COURSES}/${id}/likes`, (n) => (n || 0) + 1); } catch { /* 無視 */ }
  return true;
}
export const courseUrl = (id) => `${location.origin}${location.pathname}?course=${id}`;

// ---------------- 図鑑とバッジ（#20） ----------------
export const dex = () => ls.json('wg_dex', {});
export function addDex(path) {
  const d = dex();
  let fresh = 0;
  for (const t of path) { if (!d[t]) fresh++; d[t] = (d[t] || 0) + 1; }
  const keys = Object.keys(d);
  if (keys.length > 5000) for (const k of keys.slice(0, keys.length - 5000)) delete d[k];
  ls.setJson('wg_dex', d);
  return fresh;
}

export const BADGES = [
  ['first', 'はじめてのカップイン', '1ホールをカップイン'],
  ['ace', 'ホールインワン', '1打でカップイン'],
  ['birdie', 'バーディー', 'パーより1打少なくカップイン'],
  ['eagle', 'イーグル', 'パーより2打以上少なくカップイン'],
  ['shortest', '最短ルート認定', '証明ずみの最短打数でカップイン'],
  ['parx10', 'パーキーパー', 'パー以下で10回カップイン'],
  ['noback', 'まっすぐ一直線', '戻るを使わずに5打以上でカップイン'],
  ['speed', 'スピードスター', '30秒以内にカップイン'],
  ['obfree', 'OB知らず', 'ハザードありのホールでOBせずにカップイン'],
  ['driver', 'ナイスショット', 'ドライバーを使ってパー以下'],
  ['noclub', '素手の達人', 'クラブを使わずにバーディー以下'],
  ['round9', 'ハーフ完走', '9ホールのラウンドを回りきる'],
  ['round18', '18ホール完走', '18ホールのラウンドを回りきる'],
  ['underround', 'アンダーパー', 'ラウンドの合計をパーより少なく'],
  ['comstrong', 'COMキラー', 'つよいCOMに勝つ'],
  ['comoni', 'おに退治', 'おにのCOMに勝つ'],
  ['comrumble', 'COM総なめ', '3人以上のCOMと対戦して優勝'],
  ['bingo', 'ビンゴ！', 'ビンゴで1列そろえる'],
  ['bingo3', 'トリプルビンゴ', 'ビンゴで3列そろえる'],
  ['champion', 'チャンピオン', 'フレンド対戦で優勝'],
  ['team', 'ナイスペア', 'チーム戦で勝つ'],
  ['ghost', 'ゴーストバスター', 'ゴーストより少ない打数でカップイン'],
  ['daily3', '今日のホール 常連', '今日のホールを3日まわる'],
  ['daily7', '今日のホール 皆勤', '今日のホールを7日まわる'],
  ['genres', 'ジャンル制覇', 'ジャンル別コース8つすべてでカップイン'],
  ['maker', 'コース設計者', 'コースを作って公開'],
  ['dex100', '物知り', '図鑑に100記事'],
  ['dex500', '歩く百科事典', '図鑑に500記事'],
];
export const badges = () => ls.json('wg_badges', {});

/** 条件を満たしたバッジを付ける。新しく取れたものを返す */
export function award(ids) {
  const b = badges();
  const fresh = ids.filter((id) => id && !b[id] && BADGES.some(([k]) => k === id));
  if (!fresh.length) return [];
  for (const id of fresh) b[id] = Date.now();
  ls.setJson('wg_badges', b);
  setTimeout(() => {
    sfx.goal();
    toast(`バッジ獲得：${fresh.map((id) => BADGES.find(([k]) => k === id)[1]).join('・')}`, 3500);
  }, 2600);
  return fresh;
}

/** 1ホールが終わったときのバッジ判定 */
export function holeBadges({ st, par, exact, hazards, clubs, mode, res, comLevel, coms = comLevel ? [comLevel] : [], beaten = 0, ghostStrokes, genre }) {
  const ids = [];
  const recs = ls.json('wg_records', []);
  if (st.done) {
    ids.push('first');
    if (st.strokes === 1) ids.push('ace');
    if (par != null && st.strokes === par - 1) ids.push('birdie');
    if (par != null && st.strokes <= par - 2) ids.push('eagle');
    if (exact && par != null && st.strokes <= par) ids.push('shortest');
    if (recs.filter((r) => r.done && r.par != null && r.strokes <= r.par).length >= 10) ids.push('parx10');
    if (st.strokes >= 5 && !(st.log || []).includes('b')) ids.push('noback');
    if (st.ms <= 30000) ids.push('speed');
    if (hazards && hazards.length && !(st.log || []).includes('o')) ids.push('obfree');
    const used = st.clubsUsed || {};
    if (used.d && par != null && st.strokes <= par) ids.push('driver');
    if (clubs && !used.d && !used.i && !used.p && par != null && st.strokes < par) ids.push('noclub');
    if (ghostStrokes != null && st.strokes < ghostStrokes) ids.push('ghost');
    if (genre) {
      const g = new Set(ls.json('wg_genres', []));
      g.add(genre); ls.setJson('wg_genres', [...g]);
      if (g.size >= 8) ids.push('genres');
    }
  }
  if (mode === 'com' && res === 'win') {
    if (coms.some((l) => l === 'strong' || l === 'oni')) ids.push('comstrong');
    if (coms.includes('oni')) ids.push('comoni');
    if (beaten >= 3) ids.push('comrumble');
  }
  if (mode === 'daily') {
    const n = Object.keys(ls.json('wg_daily', {})).length;
    if (n >= 3) ids.push('daily3');
    if (n >= 7) ids.push('daily7');
  }
  const dn = Object.keys(dex()).length;
  if (dn >= 100) ids.push('dex100');
  if (dn >= 500) ids.push('dex500');
  return award(ids);
}

// ---------------- 週間リーグ（#17） ----------------
/** 今週（月曜から今日まで）の今日のホールの合計。来なかった日は +5 */
export async function weeklyBoard(today = new Date()) {
  if (!(await ensureNet())) return null;
  const dow = (today.getDay() + 6) % 7; // 月曜=0
  const days = [];
  for (let i = dow; i >= 0; i--) { const d = new Date(today); d.setDate(today.getDate() - i); days.push(dailyKey(d)); }
  const boards = await Promise.all(days.map((d) => NET.get(`${DAILY}/${d}`).catch(() => null)));
  const ppl = {};
  boards.forEach((b) => {
    for (const [pid, e] of Object.entries(b || {})) {
      if (!e || typeof e !== 'object') continue;
      const p = ppl[pid] || (ppl[pid] = { pid, name: e.name || 'ななし', days: 0, score: 0, strokes: 0, cups: 0 });
      p.days++;
      p.name = e.name || p.name;
      const par = e.par == null ? 4 : e.par;
      p.score += e.done ? e.strokes - par : 5;
      if (e.done) { p.cups++; p.strokes += e.strokes; }
    }
  });
  const list = Object.values(ppl).map((p) => ({ ...p, total: p.score + 5 * (days.length - p.days) }));
  list.sort((a, b) => a.total - b.total || b.days - a.days);
  return { list, days };
}

// ---------------- レベルと称号（#18） ----------------
const TITLES = [[1, 'ルーキー'], [5, 'アマチュア'], [10, 'セミプロ'], [20, 'プロ'], [30, 'ツアープロ'], [45, 'マスター'], [60, 'レジェンド']];
export const levelTitle = (lv) => TITLES.filter(([n]) => lv >= n).pop()[1];
const needXp = (lv) => 50 + lv * 25;
export function level(total = +(ls.get('wg_xp') || 0)) {
  let lv = 1; let x = total;
  while (x >= needXp(lv) && lv < 99) { x -= needXp(lv); lv++; }
  return { lv, xp: x, next: needXp(lv), total, title: levelTitle(lv) };
}
/** 1ホールでもらえる経験値 */
export function holeXp({ done, pts = 0, res = null }) {
  let x = 5;
  if (done) x += 10 + Math.round(pts / 10);
  if (res === 'win') x += 15;
  return x;
}
export function addXp(n) {
  const before = level();
  ls.set('wg_xp', String(before.total + Math.max(0, Math.round(n))));
  const after = level();
  if (after.lv > before.lv) {
    setTimeout(() => { sfx.goal(); toast(`レベルアップ！ Lv${after.lv}${after.title !== before.title ? `「${after.title}」に昇格` : ''}`, 3500); }, 3200);
  }
  return after;
}
export const hasXp = () => ls.get('wg_xp') != null;

// ---------------- お題の履歴とお気に入り（#19） ----------------
const tk = (t) => `${t.start}→${t.goal}`;
export const favs = () => { const v = ls.json('wg_favs', []); return Array.isArray(v) ? v.filter((f) => f && f.start && f.goal) : []; };
export const isFav = (t) => favs().some((f) => tk(f) === tk(t));
export function toggleFav(t) {
  const list = favs();
  const on = !list.some((f) => tk(f) === tk(t));
  const next = on ? [{ start: t.start, goal: t.goal, hazardList: t.hazardList || [], t: Date.now() }, ...list] : list.filter((f) => tk(f) !== tk(t));
  ls.setJson('wg_favs', next.slice(0, 50));
  return on;
}
/** 最近あそんだお題（同じものは1つ） */
export function topicHistory(n = 20) {
  const seen = new Set();
  const out = [];
  for (const r of ls.json('wg_records', [])) {
    if (!r || !r.start || !r.goal || seen.has(tk(r))) continue;
    seen.add(tk(r));
    out.push({ start: r.start, goal: r.goal, strokes: r.strokes, done: r.done, t: r.t });
    if (out.length >= n) break;
  }
  return out;
}

// ---------------- お題のむずかしさ（みんなの打数）（#20） ----------------
export async function topicStats(topic, { timeout = 1500 } = {}) {
  try {
    if (!(await withTimeout(ensureNet(), timeout, false))) return null;
    return await withTimeout(NET.get(`${STATS}/${topicKey(topic)}`), timeout, null);
  } catch { return null; }
}
export async function addTopicStat(topic, st) {
  try {
    if (!(await ensureNet())) return;
    await NET.tx(`${STATS}/${topicKey(topic)}`, (cur) => {
      const c = cur || {};
      return { n: (c.n || 0) + 1, done: (c.done || 0) + (st.done ? 1 : 0), sum: (c.sum || 0) + (st.done ? st.strokes : 0), t: Date.now() };
    });
  } catch { /* 無視 */ }
}
/** みんなの平均（カップインした人）。少ないうちは null */
export const crowdAvg = (stats) => (stats && stats.done >= 3 ? stats.sum / stats.done : null);
/** パーの見積もりを、みんなの記録で直す（最短が証明ずみなら直さない） */
export function crowdPar(prep, stats) {
  if (!stats || !(stats.done >= 8) || prep.exact) return null;
  const avg = stats.sum / stats.done;
  return Math.max(1, Math.min(6, Math.round(avg)));
}
export const crowdText = (stats) => { const a = crowdAvg(stats); return a == null ? '' : `みんなの平均 ${a.toFixed(1)}打（${stats.done}人）`; };

// ---------------- 着せかえ（ボール・ピン・名前のマーク） ----------------
// need: { lv } レベル、または { badge } バッジで手に入る
export const LOOKS = {
  ball: [
    { id: 'white', name: 'しろ', css: 'radial-gradient(circle at 35% 35%, #fff, #e6e6e6 55%, #a9a9a9)' },
    { id: 'gold', name: 'きん', css: 'radial-gradient(circle at 35% 35%, #fff6cf, #e3bf4c 55%, #9a7417)', need: { lv: 5 } },
    { id: 'red', name: 'あか', css: 'radial-gradient(circle at 35% 35%, #ffd6cf, #e0533c 55%, #8c2414)', need: { badge: 'birdie' } },
    { id: 'sky', name: 'そら', css: 'radial-gradient(circle at 35% 35%, #e3f4ff, #5fb2ea 55%, #1d5f8f)', need: { lv: 10 } },
    { id: 'green', name: 'みどり', css: 'radial-gradient(circle at 35% 35%, #e1ffe9, #4fc27a 55%, #1b6b3a)', need: { badge: 'champion' } },
    { id: 'pink', name: 'ピンク', css: 'radial-gradient(circle at 35% 35%, #ffe3f1, #f07ab3 55%, #a1306a)', need: { badge: 'ace' } },
    { id: 'black', name: 'くろ', css: 'radial-gradient(circle at 35% 35%, #8a8a8a, #2a2a2a 55%, #000)', need: { lv: 20 } },
    { id: 'sakura', name: 'さくら', css: 'radial-gradient(circle at 35% 35%, #fff, #f8d3df 55%, #c47a92)', need: { login: 7 } },
    { id: 'star', name: 'ほし', css: 'radial-gradient(circle at 35% 35%, #fffbe0, #ffd84a 45%, #ff8a2a)', need: { lot: 'ball:star' } },
    { id: 'rainbow', name: 'にじ', css: 'conic-gradient(#ff5e5e, #ffb13b, #ffe94d, #5fd36b, #4fb3ff, #a675ff, #ff5e5e)', need: { lv: 30 } },
  ],
  pin: [
    { id: 'gold', name: 'きん', color: '#d8b34a' },
    { id: 'red', name: 'あか', color: '#e0533c', need: { lv: 3 } },
    { id: 'blue', name: 'あお', color: '#4fa3e8', need: { badge: 'eagle' } },
    { id: 'white', name: 'しろ', color: '#f3efe2', need: { lv: 15 } },
    { id: 'purple', name: 'むらさき', color: '#a675ff', need: { badge: 'comoni' } },
    { id: 'pink', name: 'ピンク', color: '#f07ab3', need: { badge: 'bingo' } },
    { id: 'orange', name: 'だいだい', color: '#f08a3c', need: { login: 14 } },
    { id: 'mint', name: 'ミント', color: '#5fe0c0', need: { lot: 'pin:mint' } },
  ],
  mark: [
    { id: '', name: 'なし' },
    { id: '⛳', name: 'ピン' },
    { id: '🏌️', name: 'ゴルファー', need: { lv: 2 } },
    { id: '🐦', name: 'バーディー', need: { badge: 'birdie' } },
    { id: '🦅', name: 'イーグル', need: { badge: 'eagle' } },
    { id: '🎯', name: '最短', need: { badge: 'shortest' } },
    { id: '⚡', name: 'スピード', need: { badge: 'speed' } },
    { id: '🎱', name: 'ビンゴ', need: { badge: 'bingo' } },
    { id: '👑', name: 'チャンピオン', need: { badge: 'champion' } },
    { id: '👹', name: 'おに退治', need: { badge: 'comoni' } },
    { id: '🔥', name: 'ほのお', need: { lv: 15 } },
    { id: '🌈', name: 'にじ', need: { lv: 25 } },
    { id: '💎', name: 'ダイヤ', need: { lv: 40 } },
    { id: '🗓️', name: 'かいきん', need: { login: 30 } },
    { id: '🍀', name: 'よつば', need: { lot: 'mark:🍀' } },
    { id: '🎁', name: 'プレゼント', need: { lot: 'mark:🎁' } },
  ],
};
export function lookUnlocked(item) {
  const n = item.need;
  if (!n) return true;
  if (n.lv) return level().lv >= n.lv;
  if (n.badge) return !!badges()[n.badge];
  if (n.login) return loginState().total >= n.login;
  if (n.lot) return lotLooks().includes(n.lot);
  return false;
}
export function needText(item) {
  const n = item.need;
  if (!n) return '';
  if (n.lv) return `Lv${n.lv}で手に入る`;
  if (n.login) return `ログイン通算${n.login}日で手に入る`;
  if (n.lot) return 'ログインくじで手に入る';
  const b = BADGES.find(([k]) => k === n.badge);
  return b ? `バッジ「${b[1]}」で手に入る` : '';
}
/** いま着ているもの（持っていないものは初期のものにもどす） */
export function look() {
  const v = ls.json('wg_look', {});
  const get = (k, d) => { const it = LOOKS[k].find((x) => x.id === v[k]); return it && lookUnlocked(it) ? it : LOOKS[k].find((x) => x.id === d); };
  return { ball: get('ball', 'white'), pin: get('pin', 'gold'), mark: get('mark', '') };
}
export function setLook(k, id) { const v = ls.json('wg_look', {}); v[k] = id; ls.setJson('wg_look', v); applyLook(); }
export const myMark = () => look().mark.id;
/** 名前の前にマークをつける */
export const withMark = (name, mark) => (mark ? `${mark} ${name}` : name);
export function applyLook() {
  const L = look();
  document.body.style.setProperty('--ball', L.ball.css);
  document.body.style.setProperty('--pin', L.pin.color);
}

// ---------------- ログインボーナス ----------------
// その日はじめて開くと、7日でひと回りのスタンプカードに1つ押して経験値をもらえる。続けて来ると日が進み、1日あいたら1日目から
export const LOGIN_XP = [20, 25, 30, 35, 40, 50, 100];
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function loginState() {
  const v = ls.json('wg_login', {});
  return { last: v.last || '', streak: +v.streak || 0, total: +v.total || 0, best: +v.best || 0 };
}
const lotLooks = () => { const v = ls.json('wg_lotlooks', []); return Array.isArray(v) ? v : []; };
export const xp2Left = () => +(ls.get('wg_xp2') || 0);
const KIND_JA = { ball: 'ボール', pin: 'ピン', mark: 'マーク' };
/** くじの中身を3つ決める（7日目はレア以上） */
function makePrizes(day) {
  const owned = lotLooks();
  const free = [];
  for (const k of Object.keys(LOOKS)) for (const it of LOOKS[k]) if (it.need && it.need.lot && !owned.includes(it.need.lot)) free.push({ key: it.need.lot, name: it.name, kind: KIND_JA[k] });
  const table = day === 7
    ? [[40, { type: 'xp', n: 150, rank: 'R' }], [30, { type: 'x2', n: 2, rank: 'R' }], [30, { type: 'look', rank: 'SR' }]]
    : [[40, { type: 'xp', n: 30, rank: 'N' }], [25, { type: 'xp', n: 60, rank: 'N' }], [18, { type: 'x2', n: 1, rank: 'R' }], [10, { type: 'xp', n: 150, rank: 'R' }], [7, { type: 'look', rank: 'SR' }]];
  const roll = () => {
    let r = Math.random() * 100;
    for (const [w, p] of table) { if ((r -= w) < 0) return { ...p }; }
    return { ...table[0][1] };
  };
  const out = [];
  for (let i = 0; i < 3; i++) {
    let p = roll();
    if (p.type === 'look') {
      const cand = free.filter((f) => !out.some((o) => o.key === f.key));
      p = cand.length ? { type: 'look', rank: 'SR', ...cand[Math.floor(Math.random() * cand.length)] } : { type: 'xp', n: 300, rank: 'SR' };
    }
    out.push(p);
  }
  return out;
}
export const prizeText = (p) => (p.type === 'xp' ? `+${p.n} XP` : p.type === 'x2' ? `経験値2倍チケット ×${p.n}` : `${p.kind}「${p.name}」`);
/** 今日の分を受け取る（スタンプの経験値）。もう受け取っていたら null */
export function claimLogin(now = new Date()) {
  const s = loginState();
  const today = dayKey(now);
  if (s.last === today) return null;
  const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const streak = s.last === dayKey(y) ? s.streak + 1 : 1;
  const total = s.total + 1;
  const day = ((streak - 1) % 7) + 1;
  const next = { last: today, streak, total, best: Math.max(s.best, streak), lot: { prizes: makePrizes(day), pick: null } };
  ls.setJson('wg_login', next);
  const xp = LOGIN_XP[day - 1];
  addXp(xp);
  const got = [];
  for (const k of Object.keys(LOOKS)) for (const it of LOOKS[k]) if (it.need && it.need.login === total) got.push({ ...it, kind: k });
  return { ...next, day, xp, got, broke: s.streak > 1 && streak === 1 };
}
/** 今日のくじをまだ引いていなければ、その状態を返す */
export function pendingLot(now = new Date()) {
  const v = ls.json('wg_login', {});
  if (v.last !== dayKey(now) || !v.lot || v.lot.pick != null) return null;
  const day = ((v.streak - 1) % 7) + 1;
  return { ...loginState(), lot: v.lot, day, xp: 0, got: [], again: true };
}
/** くじを引く（i 番目のカップ） */
export function pickLot(i) {
  const v = ls.json('wg_login', {});
  if (!v.lot || v.lot.pick != null) return null;
  const p = v.lot.prizes[i];
  v.lot.pick = i;
  ls.setJson('wg_login', v);
  if (p.type === 'xp') addXp(p.n);
  else if (p.type === 'x2') ls.set('wg_xp2', String(xp2Left() + p.n));
  else if (p.type === 'look') ls.setJson('wg_lotlooks', [...lotLooks(), p.key]);
  return p;
}
/** 経験値2倍チケットを1枚使う。使えたら true */
export function useXp2() {
  const n = xp2Left();
  if (n <= 0) return false;
  ls.set('wg_xp2', String(n - 1));
  return true;
}
/** 次にログインで手に入る着せかえ */
export function nextLoginLook(total = loginState().total) {
  let best = null;
  for (const k of Object.keys(LOOKS)) for (const it of LOOKS[k]) if (it.need && it.need.login > total && (!best || it.need.login < best.need.login)) best = { ...it, kind: k };
  return best;
}
export const loginPrizes = () => { const v = ls.json('wg_login', {}); return v.lot ? v.lot.prizes : null; };
