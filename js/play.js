// プレイ画面：記事を表示して、青いリンクをタップするごとに1打
import * as wiki from './wiki.js';
import { $, esc, toast, sfx, openModal, fmtTime } from './util.js';

export class Play {
  /**
   * @param {object} o
   *  start, goal … 記事名（正式なタイトル）
   *  strict … ナビボックスなし
   *  onMove(state) … 1打ごと
   *  onFinish(state) … ゴール／ギブアップ
   *  rivals() … 相手の進み具合 [{ name, icon, strokes, cur, done, gaveUp, me }]
   *  limitAt … この時刻（ms）で強制終了（null なら時間制限なし）
   *  now() … 時計
   */
  constructor(o) {
    this.o = o;
    this.start = o.start;
    this.goal = o.goal;
    const rs = o.resume || {};
    this.path = Array.isArray(rs.path) && rs.path.length ? rs.path.slice() : [o.start];
    this.strokes = rs.strokes || 0;
    this.done = !!rs.done;
    this.gaveUp = !!rs.gaveUp;
    this.timeUp = !!rs.timeUp;
    this.busy = false;
    this.t0 = o.t0 || (o.now || Date.now)();
    if ((this.done || this.gaveUp) && rs.ms != null) this.endAt = this.t0 + rs.ms;
    this.page = null;
    this.bind();
    this.renderTop();
    this.load(this.cur);
    this.renderTimer();
    this.tick = setInterval(() => this.renderTimer(), 500);
  }

  now() { return (this.o.now || Date.now)(); }
  get cur() { return this.path[this.path.length - 1]; }
  get elapsed() { return (this.endAt || this.now()) - this.t0; }
  state() { return { strokes: this.strokes, path: this.path.slice(), cur: this.cur, done: this.done, gaveUp: this.gaveUp, ms: this.elapsed }; }

