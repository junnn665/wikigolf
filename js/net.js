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
import { renderPicker, newTopic, nextTopic, finalize } from './picker.js';
import { LEVELS, GENRES } from './topics.js';
import { prepareHole, scoreName, toPar, handicap, fmtHcp, rating } from './golf.js';
import * as wiki from './wiki.js';
import * as social from './social.js';
import { NET, ensureNet, netError, isConnected, onConn } from './cloud.js';

const KEY = (c) => `rooms/wgolf-${c}`;
const ROOM_TTL = 24 * 60 * 60 * 1000;
const PRESENCE = 'rooms/wgolf-presence';
const INVITES = 'rooms/wgolf-invites';
const INVITE_TTL = 10 * 60 * 1000;
const ONLINE_TTL = 3 * 60 * 1000;
const STAMPS = ['👍', '😂', '😱', '🔥', '🙏', 'ナイス！', 'うわー', '近い！', '迷子…'];
const LIMITS = [[180, '3分'], [300, '5分'], [600, '10分'], [0, 'なし']];
const MAX_PLAYERS = 8;
const AWAY_MS = 45000;
const MODES = [['stroke', 'ふつう'], ['pts', 'タイム込み'], ['hcp', 'ハンデ戦'], ['team', 'チーム戦']];
const HOLES = [1, 3, 9];

const loadList = (k) => { const v = ls.json(k, []); return Array.isArray(v) ? v.filter((f) => f && typeof f.pid === 'string') : []; };
const saveList = (k, v) => ls.setJson(k, v.slice(0, 50));
const friends = () => loadList('wg_friends');


