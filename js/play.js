// プレイ画面：記事を表示して、青いリンクをタップするごとに1打
import * as wiki from './wiki.js?v=14';
import { $, esc, toast, sfx, openModal, fmtTime } from './util.js?v=14';
import { toPar, scoreName } from './golf.js?v=14';
import { withMark, myMark } from './social.js?v=14';

let current = null;
// ブラウザの「戻る」は1打戻る扱い（#4）
window.addEventListener('popstate', () => {
  if (!current || current.dead) return;
  history.pushState({ wg: 1 }, '');
  if (current.path.length > 1 && !current.done && !current.gaveUp) { toast('ブラウザの戻る＝1打戻る'); current.back(); }
});

export class Play {
  /**
   * @param {object} o
   *  start, goal … 記事名（正式なタイトル）
   *  strict … ナビボックスなし
   *  par, hole … 表示用
   *  hazards … 通れない記事（OB）の配列
   *  clubs … クラブを使えるか
   *  onMove(state) … 1打ごと／onFinish(state) … ゴール／ギブアップ
   *  onSave(state) … 状態が変わるたび（途中から再開用）
   *  rivals() … 相手の進み具合 [{ name, strokes, cur, done, gaveUp, ghost }]
   *  canShoot() … false なら打てない（チーム戦で仲間の番）
   *  limitAt … この時刻（ms）で強制終了（null なら時間制限なし）
   *  now() … 時計
   *  resume … { path, strokes, done, gaveUp, timeUp, ms, log, times, clubsUsed }
   */
  constructor(o) {
    this.o = o;
    this.start = o.start;
    this.goal = o.goal;
    const rs = o.resume || {};
    this.path = Array.isArray(rs.path) && rs.path.length ? rs.path.slice() : [o.start];
    this.strokes = rs.strokes || 0;
    this.log = Array.isArray(rs.log) ? rs.log.slice() : [];       // n=ふつう b=戻る o=OB d=ドライバー
    this.times = Array.isArray(rs.times) ? rs.times.slice() : [];  // 打った時刻（開始からのms）
    this.clubsUsed = { ...(rs.clubsUsed || {}) };
    this.done = !!rs.done;
    this.gaveUp = !!rs.gaveUp;
    this.timeUp = !!rs.timeUp;
    this.busy = false;
    this.t0 = o.t0 || (o.now || Date.now)();
    if ((this.done || this.gaveUp) && rs.ms != null) this.endAt = this.t0 + rs.ms;
    this.page = null;
    this.par = o.par == null ? null : o.par;
    this.hazards = new Set(o.hazards || []);
    $('pl-hole').textContent = o.hole || 1;
    $('pl-clubs').classList.toggle('hidden', !o.clubs);
    $('pl-hz').classList.toggle('hidden', !this.hazards.size);
    $('pl-hz').innerHTML = this.hazards.size ? `<span class="k ob">OB</span>${[...this.hazards].map(esc).join('・')}` : '';
    this.bind();
    this.renderTop();
    this.load(this.cur);
    this.renderTimer();
    this.tick = setInterval(() => this.renderTimer(), 500);
    current = this;
    history.pushState({ wg: 1 }, '');
  }

  now() { return (this.o.now || Date.now)(); }
  get cur() { return this.path[this.path.length - 1]; }
  get elapsed() { return (this.endAt || this.now()) - this.t0; }
  state() {
    return { strokes: this.strokes, path: this.path.slice(), cur: this.cur, done: this.done, gaveUp: this.gaveUp, timeUp: this.timeUp, ms: this.elapsed, log: this.log.slice(), times: this.times.slice(), clubsUsed: { ...this.clubsUsed } };
  }
  save() { if (this.o.onSave) this.o.onSave(this.state()); }

