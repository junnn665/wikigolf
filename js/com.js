// COM（コンピューター）のプレイヤー
// ゴールへリンクしている記事（バックリンク）を先に調べておき、
//  1. ゴールへのリンクがあれば打つ
//  2. 「ゴールにリンクしている記事」へのリンクがあればそこへ
//  3. なければ、ゴールの記事に出てくる言葉や、なんでもつながる大きな記事（日本・アメリカ合衆国…）へ
// つよいほど、先読み（候補の記事のリンクを調べる）をして、まちがいが少なくなる
import * as wiki from './wiki.js?v=17';
import { sleep, pick } from './util.js?v=17';

export const COM_LEVELS = {
  baby: { name: 'はじめて', icon: '🐤', see: 0.35, useBack: 0.05, look: 0, blunder: 0.4, back: 150, wait: [10000, 16000], maxHops: 12, desc: 'ほとんど当てずっぽう。ゴールが見えても気づかないことが多い' },
  weak: { name: 'よわい', icon: '🐣', see: 0.5, useBack: 0.15, look: 0, blunder: 0.28, back: 250, wait: [8000, 13000], maxHops: 14, desc: 'よく寄り道して、近道を見のがす' },
  normal: { name: 'ふつう', icon: '🤖', see: 0.8, useBack: 0.35, look: 0, blunder: 0.15, back: 400, wait: [7000, 11000], maxHops: 14, desc: 'ときどき迷う。人と同じくらい' },
  strong: { name: 'つよい', icon: '👾', see: 0.95, useBack: 0.65, look: 3, blunder: 0.07, back: 800, wait: [5500, 9000], maxHops: 14, desc: '少し先読みして近道をねらう' },
  oni: { name: 'おに', icon: '👹', see: 1, useBack: 0.9, look: 8, blunder: 0.02, back: 1500, wait: [4000, 7000], maxHops: 14, desc: 'しっかり先読みして、打つのも速い' },
};
export const COM_ORDER = ['baby', 'weak', 'normal', 'strong', 'oni'];
/** COMの性格（強さとは別のクセ） */
export const COM_STYLES = {
  balanced: { name: 'バランス', short: '', desc: 'ふつうに考える' },
  hub: { name: '大きな記事好き', short: '大物', desc: '日本・アメリカ合衆国など大きな記事を経由したがる' },
  careful: { name: '慎重派', short: '慎重', desc: 'じっくり先読みするが、打つのはおそい' },
  speedy: { name: 'せっかち', short: '速攻', desc: 'すぐ打つが、先読みが浅い' },
};
export const COM_STYLE_ORDER = ['balanced', 'hub', 'careful', 'speedy'];
export const MAX_COMS = 4;
/** COMの名前（ひとりなら「COM（つよい）」、複数なら「COM A（つよい）」） */
export const comName = (level, i = 0, n = 1, style = 'balanced') => {
  const st = COM_STYLES[style] && COM_STYLES[style].short;
  return `COM${n > 1 ? ` ${'ABCDEFGH'[i]}` : ''}（${(COM_LEVELS[level] || COM_LEVELS.normal).name}${st ? `・${st}` : ''}）`;
};

const HUBS = ['日本', 'アメリカ合衆国', '東京都', '英語', '中華人民共和国', 'イギリス', 'フランス', 'ドイツ', '日本語', 'ヨーロッパ',
  '第二次世界大戦', '20世紀', '21世紀', '江戸時代', '明治', '昭和', '平成', '世界', '動物', '植物', '科学', '歴史', '文化', '食品', '生物',
  'テレビ', 'アニメ', '漫画', '音楽', '映画', 'スポーツ', '宗教', '哲学', '数学', '物理学', '化学', '地理学', '人間', 'インターネット'];

export class Com {
  constructor({ start, goal, level = 'normal', style = 'balanced', strict = false, hazards = [], resume = null, onMove = () => {}, onFinish = () => {}, rand = Math.random, t0 = null }) {
    this.t0Fix = t0;
    Object.assign(this, { start: wiki.norm(start), goal: wiki.norm(goal), strict, onMove, onFinish, rand });
    this.hazards = new Set(hazards || []);
    const base = COM_LEVELS[level] || COM_LEVELS.normal;
    this.style = COM_STYLES[style] ? style : 'balanced';
    // 性格で先読みの深さと考える時間を変える
    const k = { careful: [4, 1.35], speedy: [-2, 0.6], hub: [0, 1], balanced: [0, 1] }[this.style];
    this.lv = { ...base, look: Math.max(0, base.look + k[0]), wait: base.wait.map((w) => Math.round(w * k[1])) };
    this.times = resume && Array.isArray(resume.times) ? [...resume.times] : [];
    this.think = '';
    this.level = level;
    this.path = resume && resume.path && resume.path.length ? [...resume.path] : [this.start];
    this.strokes = resume ? resume.strokes || 0 : 0;
    this.done = !!(resume && resume.done);
    this.gaveUp = !!(resume && resume.gaveUp);
    this.stopped = false;
    this.hurry = false;
  }

  get cur() { return this.path[this.path.length - 1]; }

