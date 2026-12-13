// フレンド対戦（Firebase Realtime Database）
// 都道府県ゲーム・トランプデュエルと同じデータベース（odeko-ddb38）を共用。キーに wgolf- をつけて区別する
//
//  部屋：rooms/wgolf-<4ケタ>
//    game:"wgolf", created, host, state:"lobby"|"playing"|"result", round
//    topic: { kind, start, goal, strict }        … 待合室でホストがえらんでいるお題
//    limit: 秒（0 なら時間制限なし）, showCur: 相手のいる記事を見せるか
//    match: { round, start, goal, strict, startAt, limitAt }   … いまの回のお題（正式タイトル）
//    players/<pid>: name, joined, online, round, strokes, cur, path, done, gaveUp, timeUp, ms
//    ev/<id>: { from, name, s, t }   … スタンプ
//  フレンド：rooms/wgolf-presence/<pid> = { name, on, t }、招待：rooms/wgolf-invites/<相手pid>/<自分pid> = { name, code, t }
import { $, esc, ls, ss, PID, myName, saveName, toast, sfx, openModal, sleep } from './util.js';
import { Play } from './play.js';
import { renderPicker, newTopic, finalize } from './picker.js';
import { LEVELS } from './topics.js';
import { parWithTimeout, scoreName, toPar } from './golf.js';

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyARjb_t0hEpQKM_6Wmbzl_H7z-e7rMcKjY',
  authDomain: 'odeko-ddb38.firebaseapp.com',
  databaseURL: 'https://odeko-ddb38-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'odeko-ddb38',
  storageBucket: 'odeko-ddb38.firebasestorage.app',
  messagingSenderId: '310865503380',
  appId: '1:310865503380:web:fb1c2b173cb6fbee70c081',
};
const FIREBASE_VER = '10.12.2';
const KEY = (c) => `rooms/wgolf-${c}`;
const ROOM_TTL = 24 * 60 * 60 * 1000;
const PRESENCE = 'rooms/wgolf-presence';
const INVITES = 'rooms/wgolf-invites';
const INVITE_TTL = 10 * 60 * 1000;
const ONLINE_TTL = 3 * 60 * 1000;
const STAMPS = ['👍', '😂', '😱', '🔥', '🙏', 'ナイス！', 'うわー', '近い！', '迷子…'];
const LIMITS = [[180, '3分'], [300, '5分'], [600, '10分'], [0, 'なし']];
const MAX_PLAYERS = 8;

const loadList = (k) => { const v = ls.json(k, []); return Array.isArray(v) ? v.filter((f) => f && typeof f.pid === 'string') : []; };
const saveList = (k, v) => ls.setJson(k, v.slice(0, 50));
const friends = () => loadList('wg_friends');

// ---------- 通信 ----------
let NET = null;
let netPromise = null;
let connected = true;