  bind() {
    const art = $('article');
    this.onClick = (e) => {
      const a = e.target.closest('a');
      if (!a || !art.contains(a)) return;
      e.preventDefault();
      if (a.classList.contains('wg-ob')) { this.ob(a); return; }
      if (a.classList.contains('wg-a')) { this.shoot(a.dataset.t, a); return; }
      if (a.classList.contains('wg-anchor')) {
        const id = decodeURIComponent((a.getAttribute('href') || '').slice(1));
        const tgt = id && art.querySelector(`[id="${CSS.escape(id)}"]`);
        if (tgt) tgt.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    };
    this.onKey = (e) => { if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('wg-a')) this.shoot(e.target.dataset.t, e.target); };
    art.addEventListener('click', this.onClick);
    art.addEventListener('keydown', this.onKey);
    this.btns = {
      back: () => this.back(),
      find: () => this.openFind(),
      giveup: () => this.confirmGiveUp(),
      goalinfo: () => (this.o.onGoalInfo ? this.o.onGoalInfo() : this.showGoal()),
      route: () => this.showRoute(),
      toc: () => this.openToc(),
      clubs: () => this.openClubs(),
      standings: () => { if (this.o.onStandings) this.o.onStandings(); },
    };
    this.onBtn = (e) => {
      const b = e.target.closest('[data-play]');
      if (b && this.btns[b.dataset.play]) { sfx.click(); this.btns[b.dataset.play](); }
    };
    $('play').addEventListener('click', this.onBtn);
  }

  destroy() {
    clearInterval(this.tick);
    $('article').removeEventListener('click', this.onClick);
    $('article').removeEventListener('keydown', this.onKey);
    $('play').removeEventListener('click', this.onBtn);
    this.dead = true;
    if (current === this) current = null;
  }

  setPar(n) { this.par = n; this.renderTop(); }

  renderTop() {
    $('pl-start').textContent = this.start;
    $('pl-goal').textContent = this.goal;
    const sEl = $('pl-strokes');
    if (sEl.textContent !== String(this.strokes)) {
      sEl.textContent = this.strokes;
      sEl.classList.remove('tick'); void sEl.offsetWidth; sEl.classList.add('tick');
    }
    $('pl-par').textContent = this.par == null ? 'PAR –' : `PAR ${this.par}`;
    $('pl-back').disabled = this.path.length < 2 || this.done || this.gaveUp;
    const left = ['d', 'i', 'p'].filter((k) => !this.clubsUsed[k]).length;
    $('pl-clubs').querySelector('small').textContent = `のこり${left}`;
    const arc = '<svg class="arc" width="26" height="10" viewBox="0 0 26 10" aria-hidden="true"><path d="M2 8 Q13 -3 24 8"/></svg>';
    $('pl-crumbs').innerHTML = this.path.map((t, i) => `<span class="${i === this.path.length - 1 ? 'now' : ''}">${esc(t)}</span>`).join(arc)
      + (this.done ? '' : `${arc.replace('class="arc"', 'class="arc next"')}<span class="pin">？</span>`);
    const cr = $('pl-crumbs');
    cr.scrollLeft = cr.scrollWidth;
    this.renderRivals();
  }

  renderTimer() {
    if (this.dead) return;
    const el = $('pl-time');
    if (this.o.limitAt) {
      const left = this.o.limitAt - this.now();
      el.textContent = `のこり ${fmtTime(left)}`;
      el.classList.toggle('warn', left < 30000);
      if (left <= 0 && !this.done && !this.gaveUp) this.finish(false, true);
    } else {
      el.textContent = fmtTime(this.elapsed);
    }
    this.renderRivals();
  }