  bind() {
    const art = $('article');
    this.onClick = (e) => {
      const a = e.target.closest('a');
      if (!a || !art.contains(a)) return;
      e.preventDefault();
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
      goalinfo: () => this.showGoal(),
      route: () => this.showRoute(),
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
  }

  renderTop() {
    $('pl-start').textContent = this.start;
    $('pl-goal').textContent = this.goal;
    $('pl-strokes').textContent = this.strokes;
    $('pl-back').disabled = this.path.length < 2 || this.done || this.gaveUp;
    $('pl-crumbs').innerHTML = this.path.map((t, i) => `<span class="${i === this.path.length - 1 ? 'now' : ''}">${esc(t)}</span>`).join('<i>›</i>');
    const cr = $('pl-crumbs');
    cr.scrollLeft = cr.scrollWidth;
    this.renderRivals();
  }

  renderTimer() {
    if (this.dead) return;
    const el = $('pl-time');
    if (this.o.limitAt) {
      const left = this.o.limitAt - this.now();
      el.textContent = `⏱ のこり ${fmtTime(left)}`;
      el.classList.toggle('warn', left < 30000);
      if (left <= 0 && !this.done && !this.gaveUp) this.finish(false, true);
    } else {
      el.textContent = `⏱ ${fmtTime(this.elapsed)}`;
    }
    this.renderRivals();
  }

  renderRivals() {
    const list = this.o.rivals ? this.o.rivals() : [];
    const el = $('pl-rivals');
    el.classList.toggle('hidden', !list.length);
    el.innerHTML = list.map((r) => `<div class="rv ${r.done ? 'done' : ''} ${r.gaveUp ? 'out' : ''} ${r.pulse ? 'pulse' : ''}">
      <span class="rv-n">${esc(r.icon || '👤')} ${esc(r.name)}</span>
      <b>${r.strokes}打</b>
      <span class="rv-c">${r.done ? '⛳ ゴール！' : r.gaveUp ? 'ギブアップ' : r.cur ? esc(r.cur) : '…'}</span></div>`).join('');
  }

  /** 打数をふやさずに表示だけ（開始時・再読みこみ時） */
  load(title) {
    const d = this.done; const g = this.gaveUp;
    this.done = false; this.gaveUp = false;
    const p = this.go(title, { count: false, silent: true });
    this.done = d; this.gaveUp = g;
    return p;
  }

  async go(title, { count = true, from = null, silent = false } = {}) {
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
        sfx.shot();
      }
      $('pl-title').textContent = page.title;
      $('pl-from').textContent = page.from && page.from !== page.title ? `（「${page.from}」から転送）` : '';
      const art = $('article');
      art.innerHTML = `<div class="mw-parser-output">${page.html}</div>`;
      art.scrollTop = 0;
      // ゴールへのリンクは見た目を変えない（自分で見つける）。ただし本文先頭へ
      this.renderTop();
      if (count && this.o.onMove) this.o.onMove(this.state());
      if (!silent && (page.title === this.goal || (from && from === this.goal))) this.finish(true);
    } catch (e) {
      if (this.dead) return;
      toast(e && e.code === 'missingtitle' ? 'その記事は見つかりませんでした（打数はそのまま）' : '読みこめませんでした。もう一度タップしてね');
      if (this.path.length === 1 && !this.page) {
        $('article').innerHTML = `<div class="err">記事を読みこめませんでした。<br><button class="btn" id="pl-retry">もう一度</button></div>`;
        $('pl-retry').onclick = () => { this.busy = false; this.load(title); };
      }
    } finally {
      this.busy = false;
      $('pl-loading').classList.add('hidden');
    }
  }

  shoot(title, a) {
    if (this.busy || this.done || this.gaveUp) return;
    if (a) { a.classList.add('hit'); }
    this.go(title, { count: true, from: title });
  }

  back() {
    if (this.path.length < 2 || this.busy || this.done || this.gaveUp) return;
    // 1つ前の記事にもどる（これも1打）
    const prev = this.path[this.path.length - 2];
    this.go(prev, { count: true });
  }

  openFind() {
    if (!this.page) return;
    const art = $('article');
    const all = [...art.querySelectorAll('a.wg-a')];
    const m = openModal(`<h2>🔍 リンクをさがす<small>見つけたリンクの場所へ移動します（打数はふえません）</small></h2>
      <input id="fd-q" class="inp" placeholder="ことばを入れてね" autocomplete="off">
      <ul class="fd-list" id="fd-list"></ul>
      <div class="btns"><button class="btn ghost" data-a="close">閉じる</button></div>`);
    const q = m.el.querySelector('#fd-q');
    const listEl = m.el.querySelector('#fd-list');
    const draw = () => {
      const v = q.value.trim().toLowerCase();
      const seen = new Set();
      const hits = all.filter((a) => {
        const txt = (a.textContent + ' ' + a.dataset.t).toLowerCase();
        if (v && !txt.includes(v)) return false;
        const k = a.dataset.t;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      }).slice(0, 80);
      listEl.innerHTML = hits.length ? hits.map((a) => `<li data-i="${all.indexOf(a)}">${esc(a.textContent.trim() || a.dataset.t)}${a.textContent.trim() !== a.dataset.t ? `<small>→ ${esc(a.dataset.t)}</small>` : ''}</li>`).join('') : '<li class="none">見つかりません</li>';
    };
    q.addEventListener('input', draw);
    draw();
    setTimeout(() => q.focus(), 50);
    m.el.addEventListener('click', (e) => {
      if (e.target.closest('[data-a=close]')) { m.close(); return; }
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
    const m = openModal(`<h2>🎯 ゴール：${esc(this.goal)}</h2><div id="gi-body" class="gi"><p class="muted">読みこみ中…</p></div>
      <div class="btns"><button class="btn primary" data-a="close">とじる</button></div>`);
    m.el.querySelector('[data-a=close]').onclick = () => m.close();
    const s = await wiki.summary(this.goal);
    const body = m.el.querySelector('#gi-body');
    if (!body) return;
    body.innerHTML = s ? `${s.thumb ? `<img src="${esc(s.thumb)}" alt="">` : ''}<p>${esc(s.text || '（説明がありません）')}</p>` : '<p class="muted">説明を読みこめませんでした</p>';
  }

  showRoute() {
    const m = openModal(`<h2>🧭 ここまでのルート</h2><ol class="route">${this.path.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
      <div class="btns"><button class="btn primary" data-a="close">とじる</button></div>`);
    m.el.querySelector('[data-a=close]').onclick = () => m.close();
  }

  confirmGiveUp() {
    if (this.done || this.gaveUp) return;
    const m = openModal(`<h2>🏳 ギブアップする？</h2><p class="center">このお題はここで終わりになります</p>
      <div class="btns"><button class="btn danger" data-a="yes">ギブアップ</button><button class="btn ghost" data-a="no">つづける</button></div>`);
    m.el.querySelector('[data-a=no]').onclick = () => m.close();
    m.el.querySelector('[data-a=yes]').onclick = () => { m.close(); this.finish(false); };
  }

  finish(ok, timeUp = false) {
    if (this.done || this.gaveUp) return;
    this.endAt = this.now();
    if (ok) { this.done = true; sfx.goal(); } else { this.gaveUp = true; this.timeUp = timeUp; if (timeUp) toast('時間切れ！'); }
    this.renderTop();
    if (this.o.onFinish) this.o.onFinish(this.state());
  }
}