function loadScript(src) {
  return new Promise((ok, ng) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = ng; document.head.appendChild(s); });
}
function firebaseNet() {
  const fb = window.firebase;
  fb.initializeApp(FIREBASE_CONFIG);
  const db = fb.database();
  let offset = 0;
  db.ref('.info/serverTimeOffset').on('value', (s) => { offset = s.val() || 0; });
  return {
    on(path, cb) { const r = db.ref(path); const h = (s) => cb(s.val()); r.on('value', h); return () => r.off('value', h); },
    get(path) { return db.ref(path).once('value').then((s) => s.val()); },
    set(path, v) { return db.ref(path).set(v); },
    update(path, v) { return db.ref(path).update(v); },
    remove(path) { return db.ref(path).remove(); },
    tx(path, fn) { return db.ref(path).transaction(fn).then((r) => ({ committed: r.committed, val: r.snapshot.val() })); },
    now() { return Date.now() + offset; },
    onConnected(cb) { db.ref('.info/connected').on('value', (s) => cb(!!s.val())); },
    onDisconnectSet(path, v) { return db.ref(path).onDisconnect().set(v); },
    cancelDisconnect(path) { return db.ref(path).onDisconnect().cancel(); },
    cleanOld(cutoff) {
      return db.ref('rooms').orderByChild('created').endAt(cutoff).limitToFirst(30).once('value').then((snap) => {
        const jobs = [];
        snap.forEach((c) => { const v = c.val(); if (String(c.key).startsWith('wgolf-') && /^wgolf-\d{4}$/.test(c.key) && v && v.created <= cutoff) jobs.push(c.ref.remove()); });
        return Promise.all(jobs);
      });
    },
  };
}
function ensureNet() {
  if (NET) return Promise.resolve(true);
  // テスト用：親ページの偽データベースにつなぐ
  try { if (window.parent !== window && window.parent.FAKE_NET) NET = window.parent.FAKE_NET.client(PID); } catch { /* 別オリジン */ }
  if (!NET && window.NET_OVERRIDE) NET = window.NET_OVERRIDE;
  if (NET) { NET.onConnected((ok) => { connected = ok; if (online) online.renderConn(); }); return Promise.resolve(true); }
  if (!netPromise) {
    const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VER}/`;
    const timeout = new Promise((_, ng) => setTimeout(() => ng(new Error('timeout')), 10000));
    netPromise = Promise.race([loadScript(`${base}firebase-app-compat.js`).then(() => loadScript(`${base}firebase-database-compat.js`)), timeout])
      .then(() => { NET = firebaseNet(); NET.onConnected((ok) => { connected = ok; if (online) online.renderConn(); }); return true; })
      .catch(() => { netPromise = null; return false; });
  }
  return netPromise;
}
function netError(e) {
  console.warn(e);
  const m = String((e && (e.code || e.message)) || e);
  if (/permission/i.test(m)) return 'データベースに書きこめませんでした';
  return '通信できませんでした。電波のよい所でもう一度ためしてね';
}

let online = null;

export class Online {
  constructor(app) {
    this.app = app;
    this.code = null;
    this.R = null;
    this.unsub = null;
    this.play = null;
    this.playRound = -1;
    this.resultRound = -1;
    this.seenEv = new Set();
    this.seenInv = new Set();
    this.topic = newTopic('normal');
    online = this;
    this.bind();
    // URL の ?room=1234 から入る／再読みこみで部屋に戻る
    const q = new URLSearchParams(location.search).get('room');
    const inv = (q || '').replace(/\D/g, '').slice(0, 4);
    if (/^\d{4}$/.test(inv)) {
      history.replaceState(null, '', location.pathname);
      this.open();
      $('mp-code').value = inv;
      if (myName()) this.join(inv);
      else toast('なまえを入れて「入る」を押してね');
    } else if (/^\d{4}$/.test(ss.get('wg_room') || '')) {
      this.join(ss.get('wg_room'), { silent: true });
    }
    if (friends().length || myName()) setTimeout(() => this.startFriends(), 1500);
  }

  // ---------- 画面 ----------
  open() {
    if (this.code) { this.app.show('lobby'); this.renderLobby(); return; }
    $('mp-name').value = myName();
    $('mp-msg').textContent = '';
    this.app.show('online');
    ensureNet().then(() => this.startFriends());
  }

  bind() {
    $('mp-code').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4); });
    $('mp-create').addEventListener('click', () => { sfx.click(); this.create(); });
    $('mp-join').addEventListener('click', () => { sfx.click(); this.join($('mp-code').value); });
    $('mp-friends').addEventListener('click', () => { sfx.click(); this.openFriends(); });
    $('lb-leave').addEventListener('click', () => { sfx.click(); if (confirm('部屋から出ますか？')) this.leave(); });
    $('lb-share').addEventListener('click', () => { sfx.click(); this.share(); });
    $('lb-line').addEventListener('click', () => { sfx.click(); this.shareLine(); });
    $('lb-invite').addEventListener('click', () => { sfx.click(); this.openFriends(); });
    $('lb-start').addEventListener('click', () => { sfx.click(); this.startRound(); });
    $('pl-stamp').addEventListener('click', () => { sfx.click(); this.openStamps(); });
    $('lb-players').addEventListener('click', (e) => {
      const li = e.target.closest('li[data-pid]');
      if (!li || li.dataset.pid === PID || !this.R) return;
      const p = (this.R.players || {})[li.dataset.pid];
      if (!p) return;
      if (this.isFriend(li.dataset.pid)) { toast(`${p.name} はフレンドです`); return; }
      if (confirm(`${p.name} をフレンドに登録しますか？`)) { this.addFriend(li.dataset.pid, p.name); toast(`${p.name} をフレンドに登録しました`); this.renderLobby(); }
    });
  }

  nameFrom(id) {
    const v = ($(id) && $(id).value.trim().slice(0, 10)) || myName();
    if (!v) return null;
    saveName(v);
    return v;
  }

  // ---------- 部屋を作る・入る ----------
  async create() {
    const name = this.nameFrom('mp-name');
    if (!name) { $('mp-msg').textContent = 'なまえを入れてね'; $('mp-name').focus(); return false; }
    $('mp-msg').textContent = 'つないでいます…';
    if (!(await ensureNet())) { $('mp-msg').textContent = netError('timeout'); return false; }
    try {
      try { NET.cleanOld(NET.now() - ROOM_TTL).catch(() => {}); } catch { /* 無視 */ }
      let code = null;
      for (let i = 0; i < 12 && !code; i++) {
        const c = String(Math.floor(1000 + Math.random() * 9000));
        const now = NET.now();
        const r = await NET.tx(KEY(c), (cur) => {
          if (cur && cur.created && now - cur.created < ROOM_TTL) return undefined;
          return { game: 'wgolf', created: now, host: PID, state: 'lobby', round: 0, limit: 300, showCur: true, topic: { ...this.topic } };
        });
        if (r.committed) code = c;
      }
      if (!code) throw new Error('部屋を作れませんでした');
      await this.enter(code, name);
      return true;
    } catch (e) { $('mp-msg').textContent = netError(e); return false; }
  }

  async join(c, { silent = false } = {}) {
    const code = String(c || '').replace(/\D/g, '');
    const name = silent ? myName() : this.nameFrom('mp-name');
    if (!/^\d{4}$/.test(code)) { $('mp-msg').textContent = '4ケタの部屋番号を入れてね'; return; }
    if (!name) { $('mp-msg').textContent = 'なまえを入れてね'; return; }
    if (!silent) $('mp-msg').textContent = 'つないでいます…';
    if (!(await ensureNet())) { if (!silent) $('mp-msg').textContent = netError('timeout'); return; }
    try {
      const R = await NET.get(KEY(code));
      if (!R || R.game !== 'wgolf') { ss.set('wg_room', null); if (!silent) $('mp-msg').textContent = 'その部屋は見つかりません'; return; }
      const n = Object.entries(R.players || {}).filter(([id, p]) => p && p.online !== false && id !== PID).length;
      if (n >= MAX_PLAYERS && !(R.players || {})[PID]) { $('mp-msg').textContent = `満員です（${MAX_PLAYERS}人まで）`; return; }
      await this.enter(code, name, silent);
    } catch (e) { if (!silent) $('mp-msg').textContent = netError(e); }
  }

  async enter(code, name, keepName = false) {
    this.code = code;
    ss.set('wg_room', code);
    const base = `${KEY(code)}/players/${PID}`;
    const old = await NET.get(base);
    if (old) await NET.update(base, { name: keepName && old.name ? old.name : name, online: true });
    else await NET.set(base, { name, joined: NET.now(), online: true, round: -1, strokes: 0 });
    try { NET.onDisconnectSet(`${base}/online`, false); } catch { /* 無視 */ }
    if (this.unsub) this.unsub();
    this.unsub = NET.on(KEY(code), (v) => this.onRoom(v));
    this.app.show('lobby');
    this.startFriends();
  }

  async leave() {
    const code = this.code;
    this.stopPlay();
    if (this.unsub) { this.unsub(); this.unsub = null; }
    this.code = null; this.R = null;
    ss.set('wg_room', null);
    if (code && NET) {
      try { NET.cancelDisconnect(`${KEY(code)}/players/${PID}/online`); } catch { /* 無視 */ }
      await NET.remove(`${KEY(code)}/players/${PID}`).catch(() => {});
    }
    this.app.show('home');
  }

  // ---------- 部屋の状態 ----------
  me() { return (this.R && this.R.players && this.R.players[PID]) || null; }
  isHost() { return !!this.R && this.R.host === PID; }
  inviteUrl() { return `${location.origin}${location.pathname}?room=${this.code}`; }
  /** いまの回に参加している人 */
  fighters() {
    const R = this.R;
    if (!R || !R.match) return [];
    return Object.entries(R.players || {}).filter(([, p]) => p && p.round === R.match.round).map(([id, p]) => ({ id, ...p }));
  }

  onRoom(v) {
    if (!this.code) return;
    if (!v) { toast('部屋がなくなりました'); this.stopPlay(); this.code = null; ss.set('wg_room', null); this.app.show('home'); return; }
    this.R = v;
    const me = this.me();
    if (!me) {
      // 追い出された／データが消えた
      NET.update(`${KEY(this.code)}/players/${PID}`, { name: myName() || 'ななし', joined: NET.now(), online: true, round: -1, strokes: 0 }).catch(() => {});
      return;
    }
    if (me.online === false) NET.update(`${KEY(this.code)}/players/${PID}`, { online: true }).catch(() => {});
    this.checkHost();
    this.onStamps(v.ev || {});
    const m = v.match;
    if (v.state === 'playing' && m && me.round === m.round && this.playRound !== m.round) this.beginPlay(m);
    if (this.play && this.playRound === (m && m.round)) {
      this.play.renderRivals();
      this.renderWait();
      if (this.allFinished() || (v.state === 'result')) this.showResults();
      else if (this.isHost()) this.hostCheckTime();
    } else if (v.state === 'result' && m && me.round === m.round && this.resultRound !== m.round && this.playRound === m.round) {
      this.showResults();
    }
    if (document.body.dataset.screen === 'lobby') this.renderLobby();
  }

  checkHost() {
    const R = this.R;
    const host = (R.players || {})[R.host];
    if (host && host.online !== false) return;
    const cands = Object.entries(R.players || {}).filter(([, p]) => p && p.online !== false).sort((a, b) => (a[1].joined || 0) - (b[1].joined || 0));
    if (cands.length && cands[0][0] === PID) {
      const old = R.host;
      NET.tx(`${KEY(this.code)}/host`, (cur) => (cur === old || cur == null ? PID : undefined)).catch(() => {});
    }
  }

  renderConn() {
    const el = $('lb-conn');
    if (el) { el.textContent = connected ? '' : '⚠ 通信が切れています'; }
  }

  // ---------- 待合室 ----------
  renderLobby() {
    const R = this.R;
    if (!R) return;
    $('lb-tiles').innerHTML = this.code.split('').map((d) => `<div class="tile">${d}</div>`).join('');
    if (this.qrFor !== this.code) {
      this.qrFor = this.code;
      try {
        const q = window.qrcode(0, 'M');
        q.addData(this.inviteUrl());
        q.make();
        $('lb-qr').innerHTML = q.createSvgTag({ cellSize: 3, margin: 1, scalable: true });
      } catch { $('lb-qr').innerHTML = ''; }
    }
    const ps = Object.entries(R.players || {}).sort((a, b) => (a[1].joined || 0) - (b[1].joined || 0));
    const playingRound = R.state === 'playing' && R.match ? R.match.round : null;
    $('lb-players').innerHTML = ps.map(([id, p]) => {
      const tags = [];
      if (id === R.host) tags.push('ホスト');
      if (playingRound != null) tags.push(p.round === playingRound ? (p.done ? `CUP IN ${p.strokes}打` : p.gaveUp ? 'ギブアップ' : `プレイ中 ${p.strokes}打`) : '次から参加');
      return `<li data-pid="${esc(id)}" class="${p.online === false ? 'off' : ''}"><span class="dot"></span>${id !== PID && this.isFriend(id) ? '<span class="fr">FRIEND</span>' : ''}${esc(p.name)}${id === PID ? '（あなた）' : ''}<span class="ptag">${esc(tags.join('・'))}</span></li>`;
    }).join('');
    const host = this.isHost();
    const hostBox = $('lb-host');
    const guestBox = $('lb-guest');
    hostBox.classList.toggle('hidden', !host);
    guestBox.classList.toggle('hidden', host);
    const lim = R.limit == null ? 300 : R.limit;
    if (host) {
      if (!this.pickerOn) {
        this.pickerOn = true;
        hostBox.innerHTML = `<div id="lb-picker"></div>
          <h3>制限時間</h3><div class="seg" id="lb-limit">${LIMITS.map(([s, n]) => `<button data-s="${s}">${n}</button>`).join('')}</div>
          <label class="check"><input type="checkbox" id="lb-showcur"> 相手がいま見ている記事を表示する</label>`;
        if (R.topic && R.topic.kind) Object.assign(this.topic, R.topic);
        let timer = 0;
        renderPicker($('lb-picker'), this.topic, (t) => {
          clearTimeout(timer);
          timer = setTimeout(() => NET.set(`${KEY(this.code)}/topic`, { kind: t.kind, start: t.start || '', goal: t.goal || '', strict: !!t.strict }).catch(() => {}), 300);
        });
        NET.set(`${KEY(this.code)}/topic`, { kind: this.topic.kind, start: this.topic.start || '', goal: this.topic.goal || '', strict: !!this.topic.strict }).catch(() => {});
        $('lb-limit').onclick = (e) => { const b = e.target.closest('button[data-s]'); if (!b) return; sfx.click(); NET.update(KEY(this.code), { limit: +b.dataset.s }).catch(() => {}); };
        $('lb-showcur').onchange = (e) => NET.update(KEY(this.code), { showCur: e.target.checked }).catch(() => {});
      }
      $('lb-limit').querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.s === lim));
      $('lb-showcur').checked = R.showCur !== false;
    } else {
      this.pickerOn = false;
      const t = R.topic || {};
      const kindName = (LEVELS[t.kind] && LEVELS[t.kind].name) || (t.kind === 'random' ? 'ランダム記事' : t.kind === 'custom' ? 'ホストが決めたお題' : '');
      guestBox.innerHTML = `<h3>お題 <small>${esc(kindName)}</small></h3>
        <div class="pair"><div><span class="k">TEE</span><b>${esc(t.start || '？？？')}</b></div><div class="arrow">↓</div><div><span class="k pin">PIN</span><b>${esc(t.goal || '？？？')}</b></div></div>
        <p class="muted center">制限時間 ${esc((LIMITS.find(([s]) => s === lim) || [0, 'なし'])[1])}${t.strict ? '・きびしいルール' : ''}${R.showCur === false ? '・相手の記事はかくす' : ''}</p>`;
    }
    const start = $('lb-start');
    const n = ps.filter(([, p]) => p.online !== false).length;
    if (R.state === 'playing') {
      start.classList.add('hidden');
      $('lb-msg').textContent = '対戦中です。終わったら次の回から参加できます';
    } else if (host) {
      start.classList.remove('hidden');
      start.disabled = false;
      $('lb-msg').textContent = n < 2 ? '友だちが入ってくるのを待っています…（1人でもスタートできます）' : `${n}人そろいました！「ティーオフ」を押そう`;
    } else {
      start.classList.add('hidden');
      $('lb-msg').textContent = 'ホストがティーオフするのを待っています…';
    }
    this.renderConn();
  }

  async share() {
    const url = this.inviteUrl();
    const text = `ウィキゴルフで対戦しよう！ 部屋番号 ${this.code}`;
    try { if (navigator.share) { await navigator.share({ title: 'ウィキゴルフ', text, url }); return; } } catch { return; }
    try { await navigator.clipboard.writeText(`${text}\n${url}`); toast('招待リンクをコピーしました'); } catch { prompt('このリンクを送ってね', url); }
  }

  async shareLine() {
    if (!this.code && !(await this.createQuick())) return;
    const text = `ウィキゴルフで対戦しよう！ 部屋番号 ${this.code}\n${this.inviteUrl()}`;
    const url = `https://line.me/R/share?text=${encodeURIComponent(text)}`;
    const w = window.open(url, '_blank', 'noopener');
    if (!w) location.href = url;
  }

  async createQuick() {
    let name = myName();
    if (!name) { name = (prompt('あなたのなまえ（10文字まで）') || '').trim().slice(0, 10); if (!name) return false; saveName(name); }
    $('mp-name').value = name;
    return this.create();
  }

  // ---------- 対戦 ----------
  async startRound() {
    if (!this.isHost() || !this.R || this.R.state === 'playing') return;
    const btn = $('lb-start');
    btn.disabled = true;
    $('lb-msg').textContent = 'お題を確認中…';
    try {
      const t = await finalize(this.topic);
      $('lb-msg').textContent = 'コースを下見中…（パーを計算しています）';
      const par = await parWithTimeout(t.start, t.goal, 9000);
      const R = this.R;
      const round = (R.round || 0) + 1;
      const startAt = NET.now() + 4500;
      const lim = R.limit == null ? 300 : R.limit;
      const upd = {
        state: 'playing', round,
        match: { round, start: t.start, goal: t.goal, strict: !!t.strict, par, startAt, limitAt: lim ? startAt + lim * 1000 : null },
        topic: { kind: this.topic.kind, start: t.start, goal: t.goal, strict: !!t.strict },
      };
      for (const [id, p] of Object.entries(R.players || {})) {
        if (!p || p.online === false) continue;
        Object.assign(upd, {
          [`players/${id}/round`]: round, [`players/${id}/strokes`]: 0, [`players/${id}/cur`]: t.start, [`players/${id}/path`]: [t.start],
          [`players/${id}/done`]: false, [`players/${id}/gaveUp`]: false, [`players/${id}/timeUp`]: false, [`players/${id}/ms`]: null,
        });
      }
      await NET.update(KEY(this.code), upd);
    } catch (e) {
      $('lb-msg').textContent = e.message && /[ぁ-ん]/.test(e.message) ? e.message : netError(e);
    } finally { btn.disabled = false; }
  }

  async beginPlay(m) {
    this.playRound = m.round;
    this.stopPlay(true);
    this.app.endLocal();
    this.rememberOpponents();
    const me = this.me() || {};
    const resumed = (me.path && me.path.length > 1) || me.done || me.gaveUp;
    const wait = m.startAt - NET.now();
    const n = Math.max(0, Math.min(3, Math.ceil((wait - 700) / 800)));
    if (wait > 3200) await sleep(wait - 3200);
    if (n > 0) await this.app.countdown(n);
    if (!this.code || this.playRound !== m.round) return;
    this.app.show('play');
    $('pl-stamp').classList.remove('hidden');
    const base = `${KEY(this.code)}/players/${PID}`;
    const pulses = {};
    let lastSeen = {};
    this.play = new Play({
      start: m.start, goal: m.goal, strict: m.strict, limitAt: m.limitAt || null, now: () => NET.now(), t0: m.startAt, par: m.par == null ? null : m.par, hole: m.round,
      resume: resumed ? { path: me.path, strokes: me.strokes, done: me.done, gaveUp: me.gaveUp, timeUp: me.timeUp, ms: me.ms } : null,
      rivals: () => {
        const showCur = !this.R || this.R.showCur !== false;
        return this.fighters().filter((p) => p.id !== PID).map((p) => {
          if (lastSeen[p.id] !== p.strokes) { lastSeen[p.id] = p.strokes; pulses[p.id] = Date.now(); }
          return { name: p.online === false ? `${p.name}（通信切れ）` : p.name, strokes: p.strokes || 0, cur: showCur ? p.cur : '？？？', done: p.done, gaveUp: p.gaveUp, pulse: Date.now() - (pulses[p.id] || 0) < 900 };
        });
      },
      onMove: (st) => NET.update(base, { strokes: st.strokes, cur: st.cur, path: st.path.slice(-60) }).catch(() => {}),
      onFinish: (st) => {
        NET.update(base, { strokes: st.strokes, cur: st.cur, path: st.path.slice(-60), done: st.done, gaveUp: st.gaveUp, timeUp: !!this.play.timeUp, ms: st.ms }).catch(() => {});
        const r = this.playRound;
        setTimeout(() => { if (this.play && this.playRound === r && !this.allFinished()) this.openWait(st); }, st.done ? 2300 : 0);
      },
    });
    if (this.play.done || this.play.gaveUp) {
      if (this.allFinished()) this.showResults(); else this.openWait(this.play.state());
    }
  }

  stopPlay(keepRound = false) {
    if (this.play) { this.play.destroy(); this.play = null; }
    if (this.waitModal) { this.waitModal.close(); this.waitModal = null; }
    if (!keepRound) this.playRound = -1;
  }

  allFinished() {
    const fs = this.fighters().filter((p) => p.online !== false || p.done || p.gaveUp);
    if (!fs.length) return false;
    const mine = this.play && (this.play.done || this.play.gaveUp);
    return fs.every((p) => (p.id === PID ? mine || p.done || p.gaveUp : p.done || p.gaveUp));
  }

  hostCheckTime() {
    const m = this.R && this.R.match;
    if (!m || !m.limitAt || this.R.state !== 'playing') return;
    if (NET.now() > m.limitAt + 4000) NET.update(KEY(this.code), { state: 'result' }).catch(() => {});
    clearTimeout(this.limitTimer);
    this.limitTimer = setTimeout(() => this.hostCheckTime(), Math.max(1000, m.limitAt + 4500 - NET.now()));
  }

  openWait(st) {
    if (this.waitModal) this.waitModal.close();
    this.waitModal = openModal(`<h2>${st.done ? `CUP IN ・ ${st.strokes}打` : st.timeUp ? '時間切れ' : 'ギブアップ'}</h2>
      <p class="center muted">みんなのプレイが終わるのを待っています…</p><ul class="wait-list" id="wait-list"></ul>
      <div class="btns"><button class="btn ghost" data-a="close">記事を見ながら待つ</button></div>`);
    this.waitModal.el.querySelector('[data-a=close]').onclick = () => { this.waitModal.close(); this.waitModal = null; };
    this.renderWait();
  }

  renderWait() {
    const el = document.getElementById('wait-list');
    if (!el) return;
    el.innerHTML = this.fighters().map((p) => `<li class="${p.done ? 'done' : ''}">${esc(p.name)}${p.id === PID ? '（あなた）' : ''}<b>${p.done ? `CUP IN ${p.strokes}打` : p.gaveUp ? 'ギブアップ' : `${p.strokes || 0}打 プレイ中…`}</b></li>`).join('');
  }

  showResults() {
    const R = this.R;
    const m = R && R.match;
    if (!m || this.resultRound === m.round) return;
    this.resultRound = m.round;
    if (this.isHost() && R.state !== 'result') NET.update(KEY(this.code), { state: 'result' }).catch(() => {});
    const myPlay = this.play;
    const rows = this.fighters().map((p) => {
      const mine = p.id === PID && myPlay;
      const st = mine ? myPlay.state() : null;
      return {
        id: p.id, name: p.id === PID ? `${p.name}（あなた）` : p.name, me: p.id === PID,
        strokes: st ? st.strokes : p.strokes || 0, done: st ? st.done : !!p.done, gaveUp: st ? st.gaveUp : !p.done,
        timeUp: mine ? (!!myPlay.timeUp || (!st.done && !st.gaveUp)) : !!p.timeUp || (!p.done && !p.gaveUp), ms: st ? st.ms : p.ms, path: st ? st.path : p.path || [m.start],
      };
    });
    rows.sort((a, b) => (b.done - a.done) || (a.done ? (a.strokes - b.strokes) || ((a.ms || 0) - (b.ms || 0)) : 0));
    let rank = 0; let prev = null;
    rows.forEach((r, i) => {
      if (!r.done) { r.rank = null; return; }
      const k = `${r.strokes}|${r.ms}`;
      if (k !== prev) { rank = i + 1; prev = k; }
      r.rank = rank;
    });
    const mine = rows.find((r) => r.me);
    let res = null;
    if (rows.length > 1 && mine) {
      if (mine.rank === 1) res = rows.filter((r) => r.rank === 1).length > 1 ? 'draw' : 'win';
      else res = 'lose';
    }
    this.stopPlay(true);
    if (mine) {
      this.app.addRecord({ mode: 'online', start: m.start, goal: m.goal, strokes: mine.strokes, done: mine.done, res, ms: mine.ms, par: m.par == null ? null : m.par });
      if (res === 'win') sfx.goal(); else if (res === 'lose') sfx.lose();
    }
    const par = m.par == null ? null : m.par;
    const title = !mine ? '結果発表' : res === 'win' ? '優勝！' : res === 'draw' ? '同率1位' : res === 'lose' ? `${mine.rank ? `${mine.rank}位` : 'カップインならず'}` : mine.done ? scoreName(mine.strokes, par).ja : 'カップインならず';
    const en = !mine ? 'RESULT' : res === 'win' ? 'CHAMPION' : res === 'draw' ? 'TIE' : mine.done ? scoreName(mine.strokes, par).en : 'NO RETURN';
    const sub = mine && mine.done ? `${scoreName(mine.strokes, par).ja}（${mine.strokes}打${par != null ? `・${toPar(mine.strokes, par)}` : ''}）` : '';
    const topic = { start: m.start, goal: m.goal, par };
    this.app.showResult({
      title, en, sub, par, cls: res || (mine && mine.done ? 'win' : 'lose'), topic, rows,
      buttons: [
        { label: '待合室にもどる', cls: 'primary', fn: () => this.backToLobby() },
        { label: '結果をシェア', fn: () => this.app.shareResult(this.app.shareText(topic, mine || { done: false, path: [] })) },
        { label: '部屋から出る', cls: 'ghost', fn: () => this.leave() },
      ],
    });
  }

  backToLobby() {
    if (this.isHost() && this.R && this.R.state === 'result') {
      // 次のお題を用意しておく（同じ種類で別のお題）
      if (LEVELS[this.topic.kind]) Object.assign(this.topic, newTopic(this.topic.kind), { strict: this.topic.strict });
      this.pickerOn = false;
      NET.update(KEY(this.code), { state: 'lobby' }).catch(() => {});
    }
    this.pickerOn = false;
    this.app.show('lobby');
    this.renderLobby();
  }

  // ---------- スタンプ ----------
  openStamps() {
    if (!this.code) return;
    const m = openModal(`<h2>スタンプ</h2><div class="stamps">${STAMPS.map((s) => `<button class="btn" data-s="${esc(s)}">${esc(s)}</button>`).join('')}</div>`);
    m.el.onclick = (e) => {
      const b = e.target.closest('[data-s]');
      if (!b) return;
      m.close();
      const id = `${Date.now().toString(36)}${PID.slice(0, 4)}`;
      NET.set(`${KEY(this.code)}/ev/${id}`, { from: PID, name: myName(), s: b.dataset.s, t: NET.now() }).catch(() => {});
    };
  }

  onStamps(ev) {
    const now = NET.now();
    for (const [id, e] of Object.entries(ev)) {
      if (this.seenEv.has(id)) continue;
      this.seenEv.add(id);
      if (!e || now - (e.t || 0) > 8000) continue;
      const el = $('stamp-pop');
      const d = document.createElement('div');
      d.className = 'stamp';
      d.innerHTML = `<small>${esc(String(e.name || '').slice(0, 10))}</small>${esc(String(e.s || '').slice(0, 8))}`;
      el.appendChild(d);
      setTimeout(() => d.remove(), 2600);
      if (e.from !== PID) sfx.ping();
    }
    // 古いスタンプのおそうじ（ホスト）
    if (this.isHost()) for (const [id, e] of Object.entries(ev)) if (e && now - (e.t || 0) > 60000) NET.remove(`${KEY(this.code)}/ev/${id}`).catch(() => {});
  }

  // ---------- フレンド ----------
  async startFriends() {
    if (this.friendsOn) return;
    if (!(await ensureNet())) return;
    if (this.friendsOn) return;
    this.friendsOn = true;
    const beat = () => NET.set(`${PRESENCE}/${PID}`, { name: myName() || 'ななし', on: true, t: NET.now() }).catch(() => {});
    beat();
    try { NET.onDisconnectSet(`${PRESENCE}/${PID}/on`, false); } catch { /* 無視 */ }
    setInterval(() => { if (document.visibilityState !== 'hidden') beat(); }, 60 * 1000);
    NET.on(`${INVITES}/${PID}`, (v) => this.onInvites(v || {}));
  }

  onInvites(v) {
    const now = NET.now();
    for (const [from, inv] of Object.entries(v)) {
      if (!inv || !/^\d{4}$/.test(String(inv.code))) continue;
      if (now - (inv.t || 0) > INVITE_TTL) { NET.remove(`${INVITES}/${PID}/${from}`).catch(() => {}); continue; }
      const id = from + inv.t;
      if (this.seenInv.has(id)) continue;
      this.seenInv.add(id);
      this.showInvite(from, inv);
    }
  }

  showInvite(from, inv) {
    sfx.ping();
    const busy = document.body.dataset.screen === 'play';
    const m = openModal(`<h2>${esc(String(inv.name || 'フレンド').slice(0, 10))} から招待！</h2>
      <p class="center">部屋 <b class="big-code">${esc(inv.code)}</b> でウィキゴルフしよう</p>
      ${busy ? '<p class="center muted">いまのプレイをやめて参加します</p>' : ''}
      <div class="btns"><button class="btn primary" data-a="go">参加する</button><button class="btn ghost" data-a="no">あとで</button></div>`);
    m.el.querySelector('[data-a=no]').onclick = () => { sfx.click(); m.close(); };
    m.el.querySelector('[data-a=go]').onclick = async () => {
      sfx.click(); m.close();
      NET.remove(`${INVITES}/${PID}/${from}`).catch(() => {});
      if (this.code === String(inv.code)) { this.open(); return; }
      if (this.code) await this.leave();
      this.app.endLocal();
      this.addFriend(from, inv.name);
      $('mp-code').value = String(inv.code);
      if (!myName()) { this.open(); $('mp-code').value = String(inv.code); toast('なまえを入れて「入る」を押してね'); return; }
      await this.join(String(inv.code));
    };
  }

  addFriend(pid, name) {
    if (!pid || pid === PID) return false;
    const list = friends().filter((f) => f.pid !== pid);
    list.unshift({ pid, name: String(name || 'フレンド').slice(0, 10), t: Date.now() });
    saveList('wg_friends', list);
    this.startFriends();
    return true;
  }
  removeFriend(pid) { saveList('wg_friends', friends().filter((f) => f.pid !== pid)); }
  isFriend(pid) { return friends().some((f) => f.pid === pid); }

  rememberOpponents() {
    const ps = (this.R && this.R.players) || {};
    const ids = Object.keys(ps).filter((id) => id !== PID);
    if (!ids.length) return;
    const list = loadList('wg_recent').filter((r) => !ids.includes(r.pid));
    for (const id of ids) list.unshift({ pid: id, name: String(ps[id].name || '？').slice(0, 10), t: Date.now() });
    saveList('wg_recent', list.slice(0, 10));
  }

  async inviteFriend(f) {
    if (!(await ensureNet())) { toast(netError('timeout')); return; }
    if (!this.code && !(await this.createQuick())) return;
    try {
      await NET.set(`${INVITES}/${f.pid}/${PID}`, { name: myName() || 'フレンド', code: this.code, t: NET.now() });
      toast(`${f.name} に招待を送りました（部屋 ${this.code}）`);
    } catch (e) { toast(netError(e)); }
  }

  async openFriends() {
    await ensureNet();
    this.startFriends();
    const m = openModal(`<h2>フレンド<small>招待すると、相手の画面に「参加する」ボタンが出ます（相手もゲームを開いているとき）</small></h2>
      <div id="fr-body"><p class="center muted">読みこみ中…</p></div>
      <div class="fr-code"><small>あなたのフレンドコード</small><code>${esc(PID)}</code>
        <div class="row"><button class="btn small" data-a="copy">コピー</button><button class="btn small" data-a="add">コードで追加</button></div></div>
      <button class="btn line" data-a="line">LINEで招待リンクを送る<small>相手がゲームを開いていなくても届く</small></button>
      <div class="btns"><button class="btn ghost" data-a="close">閉じる</button></div>`);
    const draw = async () => {
      const fs = friends();
      const recent = loadList('wg_recent').filter((r) => !fs.some((f) => f.pid === r.pid));
      const pres = {};
      if (NET) await Promise.all(fs.map(async (f) => { try { pres[f.pid] = await NET.get(`${PRESENCE}/${f.pid}`); } catch { /* 無視 */ } }));
      const now = NET ? NET.now() : Date.now();
      const isOn = (p) => !!(p && p.on && now - (p.t || 0) < ONLINE_TTL);
      const row = (f) => `<li class="fr-item ${isOn(pres[f.pid]) ? 'on' : ''}"><span class="dot"></span><b>${esc(f.name)}</b><small>${isOn(pres[f.pid]) ? 'オンライン' : 'オフライン'}</small>
        <button class="btn small primary" data-inv="${esc(f.pid)}">招待</button><button class="btn small ghost" data-del="${esc(f.pid)}" aria-label="削除">✕</button></li>`;
      const body = m.el.querySelector('#fr-body');
      if (!body) return;
      body.innerHTML = (fs.length ? `<ul class="fr-list">${[...fs].sort((a, b) => isOn(pres[b.pid]) - isOn(pres[a.pid])).map(row).join('')}</ul>` : '<p class="center muted">まだフレンドがいません。<br>対戦した相手や待合室の名前から登録できます</p>')
        + (recent.length ? `<h3>最近の対戦相手</h3><ul class="fr-list">${recent.map((r) => `<li class="fr-item"><b>${esc(r.name)}</b><button class="btn small" data-addp="${esc(r.pid)}" data-name="${esc(r.name)}">登録</button></li>`).join('')}</ul>` : '');
    };
    draw();
    m.el.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      sfx.click();
      if (b.dataset.a === 'close') { m.close(); return; }
      if (b.dataset.a === 'line') { m.close(); await this.shareLine(); return; }
      if (b.dataset.a === 'copy') {
        try { await navigator.clipboard.writeText(PID); toast('フレンドコードをコピーしました'); } catch { prompt('このコードを友だちに送ってね', PID); }
        return;
      }
      if (b.dataset.a === 'add') {
        const c = (prompt('友だちのフレンドコード') || '').trim();
        if (!c) return;
        if (!/^[a-z0-9]{6,40}$/i.test(c) || c === PID) { toast('フレンドコードが正しくありません'); return; }
        let name = 'フレンド';
        try { const p = NET && await NET.get(`${PRESENCE}/${c}`); if (p && p.name) name = p.name; } catch { /* 無視 */ }
        this.addFriend(c, name);
        toast(`${name} をフレンドに登録しました`);
        draw();
        return;
      }
      if (b.dataset.addp) { this.addFriend(b.dataset.addp, b.dataset.name); toast(`${b.dataset.name} をフレンドに登録しました`); draw(); return; }
      if (b.dataset.del) {
        const f = friends().find((x) => x.pid === b.dataset.del);
        if (f && confirm(`${f.name} をフレンドから外しますか？`)) { this.removeFriend(f.pid); draw(); }
        return;
      }
      if (b.dataset.inv) {
        const f = friends().find((x) => x.pid === b.dataset.inv);
        if (!f) return;
        b.disabled = true;
        await this.inviteFriend(f);
        b.disabled = false;
      }
    });
  }
}