  renderRivals() {
    // ビンゴなど：リーダーボードの代わりに好きな表示
    if (this.o.boardHtml) {
      const b = this.o.boardHtml();
      $('pl-board').classList.remove('hidden');
      $('pl-board-h').innerHTML = b.head;
      $('pl-rivals').innerHTML = b.html;
      return;
    }
    const others = this.o.rivals ? this.o.rivals() : [];
    const box = $('pl-board');
    box.classList.toggle('hidden', !others.length);
    if (!others.length) return;
    const me = this.o.meRow ? this.o.meRow(this) : { name: withMark('あなた', myMark()), strokes: this.strokes, cur: this.cur, done: this.done, gaveUp: this.gaveUp, me: true };
    let rows;
    let head = null;
    if (this.o.rankRows) {
      // フレンド対戦：モードに合わせた順位と点数（pos・st・tp を付けて返す）
      const r = this.o.rankRows([me, ...others], this);
      rows = r.rows; head = r.head;
    } else {
      rows = [me, ...others].sort((a, b) => (b.done - a.done) || (a.gaveUp - b.gaveUp) || (a.strokes - b.strokes));
      const key = (r) => `${r.done}|${r.gaveUp}|${r.strokes}`;
      for (const r of rows) {
        const same = rows.filter((x) => key(x) === key(r)).length > 1;
        r.pos = r.gaveUp ? '–' : `${same ? 'T' : ''}${rows.findIndex((x) => key(x) === key(r)) + 1}`;
        r.st = `${r.strokes}打`;
        r.tp = r.done ? toPar(r.strokes, this.par) : '';
      }
    }
    $('pl-board-h').innerHTML = head || 'LEADERBOARD';
    $('pl-rivals').innerHTML = rows.map((r) => {
      const tp = String(r.tp || '');
      return `<div class="lb ${r.me ? 'me' : ''} ${r.ghost ? 'ghost' : ''} ${r.done ? 'done' : ''} ${r.gaveUp ? 'out' : ''} ${r.pulse ? 'pulse' : ''}">
        <span class="pos">${esc(r.pos)}</span>
        <span class="nm">${r.me ? `<b>${esc(r.name || 'あなた')}</b>` : esc(r.name)}<small>${r.done ? 'CUP IN' : r.gaveUp ? (r.away ? '一時退出' : 'ギブアップ') : `${r.cur ? esc(r.cur) : ''}${r.think ? `<i class="think"> 💭${esc(r.think)}</i>` : ''}`}</small></span>
        <span class="st">${esc(r.st)}</span>
        <span class="tp ${tp.startsWith('−') ? 'under' : ''}">${esc(tp)}</span></div>`;
    }).join('');
  }

  /** 打数をふやさずに表示だけ（開始時・再読みこみ時） */
  load(title) {
    const d = this.done; const g = this.gaveUp;
    this.done = false; this.gaveUp = false;
    const p = this.go(title, { count: false, silent: true });
    this.done = d; this.gaveUp = g;
    return p;
  }

  /** チーム戦：仲間が打った結果に合わせる */
  syncPath(st) {
    if (!st || !Array.isArray(st.path)) return;
    const changed = st.path.join('|') !== this.path.join('|');
    this.path = st.path.slice();
    this.strokes = st.strokes || 0;
    this.log = (st.log || []).slice();
    if (st.done && !this.done) { this.load(this.cur).then(() => this.finish(true, false, true)); return; }
    if (st.gaveUp && !this.gaveUp) { this.finish(false, !!st.timeUp, true); return; }
    if (changed) { sfx.shot(); this.load(this.cur); }
    this.renderTop();
  }

  async go(title, { count = true, from = null, silent = false, kind = 'n' } = {}) {
    if (this.busy || this.done || this.gaveUp) return;
    this.busy = true;
    $('pl-loading').classList.remove('hidden');
    try {
      const page = await wiki.getPage(title, { strict: this.o.strict });
      if (this.dead) return;
      this.page = page;
      if (count) {
        this.strokes++;
        this.path.push(page.title);
        this.log.push(kind);
        this.times.push(this.elapsed);
        sfx.shot();
      }
      $('pl-title').textContent = page.title;
      $('pl-from').textContent = page.from && page.from !== page.title ? `（「${page.from}」から転送）` : '';
      this.render(page.html);
      this.renderTop();
      if (count) { if (this.o.onMove) this.o.onMove(this.state()); this.save(); }
      if (!silent && (page.title === this.goal || (from && from === this.goal))) this.finish(true);
    } catch (e) {
      if (this.dead) return;
      toast(e && e.code === 'missingtitle' ? 'その記事は見つかりませんでした（打数はそのまま）' : '読みこめませんでした。もう一度タップしてね');
      if (this.path.length === 1 && !this.page) {
        $('article').innerHTML = '<div class="err">記事を読みこめませんでした。<br><button class="btn" id="pl-retry">もう一度</button></div>';
        $('pl-retry').onclick = () => { this.busy = false; this.load(title); };
      }
    } finally {
      this.busy = false;
      $('pl-loading').classList.add('hidden');
    }
  }