  stop() { this.stopped = true; }
  /** 相手が終わったら早送り */
  rush() { this.hurry = true; if (this.wake) this.wake(); }

  async wait(ms) {
    // 早送りしても、タイムは本来考えるはずだった時間で数える（pt勝負が公平になるように）
    const want = ms;
    if (this.hurry) ms = Math.min(ms, 350);
    const t = Date.now();
    await Promise.race([sleep(ms), new Promise((ok) => { this.wake = ok; })]);
    this.skipped = (this.skipped || 0) + Math.max(0, want - (Date.now() - t));
    this.wake = null;
  }
  /** スタートからの時間（早送りでとばした分もふくむ） */
  get elapsed() { return Date.now() - this.t0 + (this.skipped || 0); }
  /** カップインまでのタイム */
  get ms() { return this.done && this.times.length ? this.times[this.times.length - 1] : null; }

  async prepare() {
    try {
      // 複数のCOMで同じゴールを調べるので、キャッシュを使う
      const b = await wiki.backlinksCached(this.goal, 1500);
      // 弱いCOMほど「ゴールにつながる記事」を少ししか知らない
      this.back = new Set([...b.set].slice(0, this.lv.back || 1500));
      this.aliases = b.aliases;
    } catch { this.back = new Set(); this.aliases = new Set([this.goal]); }
    try { this.goalLinks = new Set((await wiki.getPage(this.goal, { strict: this.strict })).links); } catch { this.goalLinks = new Set(); }
  }

  async run() {
    if (!this.back) await this.prepare();
    if (this.done || this.gaveUp) { if (!this.stopped) this.onFinish(this); return; }
    const [a, b] = this.lv.wait;
    this.t0 = this.t0Fix != null ? this.t0Fix : Date.now() - (this.times.length ? this.times[this.times.length - 1] : 0);
    while (!this.stopped && !this.done) {
      this.think = this.strokes === 0 ? 'コースを下見中…' : '考え中…';
      if (this.strokes >= this.lv.maxHops) { this.gaveUp = true; break; }
      let page;
      try { page = await wiki.getPage(this.cur, { strict: this.strict }); } catch { await this.wait(1500); continue; }
      const next = await this.choose(page.links);
      await this.wait(a + this.rand() * (b - a));
      if (this.stopped) return;
      if (!next) { this.gaveUp = true; break; }
      let landed = next;
      try { landed = (await wiki.getPage(next, { strict: this.strict })).title; } catch { /* そのまま */ }
      this.strokes++;
      this.path.push(landed);
      this.times.push(this.elapsed);
      if (landed === this.goal || this.aliases.has(next)) {
        this.path[this.path.length - 1] = this.goal;
        this.done = true;
      }
      this.onMove(this);
    }
    this.think = '';
    if (!this.stopped) this.onFinish(this);
  }

  async choose(links) {
    const lv = this.lv;
    const visited = new Set(this.path);
    const L = links.filter((t) => !visited.has(t) && !this.hazards.has(t));
    if (!L.length) return null;
    // 1. ゴールが見えている
    const hit = L.find((t) => t === this.goal || this.aliases.has(t));
    if (hit && this.rand() < lv.see) { this.think = 'ピンが見えた！'; return hit; }
    // うっかり：関係なさそうな記事へ寄り道する
    if (this.rand() < (lv.blunder || 0)) {
      const c = pick(L, this.rand);
      this.think = `なんとなく「${c}」へ…`;
      return c;
    }
    // 2. ゴールにリンクしている記事
    const near = L.filter((t) => this.back.has(t));
    if (near.length && this.rand() < lv.useBack) {
      const both = near.filter((t) => this.goalLinks.has(t));
      const c = pick(both.length ? both : near, this.rand);
      this.think = `「${c}」からピンをねらえそう`;
      return c;
    }
    // 3. 先読み
    const related = L.filter((t) => this.goalLinks.has(t));
    const hubs = HUBS.filter((h) => L.includes(h) && !visited.has(h));
    if (this.style === 'hub' && hubs.length && this.rand() < 0.6) { this.think = `大きな記事「${hubs[0]}」へ`; return hubs[0]; }
    if (lv.look > 0) {
      const cands = [...new Set(this.style === 'hub' ? [...hubs, ...related] : [...related, ...hubs])].slice(0, lv.look);
      for (const c of cands) {
        if (this.stopped) return null;
        this.think = `先読み中：${c}`;
        try {
          const ls = await wiki.linksOf(c);
          if (ls.some((t) => t === this.goal || this.aliases.has(t) || this.back.has(t))) { this.think = `「${c}」の先が近い！`; return c; }
        } catch { /* 次の候補 */ }
      }
    }
    if (related.length && this.rand() < 0.7) { const c = pick(related, this.rand); this.think = `ピンに関係ありそうな「${c}」へ`; return c; }
    if (hubs.length && this.rand() < 0.8) { this.think = `いったん大きな記事「${hubs[0]}」へ`; return hubs[0]; }
    this.think = '迷子かも…';
    return pick(L, this.rand);
  }
}