let online = null;
onConn(() => { if (online) online.renderConn(); });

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
    this.offSince = {};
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
    $('mp-watch').addEventListener('click', () => { sfx.click(); this.watch($('mp-code').value); });
    $('sp-leave').addEventListener('click', () => { sfx.click(); this.stopWatch(); });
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
    const hcp = handicap();
    if (old) await NET.update(base, { name: keepName && old.name ? old.name : name, online: true, hcp });
    else await NET.set(base, { name, joined: NET.now(), online: true, round: -1, strokes: 0, hcp });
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
    this.trackAway();
    if (this.play && this.playRound === (m && m.round)) {
      if (m.mode === 'team') this.syncTeam();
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
    if (el) { el.textContent = isConnected() ? '' : '通信が切れています'; }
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
      if (R.mode === 'hcp') tags.push(`HC ${fmtHcp(typeof p.hcp === 'number' ? p.hcp : null)}`);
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
          <h3>対戦のしかた</h3><div class="seg" id="lb-mode">${MODES.map(([k, n]) => `<button data-m="${k}">${n}</button>`).join('')}</div>
          <p class="muted small" id="lb-mode-d"></p>
          <h3>ホール数</h3><div class="seg" id="lb-holes">${HOLES.map((h) => `<button data-h="${h}">${h}ホール</button>`).join('')}</div>
          <h3>制限時間</h3><div class="seg" id="lb-limit">${LIMITS.map(([s, n]) => `<button data-s="${s}">${n}</button>`).join('')}</div>
          <label class="check"><input type="checkbox" id="lb-showcur"> 相手がいま見ている記事を表示する</label>`;
        if (R.topic && R.topic.kind) Object.assign(this.topic, R.topic);
        let timer = 0;
        renderPicker($('lb-picker'), this.topic, (t) => {
          clearTimeout(timer);
          timer = setTimeout(() => NET.set(`${KEY(this.code)}/topic`, this.topicData()).catch(() => {}), 300);
        });
        NET.set(`${KEY(this.code)}/topic`, this.topicData()).catch(() => {});
        $('lb-mode').onclick = (e) => { const b = e.target.closest('button[data-m]'); if (!b) return; sfx.click(); NET.update(KEY(this.code), { mode: b.dataset.m }).catch(() => {}); };
        $('lb-holes').onclick = (e) => { const b = e.target.closest('button[data-h]'); if (!b) return; sfx.click(); NET.update(KEY(this.code), { holes: +b.dataset.h, series: null }).catch(() => {}); };
        $('lb-limit').onclick = (e) => { const b = e.target.closest('button[data-s]'); if (!b) return; sfx.click(); NET.update(KEY(this.code), { limit: +b.dataset.s }).catch(() => {}); };
        $('lb-showcur').onchange = (e) => NET.update(KEY(this.code), { showCur: e.target.checked }).catch(() => {});
      }
      $('lb-limit').querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.s === lim));
      const mode = R.mode || 'stroke';
      $('lb-mode').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.m === mode));
      $('lb-holes').querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.h === (R.holes || 1)));
      $('lb-mode-d').textContent = { stroke: '少ない打数で勝ち（同じ打数なら早い方）', pts: '打数とタイムの「査定ポイント」で勝負。遠回りでも速ければ逆転できる', hcp: 'ハンディキャップ（スコアカードで計算）を引いた「ネット」で勝負。初心者も上級者も互角に', team: '入った順に2人1組。1つのボールを交互に打つフォアサム方式' }[mode];
      $('lb-showcur').checked = R.showCur !== false;
    } else {
      this.pickerOn = false;
      const t = R.topic || {};
      const kindName = (LEVELS[t.kind] && LEVELS[t.kind].name) || (t.kind === 'random' ? 'ランダム記事' : t.kind === 'custom' ? 'ホストが決めたお題' : t.kind === 'course' ? `ジャンル別：${(GENRES[t.genre] || {}).name || ''}` : '');
      const modeName = { pts: 'タイム込み（査定ポイント）', hcp: 'ハンデ戦', team: 'チーム戦（フォアサム）' }[R.mode] || '';
      guestBox.innerHTML = `<h3>お題 <small>${esc(kindName)}</small></h3>
        <div class="pair"><div><span class="k">TEE</span><b>${esc(t.start || '？？？')}</b></div><div class="arrow">↓</div><div><span class="k pin">PIN</span><b>${esc(t.goal || '？？？')}</b></div></div>
        <p class="muted center">${modeName ? `${modeName}・` : ''}${(R.holes || 1) > 1 ? `${R.holes}ホール・` : ''}制限時間 ${esc((LIMITS.find(([s]) => s === lim) || [0, 'なし'])[1])}${t.strict ? '・きびしいルール' : ''}${t.hazards ? '・OBあり' : ''}${t.clubs === false ? '・クラブなし' : ''}${R.showCur === false ? '・相手の記事はかくす' : ''}</p>
        ${R.series && R.series.hole < R.series.holes ? `<p class="center"><b>HOLE ${R.series.hole} / ${R.series.holes} 終了</b>・次のホールを待っています</p>` : ''}`;
    }
    const start = $('lb-start');
    const n = ps.filter(([, p]) => p.online !== false).length;
    if (R.state === 'playing') {
      start.classList.add('hidden');
      $('lb-msg').textContent = '対戦中です。終わったら次の回から参加できます';
    } else if (host) {
      start.classList.remove('hidden');
      start.disabled = false;
      start.textContent = this.seriesNext() ? `次のホールへ（${R.series.hole + 1} / ${R.series.holes}）` : 'ティーオフ';
      $('lb-msg').textContent = n < 2 ? '友だちが入ってくるのを待っています…（1人でもスタートできます）' : `${n}人そろいました！「ティーオフ」を押そう`;
    } else {
      start.classList.add('hidden');
      $('lb-msg').textContent = 'ホストがティーオフするのを待っています…';
    }
    this.renderConn();
  }

  topicData() {
    const t = this.topic;
    return { kind: t.kind, start: t.start || '', goal: t.goal || '', strict: !!t.strict, hazards: !!t.hazards, clubs: t.clubs !== false, genre: t.genre || '' };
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
  /** 次のホールに続くか（ラウンド中） */
  seriesNext() {
    const s = this.R && this.R.series;
    return !!(s && s.hole < s.holes && this.R.state !== 'playing');
  }

  async startRound() {
    if (!this.isHost() || !this.R || this.R.state === 'playing') return;
    const btn = $('lb-start');
    btn.disabled = true;
    $('lb-msg').textContent = 'お題を確認中…';
    try {
      const R = this.R;
      const round = (R.round || 0) + 1;
      const cont = this.seriesNext();
      const holes = cont ? R.series.holes : (this.topic.kind === 'custom' ? 1 : (R.holes || 1));
      const series = cont ? { ...R.series, hole: R.series.hole + 1 } : { id: round, hole: 1, holes };
      if (cont) Object.assign(this.topic, nextTopic(this.topic));
      const t = await finalize(this.topic);
      $('lb-msg').textContent = 'コースを下見中…（パーとハザード）';
      const prep = await prepareHole(t);
      const startAt = NET.now() + 7000;
      const lim = R.limit == null ? 300 : R.limit;
      const mode = R.mode || 'stroke';
      const active = Object.entries(R.players || {}).filter(([, p]) => p && p.online !== false).sort((a, b) => (a[1].joined || 0) - (b[1].joined || 0)).map(([id]) => id);
      const match = {
        round, start: t.start, goal: t.goal, strict: !!t.strict, par: prep.par, exact: prep.exact, route: prep.route || null,
        hazards: prep.hazards, clubs: t.clubs !== false, startAt, limitAt: lim ? startAt + lim * 1000 : null, mode, hole: series.hole, holes: series.holes, series: series.id,
      };
      const upd = { state: 'playing', round, series, topic: this.topicData(), teams: null };
      if (mode === 'team') {
        match.teams = {}; match.order = {};
        for (let i = 0; i < active.length; i += 2) {
          const tid = `T${i / 2 + 1}`;
          const mem = active.slice(i, i + 2);
          // ホールごとに打つ順番を入れかえる
          if (series.hole % 2 === 0) mem.reverse();
          match.order[tid] = mem;
          mem.forEach((id) => { match.teams[id] = tid; });
          upd[`teams/${tid}`] = { path: [t.start], strokes: 0, turn: mem[0], done: false, gaveUp: false, log: [] };
        }
        delete upd.teams;
      }
      upd.match = match;
      for (const id of active) {
        Object.assign(upd, {
          [`players/${id}/round`]: round, [`players/${id}/strokes`]: 0, [`players/${id}/cur`]: t.start, [`players/${id}/path`]: [t.start],
          [`players/${id}/done`]: false, [`players/${id}/gaveUp`]: false, [`players/${id}/timeUp`]: false, [`players/${id}/ms`]: null,
        });
      }
      if (mode !== 'team') await NET.set(`${KEY(this.code)}/teams`, null).catch(() => {});
      await NET.update(KEY(this.code), upd);
    } catch (e) {
      $('lb-msg').textContent = e.message && /[ぁ-ん]/.test(e.message) ? e.message : netError(e);
    } finally { btn.disabled = false; }
  }

  /** チーム戦：自分のチームと相方 */
  myTeam(m = this.R && this.R.match) {
    if (!m || m.mode !== 'team' || !m.teams) return null;
    const tid = m.teams[PID];
    if (!tid) return null;
    const mem = (m.order && m.order[tid]) || [];
    return { tid, mem, mate: mem.find((id) => id !== PID) || null };
  }
  teamState(tid) { return (this.R && this.R.teams && this.R.teams[tid]) || null; }
  teamName(m, tid) { return ((m.order && m.order[tid]) || []).map((id) => ((this.R.players || {})[id] || {}).name || '？').join(' & '); }

  async beginPlay(m) {
    this.playRound = m.round;
    this.stopPlay(true);
    this.app.endLocal();
    this.rememberOpponents();
    const me = this.me() || {};
    const team = this.myTeam(m);
    const T0 = team ? this.teamState(team.tid) : null;
    const src = T0 || me;
    const resumed = (src.path && src.path.length > 1) || src.done || src.gaveUp || (src.strokes || 0) > 0;
    let wait = m.startAt - NET.now();
    if (wait > 5600 && this.app.holeIntro) {
      await this.app.holeIntro({ hole: m.hole || 1, total: m.holes || 1, start: m.start, goal: m.goal, par: m.par, exact: m.exact, hazards: m.hazards || [], ms: Math.min(2400, wait - 3400) });
      wait = m.startAt - NET.now();
    }
    const n = Math.max(0, Math.min(3, Math.ceil((wait - 700) / 800)));
    if (wait > 3200) await sleep(wait - 3200);
    if (n > 0) await this.app.countdown(n);
    if (!this.code || this.playRound !== m.round) return;
    this.app.show('play');
    $('pl-stamp').classList.remove('hidden');
    const base = `${KEY(this.code)}/players/${PID}`;
    const pulses = {};
    const lastSeen = {};
    const saved = ls.json('wg_online_st', {});
    const local = saved.k === `${this.code}-${m.round}` ? saved.st : null;
    this.lastTurn = null;
    this.play = new Play({
      start: m.start, goal: m.goal, strict: m.strict, limitAt: m.limitAt || null, now: () => NET.now(), t0: m.startAt, par: m.par == null ? null : m.par,
      hole: m.hole || m.round, hazards: m.hazards || [], clubs: !!m.clubs,
      resume: resumed ? { ...(local || {}), path: src.path, strokes: src.strokes, done: src.done, gaveUp: src.gaveUp, timeUp: src.timeUp, ms: src.ms, log: src.log || (local && local.log) } : null,
      rivals: () => {
        const showCur = !this.R || this.R.showCur !== false;
        if (team) {
          return Object.keys(m.order || {}).filter((tid) => tid !== team.tid).map((tid) => {
            const T = this.teamState(tid) || {};
            if (lastSeen[tid] !== T.strokes) { lastSeen[tid] = T.strokes; pulses[tid] = Date.now(); }
            const cur = (T.path || [m.start])[(T.path || [m.start]).length - 1];
            return { name: this.teamName(m, tid), strokes: T.strokes || 0, cur: showCur ? cur : '？？？', done: T.done, gaveUp: T.gaveUp, pulse: Date.now() - (pulses[tid] || 0) < 900 };
          });
        }
        return this.fighters().filter((p) => p.id !== PID).map((p) => {
          if (lastSeen[p.id] !== p.strokes) { lastSeen[p.id] = p.strokes; pulses[p.id] = Date.now(); }
          const away = p.online === false && !p.done && !p.gaveUp;
          return { name: away ? `${p.name}（通信切れ）` : p.name, strokes: p.strokes || 0, cur: showCur ? p.cur : '？？？', done: p.done, gaveUp: p.gaveUp, pulse: Date.now() - (pulses[p.id] || 0) < 900 };
        });
      },
      canShoot: team ? () => {
        const T = this.teamState(team.tid);
        const mate = team.mate && (this.R.players || {})[team.mate];
        if (!mate || mate.online === false) return true;
        return !T || T.turn === PID;
      } : undefined,
      onSave: (st) => ls.setJson('wg_online_st', { k: `${this.code}-${m.round}`, st }),
      onMove: (st) => NET.update(KEY(this.code), this.moveUpd(m, team, st)).catch(() => {}),
      onRemoteFinish: (st) => {
        const r = this.playRound;
        setTimeout(() => { if (this.play && this.playRound === r && !this.allFinished()) this.openWait(st); }, st.done ? 2300 : 0);
      },
      onFinish: (st) => {
        NET.update(KEY(this.code), this.moveUpd(m, team, st, true)).catch(() => {});
        const r = this.playRound;
        setTimeout(() => { if (this.play && this.playRound === r && !this.allFinished()) this.openWait(st); }, st.done ? 2300 : 0);
      },
    });
    if (team) this.syncTeam();
    if (this.play.done || this.play.gaveUp) {
      if (this.allFinished()) this.showResults(); else this.openWait(this.play.state());
    }
  }

  /** 1打ごとに部屋へ書く内容（チーム戦なら相方とチームの記録も） */
  moveUpd(m, team, st, fin = false) {
    const rec = { strokes: st.strokes, cur: st.cur, path: st.path.slice(-60) };
    if (fin) Object.assign(rec, { done: st.done, gaveUp: st.gaveUp, timeUp: !!st.timeUp, ms: st.ms });
    const upd = {};
    const ids = team ? team.mem : [PID];
    for (const id of ids) for (const [k, v] of Object.entries(rec)) upd[`players/${id}/${k}`] = v;
    if (team) {
      const mate = team.mate && (this.R.players || {})[team.mate];
      upd[`teams/${team.tid}`] = { ...rec, log: st.log.slice(-80), done: st.done, gaveUp: st.gaveUp, timeUp: !!st.timeUp, ms: st.ms, turn: mate && mate.online !== false ? team.mate : PID };
    }
    return upd;
  }

  /** チーム戦：相方が打ったら自分の画面も動かす */
  syncTeam() {
    const team = this.myTeam();
    if (!team || !this.play) return;
    const T = this.teamState(team.tid);
    if (!T) return;
    const p = this.play;
    if ((T.strokes || 0) !== p.strokes || (T.path || []).join('|') !== p.path.join('|') || (T.done && !p.done) || (T.gaveUp && !p.gaveUp)) p.syncPath(T);
    if (T.turn !== this.lastTurn) {
      this.lastTurn = T.turn;
      if (!p.done && !p.gaveUp) {
        const mine = T.turn === PID;
        toast(mine ? 'あなたの番です' : `${((this.R.players || {})[T.turn] || {}).name || '相方'}の番です`, 2200);
        if (mine) sfx.ping();
      }
    }
  }

  stopPlay(keepRound = false) {
    if (this.play) { this.play.destroy(); this.play = null; }
    if (this.waitModal) { this.waitModal.close(); this.waitModal = null; }
    if (!keepRound) this.playRound = -1;
  }

  /** 通信が切れた人：45秒までは待つ（#5） */
  trackAway() {
    const now = Date.now();
    for (const p of this.fighters()) {
      if (p.online === false && !p.done && !p.gaveUp) { if (!this.offSince[p.id]) this.offSince[p.id] = now; } else delete this.offSince[p.id];
    }
    const pending = Object.values(this.offSince).filter((t) => now - t < AWAY_MS);
    clearTimeout(this.awayTimer);
    if (pending.length) this.awayTimer = setTimeout(() => { if (this.R) this.onRoom(this.R); }, AWAY_MS - (now - Math.min(...pending)) + 200);
  }
  isAway(p) { return p.online === false && !p.done && !p.gaveUp && Date.now() - (this.offSince[p.id] || Date.now()) >= AWAY_MS; }

  allFinished() {
    const fs = this.fighters().filter((p) => !this.isAway(p));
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
    el.innerHTML = this.fighters().map((p) => `<li class="${p.done ? 'done' : ''}">${esc(p.name)}${p.id === PID ? '（あなた）' : ''}<b>${p.done ? `CUP IN ${p.strokes}打` : p.gaveUp ? 'ギブアップ' : p.online === false ? '通信切れ（待っています）' : `${p.strokes || 0}打 プレイ中…`}</b></li>`).join('');
  }

  /** ラウンドの合計（ギブアップはパー+4） */
  seriesTotals(m, rows) {
    const R = this.R;
    const out = {};
    const holeScore = (c) => (c.d ? c.s : (c.p == null ? 4 : c.p) + 4);
    for (const [id, p] of Object.entries(R.players || {})) {
      let sum = 0; let parSum = 0; let n = 0;
      for (let r = m.series; r < m.round; r++) {
        const c = p.card && p.card[`r${r}`];
        if (!c) continue;
        sum += holeScore(c); parSum += c.p == null ? 4 : c.p; n++;
      }
      out[id] = { sum, parSum, n };
    }
    for (const r of rows) for (const id of r.ids) {
      if (!out[id]) out[id] = { sum: 0, parSum: 0, n: 0 };
      out[id].sum += holeScore({ d: r.done, s: r.strokes, p: m.par });
      out[id].parSum += m.par == null ? 4 : m.par;
      out[id].n++;
    }
    return out;
  }

  showResults() {
    const R = this.R;
    const m = R && R.match;
    if (!m || this.resultRound === m.round) return;
    this.resultRound = m.round;
    if (this.isHost() && R.state !== 'result') NET.update(KEY(this.code), { state: 'result' }).catch(() => {});
    const myPlay = this.play;
    let myState = myPlay ? myPlay.state() : null;
    const team = this.myTeam(m);
    // チーム戦：相方のカップインがまだ画面に届いていなくても、チームの記録を使う
    if (team && myState) {
      const T = this.teamState(team.tid);
      if (T && (T.done || T.gaveUp) && !myState.done && !myState.gaveUp) myState = { ...myState, path: T.path || myState.path, strokes: T.strokes || 0, done: !!T.done, gaveUp: !!T.gaveUp, ms: T.ms, log: T.log || [] };
    }
    const par = m.par == null ? null : m.par;
    let rows;
    if (m.mode === 'team') {
      rows = Object.keys(m.order || {}).map((tid) => {
        const T = this.teamState(tid) || {};
        const mine = team && team.tid === tid;
        const st = mine && myState ? myState : null;
        return {
          id: tid, ids: m.order[tid], name: `${this.teamName(m, tid)}${mine ? '（あなたのチーム）' : ''}`, me: !!mine,
          strokes: st ? st.strokes : T.strokes || 0, done: st ? st.done : !!T.done, gaveUp: st ? st.gaveUp : !T.done, timeUp: st ? !st.done && !st.gaveUp : !T.done && !T.gaveUp,
          ms: st ? st.ms : T.ms, path: st ? st.path : T.path || [m.start],
        };
      });
    } else {
      rows = this.fighters().map((p) => {
        const mine = p.id === PID && myPlay;
        const st = mine ? myState : null;
        const away = !st && p.online === false && !p.done && !p.gaveUp;
        const row = {
          id: p.id, ids: [p.id], name: p.id === PID ? `${p.name}（あなた）` : p.name, me: p.id === PID, away,
          strokes: st ? st.strokes : p.strokes || 0, done: st ? st.done : !!p.done, gaveUp: st ? st.gaveUp : !p.done,
          timeUp: mine ? (!!myPlay.timeUp || (!st.done && !st.gaveUp)) : !away && (!!p.timeUp || (!p.done && !p.gaveUp)), ms: st ? st.ms : p.ms, path: st ? st.path : p.path || [m.start],
        };
        if (m.mode === 'hcp') {
          row.hcp = typeof p.hcp === 'number' ? p.hcp : 0;
          row.net = row.done ? (row.strokes - (par == null ? 0 : par)) - row.hcp : null;
        }
        return row;
      });
    }
    const key = (r) => (m.mode === 'hcp' ? r.net : m.mode === 'pts' ? -((rating(r.strokes, par, r.ms) || { pts: 0 }).pts) : r.strokes);
    rows.sort((a, b) => (b.done - a.done) || (a.done ? (key(a) - key(b)) || ((a.ms || 0) - (b.ms || 0)) : 0));
    let rank = 0; let prev = null;
    rows.forEach((r, i) => {
      if (!r.done) { r.rank = null; return; }
      const k = `${key(r)}|${r.ms}`;
      if (k !== prev) { rank = i + 1; prev = k; }
      r.rank = rank;
    });
    const mine = rows.find((r) => r.me);
    let res = null;
    if (rows.length > 1 && mine) {
      if (mine.rank === 1) res = rows.filter((r) => r.rank === 1).length > 1 ? 'draw' : 'win';
      else res = 'lose';
    }
    // ラウンドの合計
    const multi = (m.holes || 1) > 1;
    const totals = multi ? this.seriesTotals(m, rows) : null;
    this.stopPlay(true);
    const topic = { start: m.start, goal: m.goal, par };
    if (mine) {
      const st = myState || { strokes: mine.strokes, done: mine.done, gaveUp: mine.gaveUp, path: mine.path, ms: mine.ms, log: [] };
      this.app.addRecord({ mode: m.mode === 'team' ? 'team' : 'online', start: m.start, goal: m.goal, strokes: mine.strokes, done: mine.done, res, ms: mine.ms, par });
      NET.set(`${KEY(this.code)}/players/${PID}/card/r${m.round}`, { s: mine.strokes, d: !!mine.done, p: par }).catch(() => {});
      social.addDex(st.path || []);
      if (m.mode !== 'team') social.saveGhost(topic, st);
      social.holeBadges({ st: { ...st, log: st.log || [] }, par, exact: m.exact, hazards: m.hazards || [], clubs: !!m.clubs, mode: 'online', res });
      const ids = [];
      if (res === 'win' && rows.length > 1) ids.push(m.mode === 'team' ? 'team' : 'champion');
      social.award(ids);
      if (res === 'win') sfx.goal(); else if (res === 'lose') sfx.lose();
    }
    const nm = mine && mine.done ? scoreName(mine.strokes, par) : null;
    const title = !mine ? '結果発表' : res === 'win' ? '優勝！' : res === 'draw' ? '同率1位' : res === 'lose' ? `${mine.rank ? `${mine.rank}位` : 'カップインならず'}` : nm ? nm.ja : 'カップインならず';
    const en = !mine ? 'RESULT' : res === 'win' ? 'CHAMPION' : res === 'draw' ? 'TIE' : nm ? nm.en : 'NO RETURN';
    const sub = [nm ? `${nm.ja}（${mine.strokes}打${par != null ? `・${toPar(mine.strokes, par)}` : ''}）` : '', multi ? `HOLE ${m.hole} / ${m.holes}` : '', m.mode === 'hcp' ? 'ハンデ戦' : m.mode === 'pts' ? 'タイム込み' : m.mode === 'team' ? 'チーム戦（フォアサム）' : ''].filter(Boolean).join(' ・ ');
    let extra = '';
    if (totals) {
      const tr = rows.map((r) => ({ name: r.name, me: r.me, ...totals[r.ids[0]] })).sort((a, b) => a.sum - b.sum);
      extra += `<div class="board-h" style="margin-top:16px">ROUND TOTAL ・ ${m.hole} / ${m.holes} HOLES</div><div class="card"><div class="card-h"><span>#</span><span>なまえ</span><span>H</span><span>打</span><span>差</span></div>
        ${tr.map((t, i) => `<div class="card-r ${t.me ? 'meline' : ''}"><span class="no">${i + 1}</span><span class="tp">${esc(t.name)}</span><span>${t.n}</span><span class="s">${t.sum}</span><span>${t.sum - t.parSum === 0 ? 'E' : t.sum - t.parSum > 0 ? `+${t.sum - t.parSum}` : `−${t.parSum - t.sum}`}</span></div>`).join('')}</div>
        <p class="muted small">ギブアップ・時間切れのホールは「パー+4」で数えます</p>`;
    }
    extra += this.app.resultExtras({ runs: rows.slice(0, 6).map((r) => ({ name: r.name.replace(/（.*?）/g, ''), path: r.path, me: r.me })), topic, prep: { par, exact: !!m.exact, route: m.route || null, hazards: m.hazards || [] }, st: myState });
    const lastHole = !multi || m.hole >= m.holes;
    this.app.showResult({
      title, en, sub, par, cls: res || (mine && mine.done ? 'win' : 'lose'), topic, rows, extra,
      buttons: [
        { label: lastHole ? '待合室にもどる' : (this.isHost() ? `次のホールへ（${m.hole + 1} / ${m.holes}）` : '待合室で次のホールを待つ'), cls: 'primary', fn: () => this.backToLobby(!lastHole) },
        { label: '結果をシェア', fn: () => this.app.shareResult(this.app.shareText(topic, myState || mine || { done: false, path: [] })) },
        { label: '部屋から出る', cls: 'ghost', fn: () => this.leave() },
      ],
    });
    if (myState) this.app.fillReview(myState, topic, m.hazards || []);
  }

  backToLobby(next = false) {
    if (this.isHost() && this.R && this.R.state === 'result') {
      // 次のお題を用意しておく（同じ種類で別のお題）
      if (!next) {
        if (LEVELS[this.topic.kind] || this.topic.kind === 'course') Object.assign(this.topic, nextTopic(this.topic));
        if (this.R.series && this.R.series.hole >= this.R.series.holes) NET.update(KEY(this.code), { series: null }).catch(() => {});
      }
      this.pickerOn = false;
      NET.update(KEY(this.code), { state: 'lobby' }).catch(() => {});
      if (next) { this.app.show('lobby'); this.renderLobby(); this.startRound(); return; }
    }
    this.pickerOn = false;
    this.app.show('lobby');
    this.renderLobby();
  }

  // ---------- 観戦（#15） ----------
  async watch(c) {
    const code = String(c || '').replace(/\D/g, '');
    if (!/^\d{4}$/.test(code)) { $('mp-msg').textContent = '4ケタの部屋番号を入れてね'; return; }
    $('mp-msg').textContent = 'つないでいます…';
    if (!(await ensureNet())) { $('mp-msg').textContent = netError('timeout'); return; }
    try {
      const R = await NET.get(KEY(code));
      if (!R || R.game !== 'wgolf') { $('mp-msg').textContent = 'その部屋は見つかりません'; return; }
    } catch (e) { $('mp-msg').textContent = netError(e); return; }
    this.spec = { code, prev: {}, round: -1, leader: null, near: null };
    $('sp-feed').innerHTML = '';
    if (this.specUnsub) this.specUnsub();
    this.specUnsub = NET.on(KEY(code), (v) => this.onSpec(v));
    this.app.show('spectate');
  }

  stopWatch() {
    if (this.specUnsub) { this.specUnsub(); this.specUnsub = null; }
    this.spec = null;
    this.app.show('online');
  }

  say(text, tag = '') {
    const li = document.createElement('li');
    const t = new Date();
    li.innerHTML = `<small>${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}${tag ? ` ・ ${esc(tag)}` : ''}</small>${text}`;
    const feed = $('sp-feed');
    feed.prepend(li);
    while (feed.children.length > 80) feed.lastChild.remove();
  }

  onSpec(v) {
    const S = this.spec;
    if (!S) return;
    if (!v) { this.say('部屋が閉じられました'); return; }
    const m = v.match;
    if (!m || v.state === 'lobby') {
      $('sp-topic').innerHTML = '<span class="muted">待合室：ティーオフを待っています…</span>';
      $('sp-board').innerHTML = Object.values(v.players || {}).filter((p) => p && p.online !== false).map((p) => `<div class="lb"><span class="pos">–</span><span class="nm">${esc(p.name)}</span><span class="st"></span><span class="tp"></span></div>`).join('');
      if (S.round !== -2) { S.round = -2; this.say('待合室です。まもなくティーオフ'); }
      return;
    }
    $('sp-topic').innerHTML = `<span class="k">TEE</span>${esc(m.start)}<span class="arr">→</span><span class="k pin">PIN</span>${esc(m.goal)} <small class="muted">PAR ${m.par == null ? '–' : m.par}</small>`;
    if (S.round !== m.round) {
      S.round = m.round; S.prev = {}; S.leader = null;
      this.say(`<b>HOLE ${m.hole || 1}${(m.holes || 1) > 1 ? ` / ${m.holes}` : ''}</b>、ティーは「${esc(m.start)}」、ピンは「${esc(m.goal)}」。PARは${m.par == null ? 'わかりません' : m.par}。${(m.hazards || []).length ? `OBは「${m.hazards.map(esc).join('」「')}」です。` : ''}`, 'TEE OFF');
      S.near = null;
      wiki.backlinksCached(m.goal, 1500).then((b) => { if (this.spec === S && S.round === m.round) S.near = b; }).catch(() => {});
    }
    // 選手（チーム戦ならチーム）
    let ent;
    if (m.mode === 'team' && m.order) {
      ent = Object.keys(m.order).map((tid) => { const T = (v.teams || {})[tid] || {}; const path = T.path || [m.start]; return { id: tid, name: m.order[tid].map((id) => ((v.players || {})[id] || {}).name || '？').join(' & '), strokes: T.strokes || 0, cur: path[path.length - 1], done: T.done, gaveUp: T.gaveUp }; });
    } else {
      ent = Object.entries(v.players || {}).filter(([, p]) => p && p.round === m.round).map(([id, p]) => ({ id, name: p.name, strokes: p.strokes || 0, cur: p.cur || m.start, done: p.done, gaveUp: p.gaveUp, off: p.online === false }));
    }
    for (const e of ent) {
      const p = S.prev[e.id];
      if (p) {
        if (e.done && !p.done) {
          const nm = scoreName(e.strokes, m.par);
          this.say(`<b>${esc(e.name)}</b>、カップイン！ ${e.strokes}打は<b>${nm.ja}</b>！`, 'CUP IN');
        } else if (e.gaveUp && !p.gaveUp) this.say(`<b>${esc(e.name)}</b>、ここでギブアップです`);
        else if (e.strokes > p.strokes && e.cur !== p.cur) {
          const near = S.near && (S.near.set.has(e.cur));
          this.say(`<b>${esc(e.name)}</b>、${e.strokes}打目は「${esc(e.cur)}」へ。${near ? 'ピンを狙える好位置です！' : e.cur === m.start ? 'ティーに戻ってきました。' : ''}`);
        } else if (e.strokes > p.strokes) this.say(`<b>${esc(e.name)}</b>、打数だけが増えた…OBかクラブを使ったか`);
        if (e.off && !p.off) this.say(`${esc(e.name)} の通信が切れました。戻ってくるのを待ちます`);
      }
      S.prev[e.id] = e;
    }
    const sorted = [...ent].sort((a, b) => (b.done - a.done) || (a.gaveUp - b.gaveUp) || (a.done ? a.strokes - b.strokes : 0));
    const lead = sorted.find((e) => e.done);
    if (lead && S.leader !== lead.id) { S.leader = lead.id; if (sorted.filter((e) => e.done).length > 1) this.say(`首位は <b>${esc(lead.name)}</b>（${lead.strokes}打）`, 'LEADER'); }
    $('sp-board').innerHTML = `<div class="board-h">LEADERBOARD</div>${sorted.map((e, i) => {
      const d = e.done ? toPar(e.strokes, m.par) : '';
      return `<div class="lb ${e.done ? 'done' : ''} ${e.gaveUp ? 'out' : ''}"><span class="pos">${e.gaveUp ? '–' : i + 1}</span><span class="nm">${esc(e.name)}<small>${e.done ? 'CUP IN' : e.gaveUp ? 'ギブアップ' : esc(e.cur)}</small></span><span class="st">${e.strokes}打</span><span class="tp ${d.startsWith('−') ? 'under' : ''}">${d}</span></div>`;
    }).join('')}`;
    if (v.state === 'result' && S.resultFor !== m.round) { S.resultFor = m.round; if (lead) this.say(`ホール終了！ 勝ったのは <b>${esc(lead.name)}</b>`, 'RESULT'); else this.say('ホール終了。カップインした人はいませんでした', 'RESULT'); }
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