  /** 記事の本文を表示：最初の部分をすぐ出して、残りは少しずつ（#1） */
  render(html) {
    const art = $('article');
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const root = tpl.content.querySelector('.mw-parser-output') || tpl.content;
    const nodes = [...root.childNodes];
    const box = document.createElement('div');
    box.className = 'mw-parser-output wg-in';
    art.innerHTML = '';
    art.appendChild(box);
    art.scrollTop = 0;
    const token = (this.renderToken = (this.renderToken || 0) + 1);
    const put = (list) => {
      for (const n of list) {
        if (n.nodeType === 1) this.markHazards(n);
        box.appendChild(n);
      }
    };
    put(nodes.splice(0, 25));
    const step = () => {
      if (this.renderToken !== token || this.dead) return;
      if (!nodes.length) { this.buildToc(); return; }
      put(nodes.splice(0, 40));
      (window.requestIdleCallback || ((f) => setTimeout(f, 16)))(step);
    };
    if (nodes.length) setTimeout(step, 30); else this.buildToc();
  }

  markHazards(el) {
    const mk = this.o.mark;
    if (!this.hazards.size && !(mk && mk.size)) return;
    const list = el.matches && el.matches('a.wg-a') ? [el] : el.querySelectorAll('a.wg-a');
    for (const a of list) {
      if (this.hazards.has(a.dataset.t)) { a.classList.add('wg-ob'); a.title = 'OB（通れない記事）'; }
      else if (mk && mk.has(a.dataset.t)) { a.classList.add('wg-mark'); a.title = 'ビンゴのマス'; }
    }
  }

  buildToc() {
    const hs = [...$('article').querySelectorAll('h2')].filter((h) => h.textContent.trim());
    $('pl-toc').classList.toggle('hidden', hs.length < 2);
  }

  openToc() {
    const art = $('article');
    const hs = [...art.querySelectorAll('h2, h3')].filter((h) => h.textContent.trim());
    const m = openModal(`<h2>目次</h2><ul class="toc-list">${hs.map((h, i) => `<li class="${h.tagName === 'H3' ? 'sub' : ''}" data-i="${i}">${esc(h.textContent.trim())}</li>`).join('')}</ul>
      <div class="btns"><button class="btn ghost" data-a="close">閉じる</button></div>`);
    m.el.addEventListener('click', (e) => {
      if (e.target.closest('[data-a=close]')) { m.close(); return; }
      const li = e.target.closest('li[data-i]');
      if (!li) return;
      m.close();
      hs[+li.dataset.i].scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  shoot(title, a) {
    if (this.busy || this.done || this.gaveUp) return;
    if (this.o.canShoot && !this.o.canShoot()) { toast('いまは仲間の番です'); return; }
    if (this.hazards.has(title)) { this.ob(a); return; }
    if (a) { a.classList.add('hit'); flyBall(a); }
    this.go(title, { count: true, from: title });
  }

  /** OB：通れない記事をタップした。+1打で、その場にとどまる（#8） */
  ob(a) {
    if (this.busy || this.done || this.gaveUp) return;
    if (this.o.canShoot && !this.o.canShoot()) { toast('いまは仲間の番です'); return; }
    this.strokes++;
    this.log.push('o');
    this.times.push(this.elapsed);
    sfx.lose();
    if (a) { a.classList.add('ob-hit'); setTimeout(() => a.classList.remove('ob-hit'), 900); }
    toast(`OB！「${a ? a.dataset.t : ''}」は通れません（+1打）`);
    this.renderTop();
    if (this.o.onMove) this.o.onMove(this.state());
    this.save();
  }

  back() {
    if (this.path.length < 2 || this.busy || this.done || this.gaveUp) return;
    if (this.o.canShoot && !this.o.canShoot()) { toast('いまは仲間の番です'); return; }
    this.go(this.path[this.path.length - 2], { count: true, kind: 'b' });
  }

  // ---------- クラブ（#9） ----------
  openClubs() {
    if (this.done || this.gaveUp) return;
    const u = this.clubsUsed;
    const row = (k, name, desc) => `<button class="club ${u[k] ? 'used' : ''}" data-c="${k}" ${u[k] ? 'disabled' : ''}><b>${name}</b><small>${desc}</small><i>${u[k] ? '使用ずみ' : 'のこり1'}</i></button>`;
    const m = openModal(`<h2>クラブ<small>1ホールにそれぞれ1回だけ使えます</small></h2>
      <div class="clubs">
        ${row('d', 'ドライバー', 'ランダムな記事へ大きく飛ばす（1打）。大当たりか大はずれ')}
        ${row('i', 'アイアン', 'いまの記事で、ゴールに近いリンクを光らせる（打数なし）')}
        ${row('p', 'パター', 'ゴールにリンクしている記事を3つ教えてもらう（打数なし）')}
      </div>
      <div class="btns"><button class="btn ghost" data-a="close">閉じる</button></div>`);
    m.el.addEventListener('click', async (e) => {
      if (e.target.closest('[data-a=close]')) { m.close(); return; }
      const b = e.target.closest('[data-c]');
      if (!b || this.clubsUsed[b.dataset.c]) return;
      if (this.o.canShoot && !this.o.canShoot()) { toast('いまは仲間の番です'); return; }
      m.close();
      const k = b.dataset.c;
      this.clubsUsed[k] = true;
      this.renderTop();
      this.save();
      if (k === 'd') this.driver();
      else if (k === 'i') this.iron();
      else this.putter();
    });
  }

  async driver() {
    try {
      const [t] = await wiki.randomTitles(1);
      toast(`ドライバー！「${t}」まで飛んだ`);
      this.go(t, { count: true, from: t, kind: 'd' });
    } catch { toast('うまく打てませんでした（クラブは使ったことになります）'); }
  }

  async iron() {
    const art = $('article');
    let bl;
    try { bl = await wiki.backlinksCached(this.goal); } catch { toast('調べられませんでした'); return; }
    const links = [...art.querySelectorAll('a.wg-a:not(.wg-ob)')];
    let hits = links.filter((a) => a.dataset.t === this.goal || bl.aliases.has(a.dataset.t));
    if (!hits.length) hits = links.filter((a) => bl.set.has(a.dataset.t));
    const seen = new Set();
    hits = hits.filter((a) => (seen.has(a.dataset.t) ? false : seen.add(a.dataset.t))).slice(0, 3);
    if (!hits.length) { toast('この記事には、ゴールにつながる近道はなさそう…'); return; }
    hits.forEach((a) => a.classList.add('wg-iron'));
    const det = hits[0].closest('details');
    if (det) det.open = true;
    hits[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
    toast(`アイアン：光ったリンク（${hits.length}個）はゴールの近くへ行けます`);
  }

  async putter() {
    let bl;
    try { bl = await wiki.backlinksCached(this.goal); } catch { toast('調べられませんでした'); return; }
    const all = [...bl.set].filter((t) => !this.hazards.has(t));
    const pick = all.sort(() => Math.random() - 0.5).slice(0, 3);
    const m = openModal(`<h2>パター<small>この記事からはゴール「${esc(this.goal)}」へリンクがあります</small></h2>
      <ul class="putt">${pick.map((t) => `<li>${esc(t)}</li>`).join('') || '<li>見つかりませんでした</li>'}</ul>
      <div class="btns"><button class="btn primary" data-a="close">とじる</button></div>`);
    m.el.querySelector('[data-a=close]').onclick = () => m.close();
  }

  openFind() {
    if (!this.page) return;
    const art = $('article');
    const all = [...art.querySelectorAll('a.wg-a')];
    const m = openModal(`<h2>キャディ<small>記事の中のリンクを言葉でさがして、その場所へ移動します（打数はふえません）</small></h2>
      <label class="lbl" for="fd-q">さがす言葉</label>
      <input id="fd-q" class="inp" placeholder="ことばを入れてね" autocomplete="off">
      <div class="fd-chips" id="fd-chips"><small>ピンの記事に出てくる言葉：</small><span class="muted">調べています…</span></div>
      <ul class="fd-list" id="fd-list"></ul>
      <div class="btns"><button class="btn ghost" data-a="close">閉じる</button></div>`);
    const q = m.el.querySelector('#fd-q');
    const listEl = m.el.querySelector('#fd-list');
    const draw = () => {
      const v = q.value.trim().toLowerCase();
      const seen = new Set();
      const hits = all.filter((a) => {
        const txt = `${a.textContent} ${a.dataset.t}`.toLowerCase();
        if (v && !txt.includes(v)) return false;
        if (seen.has(a.dataset.t)) return false;
        seen.add(a.dataset.t);
        return true;
      }).slice(0, 80);
      listEl.innerHTML = hits.length ? hits.map((a) => `<li data-i="${all.indexOf(a)}" class="${a.classList.contains('wg-ob') ? 'ob' : ''}">${esc(a.textContent.trim() || a.dataset.t)}${a.textContent.trim() !== a.dataset.t ? `<small>→ ${esc(a.dataset.t)}</small>` : ''}${a.classList.contains('wg-ob') ? '<small>OB</small>' : ''}</li>`).join('') : '<li class="none">見つかりません</li>';
    };
    q.addEventListener('input', draw);
    draw();
    setTimeout(() => q.focus(), 50);
    if (this.o.noGoal) { m.el.querySelector('#fd-chips').remove(); } else
    // ピンの記事に出てくる言葉（#12）。ヒントが強すぎないよう、いまの記事にあるかどうかは教えず、ランダムに8つだけ
    wiki.getPage(this.goal, { strict: this.o.strict }).then((gp) => {
      const box = m.el.querySelector('#fd-chips');
      if (!box) return;
      const words = [...new Set(gp.links)].filter((t) => t !== this.cur && !this.hazards.has(t));
      const pick = words.sort(() => Math.random() - 0.5).slice(0, 8);
      box.innerHTML = `<small>ピンの記事に出てくる言葉（タップでさがす・この記事にあるとはかぎりません）：</small>${pick.map((t) => `<button class="chip" data-w="${esc(t)}">${esc(t)}</button>`).join('') || '<span class="muted">見つかりませんでした</span>'}`;
    }).catch(() => { const box = m.el.querySelector('#fd-chips'); if (box) box.innerHTML = ''; });
    m.el.addEventListener('click', (e) => {
      if (e.target.closest('[data-a=close]')) { m.close(); return; }
      const chip = e.target.closest('[data-w]');
      if (chip) { q.value = chip.dataset.w; draw(); return; }
      const li = e.target.closest('li[data-i]');
      if (!li) return;
      const a = all[+li.dataset.i];
      m.close();
      art.querySelectorAll('.wg-flash').forEach((x) => x.classList.remove('wg-flash'));
      const det = a.closest('details');
      if (det) det.open = true;
      a.scrollIntoView({ behavior: 'smooth', block: 'center' });
      a.classList.add('wg-flash');
    });
  }

  async showGoal() {
    const m = openModal(`<h2><span class="k pin">PIN</span>${esc(this.goal)}</h2><div id="gi-body" class="gi"><p class="muted">読みこみ中…</p></div>
      ${this.hazards.size ? `<p class="center muted">OB：${[...this.hazards].map(esc).join('・')}</p>` : ''}
      <div class="btns"><button class="btn primary" data-a="close">とじる</button></div>`);
    m.el.querySelector('[data-a=close]').onclick = () => m.close();
    const s = await wiki.summary(this.goal);
    const body = m.el.querySelector('#gi-body');
    if (!body) return;
    body.innerHTML = s ? `${s.thumb ? `<img src="${esc(s.thumb)}" alt="">` : ''}<p>${esc(s.text || '（説明がありません）')}</p>` : '<p class="muted">説明を読みこめませんでした</p>';
  }

  showRoute() {
    const m = openModal(`<h2>ショットの記録</h2><ol class="route">${this.path.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
      <div class="btns"><button class="btn primary" data-a="close">とじる</button></div>`);
    m.el.querySelector('[data-a=close]').onclick = () => m.close();
  }

  confirmGiveUp() {
    if (this.done || this.gaveUp) return;
    const m = openModal(`<h2>ギブアップする？</h2><p class="center">このホールはここで終わりになります</p>
      <div class="btns"><button class="btn danger" data-a="yes">ギブアップ</button><button class="btn ghost" data-a="no">つづける</button></div>`);
    m.el.querySelector('[data-a=no]').onclick = () => m.close();
    m.el.querySelector('[data-a=yes]').onclick = () => { m.close(); this.finish(false); };
  }

  finish(ok, timeUp = false, remote = false) {
    if (this.done || this.gaveUp) return;
    this.endAt = this.now();
    if (ok) { this.done = true; sfx.goal(); if (this.o.finishFx) this.o.finishFx(this); else cupIn(this.strokes, this.par); } else { this.gaveUp = true; this.timeUp = timeUp; if (timeUp) toast('時間切れ！'); }
    this.renderTop();
    this.save();
    if (!remote && this.o.onFinish) this.o.onFinish(this.state());
    if (remote && this.o.onRemoteFinish) this.o.onRemoteFinish(this.state());
  }
}

/** ボールがリンクから打数の所へ飛んでいく */
function flyBall(a) {
  try {
    const r = a.getBoundingClientRect();
    const t = $('pl-strokes').getBoundingClientRect();
    const b = document.createElement('div');
    b.className = 'fly-ball';
    document.body.appendChild(b);
    const x0 = r.left + r.width / 2; const y0 = r.top + r.height / 2;
    const x1 = t.left + t.width / 2; const y1 = t.top + t.height / 2;
    const mx = (x0 + x1) / 2; const my = Math.min(y0, y1) - 120;
    const kf = [];
    for (let i = 0; i <= 12; i++) {
      const u = i / 12;
      const x = (1 - u) * (1 - u) * x0 + 2 * (1 - u) * u * mx + u * u * x1;
      const y = (1 - u) * (1 - u) * y0 + 2 * (1 - u) * u * my + u * u * y1;
      kf.push({ transform: `translate(${x - 7}px, ${y - 7}px) scale(${1 + Math.sin(u * Math.PI) * 0.8})` });
    }
    b.animate(kf, { duration: 520, easing: 'ease-out' }).onfinish = () => {
      b.remove();
      const s = $('pl-strokes');
      s.classList.remove('bump'); void s.offsetWidth; s.classList.add('bump');
    };
  } catch { /* 演出なし */ }
}

/** カップインのカットイン */
export function cupIn(strokes, par) {
  const n = scoreName(strokes, par);
  const el = document.createElement('div');
  el.className = `cupin ${n.cls}`;
  el.innerHTML = `<div class="ci-band"><div class="ci-en">${esc(n.en)}</div><div class="ci-ja">${esc(n.ja)}${par != null ? `<span>${strokes}打 ・ PAR ${par}</span>` : ''}</div></div>`;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add('out'), 1700);
  setTimeout(() => el.remove(), 2200);
}

/** ネタバレなしのショット記録（#12）：緑=ふつう 黄=戻る 赤=OB 青=ドライバー */
export function shotSquares(st) {
  const m = { n: '🟩', b: '🟨', o: '🟥', d: '🟦' };
  return (st.log || []).map((k) => m[k] || '🟩').join('') + (st.done ? '⛳' : '🏳');
}
