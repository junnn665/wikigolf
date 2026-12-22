// フレンド対戦（Firebase Realtime Database）
// 都道府県ゲーム・トランプデュエルと同じデータベース（odeko-ddb38）を共用。キーに wgolf- をつけて区別する
//
//  部屋：rooms/wgolf-<4ケタ>
//    game:"wgolf", created, host, state:"lobby"|"playing"|"result", round
//    topic: { kind, start, goal, strict }        … 待合室でホストがえらんでいるお題
//    limit: 秒（0 なら時間制限なし）, showCur: 相手のいる記事を見せるか
//    match: { round, start, goal, strict, startAt, limitAt }   … いまの回のお題（正式タイトル）
//    players/<pid>: name, joined, online, round, strokes, cur, path, done, gaveUp, timeUp, ms
//    ev/<id>: { from, name, s, t }   … スタンプ（s は決まったスタンプか、自由に入れた言葉 30文字まで）
//    players/<pid>/card/r<round>: { s:打数, d:カップインしたか, p:パー, pt:査定ポイント }   … ラウンドの途中経過
//  フレンド：rooms/wgolf-presence/<pid> = { name, on, t }、招待：rooms/wgolf-invites/<相手pid>/<自分pid> = { name, code, t }
import { $, esc, ls, ss, PID, myName, saveName, toast, sfx, openModal, sleep, fmtTime } from './util.js?v=14';
import { Play } from './play.js?v=14';
import { renderPicker, newTopic, nextTopic, finalize } from './picker.js?v=14';
import { LEVELS, GENRES } from './topics.js?v=14';
import { prepareHole, scoreName, toPar, handicap, fmtHcp, rating } from './golf.js?v=14';
import * as wiki from './wiki.js?v=14';
import * as social from './social.js?v=14';
import { Com, COM_LEVELS, COM_ORDER } from './com.js?v=14';
import * as bingo from './bingo.js?v=14';
import { dailyKey } from './topics.js?v=14';
import { NET, ensureNet, netError, isConnected, onConn } from './cloud.js?v=14';

const KEY = (c) => `rooms/wgolf-${c}`;
const ROOM_TTL = 24 * 60 * 60 * 1000;
const PRESENCE = 'rooms/wgolf-presence';
const INVITES = 'rooms/wgolf-invites';
const INVITE_TTL = 10 * 60 * 1000;
const ONLINE_TTL = 3 * 60 * 1000;
const STAMPS = ['👍', '😂', '😱', '🔥', '🙏', 'ナイス！', 'うわー', '近い！', '迷子…', 'よろしく！', 'もう1回！', 'GG'];
const STAMP_MAX = 30;
const MODE_LABEL = { stroke: '打数', pts: 'タイム込み', hcp: 'ハンデ戦', team: 'チーム戦' };
/** 1ホールの打数（ギブアップ・時間切れはパー+4） */
const holeScore = (c) => (c.d ? c.s : (c.p == null ? 4 : c.p) + 4);
const fmtD = (d) => (d === 0 ? 'E' : d > 0 ? `+${d}` : `−${-d}`);
const fmtNet = (n) => (n == null ? '' : n === 0 ? 'E' : `${n > 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}`);
const LIMITS = [[180, '3分'], [300, '5分'], [600, '10分'], [0, 'なし']];
const MAX_PLAYERS = 8;
const AWAY_MS = 45000;
const MODES = [['stroke', 'ふつう'], ['pts', 'タイム込み'], ['hcp', 'ハンデ戦'], ['team', 'チーム戦']];
const HOLES = [1, 3, 9];

/** 名前（マークつき） */
const isCom = (p) => !!(p && p.com);
const MAX_ROOM_COMS = 4;
const pn = (p) => social.withMark((p && p.name) || '？', p && p.mark);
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
    $('lb-stamp').addEventListener('click', () => { sfx.click(); this.openStamps(); });
    $('lb-players').addEventListener('click', (e) => {
      const li = e.target.closest('li[data-pid]');
      if (!li || li.dataset.pid === PID || !this.R) return;
      sfx.click();
      this.playerMenu(li.dataset.pid);
    });
    $('lb-ready').addEventListener('click', () => {
      sfx.click();
      const me = this.me();
      if (!me || !this.code) return;
      NET.update(`${KEY(this.code)}/players/${PID}`, { ready: !me.ready }).catch(() => {});
    });
    $('sp-join').addEventListener('click', () => {
      sfx.click();
      const code = this.spec && this.spec.code;
      if (!code) return;
      this.stopWatch();
      $('mp-code').value = code;
      if (!myName()) { toast('なまえを入れて「入る」を押してね'); return; }
      this.join(code);
    });
    $('lb-vote').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || !this.R || !this.R.vote) return;
      sfx.click();
      if (b.dataset.vi != null) NET.set(`${KEY(this.code)}/vote/v/${PID}`, +b.dataset.vi).catch(() => {});
      else if (b.dataset.a === 'decide') this.decideVote();
      else if (b.dataset.a === 'cancel') NET.update(KEY(this.code), { vote: null }).catch(() => {});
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
      if (R.kicked && R.kicked[PID]) { ss.set('wg_room', null); $('mp-msg').textContent = 'その部屋には入れません'; return; }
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
    const lv = social.level().lv;
    const mark = social.myMark();
    if (old) await NET.update(base, { name: keepName && old.name ? old.name : name, online: true, hcp, lv, mark });
    else await NET.set(base, { name, joined: NET.now(), online: true, round: -1, strokes: 0, hcp, lv, mark });
    try { NET.onDisconnectSet(`${base}/online`, false); } catch { /* 無視 */ }
    if (this.unsub) this.unsub();
    this.unsub = NET.on(KEY(code), (v) => this.onRoom(v));
    this.app.show('lobby');
    this.startFriends();
  }

  async leave() {
    const code = this.code;
    this.stopComs();
    this.stopPlay();
    if (this.unsub) { this.unsub(); this.unsub = null; }
    this.code = null; this.R = null; this.chat = [];
    ss.set('wg_room', null);
    if (code && NET) {
      try { NET.cancelDisconnect(`${KEY(code)}/players/${PID}/online`); } catch { /* 無視 */ }
      await NET.remove(`${KEY(code)}/players/${PID}`).catch(() => {});
    }
    this.app.show('home');
  }

  /** 着せかえのマークを変えたら部屋にも反映 */
  updateLook() {
    if (this.code && NET) NET.update(`${KEY(this.code)}/players/${PID}`, { mark: social.myMark() }).catch(() => {});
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
    if (v.kicked && v.kicked[PID]) {
      // ホストに退出させられた
      this.stopPlay();
      if (this.unsub) { this.unsub(); this.unsub = null; }
      this.code = null; this.R = null;
      ss.set('wg_room', null);
      toast('ホストに部屋から退出させられました', 3500);
      this.app.show('home');
      return;
    }
    const me = this.me();
    if (!me) {
      // 追い出された／データが消えた
      NET.update(`${KEY(this.code)}/players/${PID}`, { name: myName() || 'ななし', joined: NET.now(), online: true, round: -1, strokes: 0 }).catch(() => {});
      return;
    }
    if (me.online === false) NET.update(`${KEY(this.code)}/players/${PID}`, { online: true }).catch(() => {});
    this.checkHost();
    this.driveComs();
    this.onStamps(v.ev || {});
    const m = v.match;
    if (v.state === 'playing' && m && me.round === m.round && this.playRound !== m.round) this.beginPlay(m);
    this.trackAway();
    if (this.play && this.playRound === (m && m.round)) {
      if (m.mode === 'team') this.syncTeam();
      this.play.renderRivals();
      this.renderWait();
      this.renderStand();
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
    const cands = Object.entries(R.players || {}).filter(([, p]) => p && p.online !== false && !isCom(p)).sort((a, b) => (a[1].joined || 0) - (b[1].joined || 0));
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
    // 新しく入ってきた人だけ、ぽんと出す
    const seen = this.seenP && this.seenP.code === this.code ? this.seenP.ids : null;
    this.seenP = { code: this.code, ids: new Set(ps.map(([id]) => id)) };
    $('lb-players').innerHTML = ps.map(([id, p]) => {
      const tags = [];
      if (isCom(p)) tags.push(`COM・${(COM_LEVELS[p.com] || COM_LEVELS.normal).name}`);
      else if (id === R.host) tags.push('ホスト');
      else if (R.state !== 'playing' && p.ready) tags.push('準備OK');
      if (p.lv) tags.push(`Lv${p.lv}`);
      if (R.mode === 'hcp') tags.push(`HC ${fmtHcp(typeof p.hcp === 'number' ? p.hcp : null)}`);
      if (playingRound != null) tags.push(p.round === playingRound ? (p.done ? `CUP IN ${p.strokes}打` : p.gaveUp ? 'ギブアップ' : `プレイ中 ${p.strokes}打`) : '次から参加');
      return `<li data-pid="${esc(id)}" class="${p.online === false ? 'off' : ''}${isCom(p) ? ' com' : ''}${seen && !seen.has(id) ? ' joined' : ''}"><span class="dot"></span>${id !== PID && this.isFriend(id) ? '<span class="fr">FRIEND</span>' : ''}${esc(pn(p))}${id === PID ? '（あなた）' : ''}<span class="ptag">${esc(tags.join('・'))}</span></li>`;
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
        hostBox.innerHTML = `<h3>あそびかた</h3><div class="seg" id="lb-kind"><button data-k="golf">⛳ ゴルフ</button><button data-k="bingo">🎱 ビンゴ</button></div>
          <div id="lb-bgopts" class="hide-bingo">
            <p class="muted small">5×5のマスの記事を通って、先に決めた列数をそろえた人の勝ち（同じなら少ない打数→速い人）。時間切れなら、そろった列とマスが多い人の勝ち</p>
            <h3>カード</h3><div class="seg" id="lb-bgcard"><button data-c="daily">今日のビンゴ</button><button data-c="random">ランダム</button></div>
            <h3>そろえる列</h3><div class="seg" id="lb-bglines">${[1, 2, 3].map((n) => `<button data-n="${n}">${n}列</button>`).join('')}</div>
          </div>
          <div id="lb-golfopts" class="hide-bingo"><div id="lb-picker"></div>
          <h3>対戦のしかた</h3><div class="seg" id="lb-mode">${MODES.map(([k, n]) => `<button data-m="${k}">${n}</button>`).join('')}</div>
          <p class="muted small" id="lb-mode-d"></p>
          <h3>ホール数</h3><div class="seg" id="lb-holes">${HOLES.map((h) => `<button data-h="${h}">${h}ホール</button>`).join('')}</div>
          </div>
          <h3>制限時間</h3><div class="seg" id="lb-limit">${LIMITS.map(([s, n]) => `<button data-s="${s}">${n}</button>`).join('')}</div>
          <h3>COMも入れる <small>ホストの画面でCOMが打ちます</small></h3>
          <div class="seg" id="lb-comlv">${COM_ORDER.map((k) => `<button data-v="${k}">${COM_LEVELS[k].name}</button>`).join('')}</div>
          <button class="btn" id="lb-addcom" style="width:100%;margin-top:6px">＋ COMを入れる</button>
          <p class="muted small" id="lb-com-d"></p>
          <label class="check"><input type="checkbox" id="lb-showcur"> 相手がいま見ている記事を表示する</label>
          <button class="btn" id="lb-mkvote" style="width:100%;margin-top:12px">お題の候補を3つ出して、みんなで投票</button>`;
        $('lb-mkvote').onclick = () => { sfx.click(); this.makeVote(); };
        $('lb-kind').onclick = (e) => { const b = e.target.closest('button[data-k]'); if (!b) return; sfx.click(); NET.update(KEY(this.code), { kind: b.dataset.k, series: null }).catch(() => {}); };
        $('lb-bgcard').onclick = (e) => { const b = e.target.closest('button[data-c]'); if (!b) return; sfx.click(); NET.update(KEY(this.code), { bgCard: b.dataset.c }).catch(() => {}); };
        $('lb-bglines').onclick = (e) => { const b = e.target.closest('button[data-n]'); if (!b) return; sfx.click(); NET.update(KEY(this.code), { bgLines: +b.dataset.n }).catch(() => {}); };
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
        $('lb-comlv').onclick = (e) => { const b = e.target.closest('button[data-v]'); if (!b) return; sfx.click(); ls.set('wg_roomcomlv', b.dataset.v); this.renderLobby(); };
        $('lb-addcom').onclick = () => { sfx.click(); this.addRoomCom(); };
        $('lb-showcur').onchange = (e) => NET.update(KEY(this.code), { showCur: e.target.checked }).catch(() => {});
      }
      $('lb-limit').querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.s === lim));
      const isBingo = R.kind === 'bingo';
      $('lb-kind').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.k === (isBingo ? 'bingo' : 'golf')));
      $('lb-bgopts').classList.toggle('off', !isBingo);
      $('lb-golfopts').classList.toggle('off', isBingo);
      $('lb-bgcard').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.c === (R.bgCard || 'random')));
      $('lb-bglines').querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.n === (R.bgLines || 1)));
      const mode = R.mode || 'stroke';
      $('lb-mode').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.m === mode));
      $('lb-holes').querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.h === (R.holes || 1)));
      $('lb-mode-d').textContent = { stroke: '少ない打数で勝ち（同じ打数なら早い方）', pts: '打数とタイムの「査定ポイント」で勝負。遠回りでも速ければ逆転できる', hcp: 'ハンディキャップ（スコアカードで計算）を引いた「ネット」で勝負。初心者も上級者も互角に', team: '入った順に2人1組。1つのボールを交互に打つフォアサム方式' }[mode];
      $('lb-showcur').checked = R.showCur !== false;
      const clv = COM_LEVELS[ls.get('wg_roomcomlv')] ? ls.get('wg_roomcomlv') : 'normal';
      $('lb-comlv').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === clv));
      const nCom = ps.filter(([, p]) => isCom(p)).length;
      $('lb-addcom').disabled = nCom >= MAX_ROOM_COMS || ps.length >= MAX_PLAYERS;
      $('lb-com-d').textContent = `${COM_LEVELS[clv].name}：${COM_LEVELS[clv].desc}。${nCom ? `いま${nCom}人（最大${MAX_ROOM_COMS}人）。名前をタップで外せます` : `最大${MAX_ROOM_COMS}人まで`}${mode === 'team' ? '。チーム戦ではCOMはお休みです' : ''}${isBingo ? '。ビンゴではCOMはお休みです' : ''}`;
    } else {
      this.pickerOn = false;
      if (R.kind === 'bingo') {
        guestBox.innerHTML = `<h3>🎱 ビンゴ対戦</h3>
          <p class="center"><b>${R.bgLines || 1}列</b>そろえたら勝ち ・ ${R.bgCard === 'daily' ? '今日のビンゴのカード' : 'ランダムカード'}</p>
          <p class="muted center small">制限時間 ${esc((LIMITS.find(([s]) => s === lim) || [0, 'なし'])[1])}・カードはスタートしたら見えます</p>`;
      }
      const t = R.topic || {};
      const kindName = (LEVELS[t.kind] && LEVELS[t.kind].name) || (t.kind === 'random' ? 'ランダム記事' : t.kind === 'custom' ? 'ホストが決めたお題' : t.kind === 'course' ? `ジャンル別：${(GENRES[t.genre] || {}).name || ''}` : '');
      const modeName = { pts: 'タイム込み（査定ポイント）', hcp: 'ハンデ戦', team: 'チーム戦（フォアサム）' }[R.mode] || '';
      if (R.kind !== 'bingo') guestBox.innerHTML = `<h3>お題 <small>${esc(kindName)}</small></h3>
        <div class="pair"><div><span class="k">TEE</span><b>${esc(t.start || '？？？')}</b></div><div class="arrow">↓</div><div><span class="k pin">PIN</span><b>${esc(t.goal || '？？？')}</b></div></div>
        <p class="muted center">${modeName ? `${modeName}・` : ''}${(R.holes || 1) > 1 ? `${R.holes}ホール・` : ''}制限時間 ${esc((LIMITS.find(([s]) => s === lim) || [0, 'なし'])[1])}${t.strict ? '・きびしいルール' : ''}${t.hazards ? '・OBあり' : ''}${t.clubs === false ? '・クラブなし' : ''}${R.showCur === false ? '・相手の記事はかくす' : ''}</p>
        ${R.series && R.series.hole < R.series.holes && R.kind !== 'bingo' ? `<p class="center"><b>HOLE ${R.series.hole} / ${R.series.holes} 終了</b>・次のホールを待っています</p>` : ''}`;
    }
    this.renderLobbyStand();
    this.renderVote();
    this.renderChat();
    const ready = $('lb-ready');
    const meP = this.me() || {};
    ready.classList.toggle('hidden', host || R.state === 'playing');
    ready.classList.toggle('on', !!meP.ready);
    ready.textContent = meP.ready ? '準備OK！（取り消す）' : '準備OK';
    const guests = ps.filter(([id, p]) => id !== R.host && p.online !== false && !isCom(p));
    const readyN = guests.filter(([, p]) => p.ready).length;
    if (host && guests.length && readyN === guests.length && R.state !== 'playing') {
      if (!this.allReadyToast) { this.allReadyToast = true; sfx.ping(); toast('みんな準備OK！ ティーオフしよう'); }
    } else this.allReadyToast = false;
    const start = $('lb-start');
    const n = ps.filter(([, p]) => p.online !== false).length;
    if (R.state === 'playing') {
      start.classList.add('hidden');
      $('lb-msg').textContent = '対戦中です。終わったら次の回から参加できます';
    } else if (host) {
      start.classList.remove('hidden');
      start.disabled = false;
      start.textContent = this.seriesNext() ? `次のホールへ（${R.series.hole + 1} / ${R.series.holes}）` : 'ティーオフ';
      $('lb-msg').textContent = n < 2 ? '友だちが入ってくるのを待っています…（1人でもスタートできます）' : `${n}人そろいました！ 準備OK ${readyN}/${guests.length}人。「ティーオフ」を押そう`;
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
      if (R.kind === 'bingo') { await this.startBingo(round); return; }
      const cont = this.seriesNext();
      const holes = cont ? R.series.holes : (this.topic.kind === 'custom' ? 1 : (R.holes || 1));
      const series = cont ? { ...R.series, hole: R.series.hole + 1 } : { id: round, hole: 1, holes };
      if (cont) Object.assign(this.topic, nextTopic(this.topic));
      const t = await finalize(this.topic);
      $('lb-msg').textContent = 'コースを下見中…（パーとハザード）';
      const prep = await prepareHole(t);
      // みんなの記録でパーを直す（#20）
      const stats = await social.topicStats({ ...t, hazardList: prep.hazards || [] });
      const cp = social.crowdPar(prep, stats);
      if (cp != null) prep.par = cp;
      const startAt = NET.now() + 7000;
      const lim = R.limit == null ? 300 : R.limit;
      const mode = R.mode || 'stroke';
      const active = Object.entries(R.players || {}).filter(([, p]) => p && p.online !== false && !(mode === 'team' && isCom(p))).sort((a, b) => (a[1].joined || 0) - (b[1].joined || 0)).map(([id]) => id);
      const match = {
        round, start: t.start, goal: t.goal, strict: !!t.strict, par: prep.par, exact: prep.exact, crowd: social.crowdText(stats) || null, crowdPar: cp != null, route: prep.route || null,
        hazards: prep.hazards, clubs: t.clubs !== false, startAt, limitAt: lim ? startAt + lim * 1000 : null, mode, hole: series.hole, holes: series.holes, series: series.id,
      };
      const upd = { state: 'playing', round, series, topic: this.topicData(), teams: null, vote: null };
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
          [`players/${id}/ready`]: false, [`players/${id}/times`]: null, [`players/${id}/clubs`]: null,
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
  teamName(m, tid) { return ((m.order && m.order[tid]) || []).map((id) => pn((this.R.players || {})[id])).join(' & '); }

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
    if (wait > 5600 && this.app.holeIntro && m.kind !== 'bingo') {
      await this.app.holeIntro({ hole: m.hole || 1, total: m.holes || 1, start: m.start, goal: m.goal, par: m.par, exact: m.exact, hazards: m.hazards || [], crowd: m.crowd, crowdPar: m.crowdPar, ms: Math.min(2400, wait - 3400) });
      wait = m.startAt - NET.now();
    }
    const n = Math.max(0, Math.min(3, Math.ceil((wait - 700) / 800)));
    if (wait > 3200) await sleep(wait - 3200);
    if (n > 0) await this.app.countdown(n);
    if (!this.code || this.playRound !== m.round) return;
    if (m.kind === 'bingo') { await this.beginBingo(m, src, resumed); return; }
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
            return { id: tid, pid: (m.order[tid] || [])[0], name: this.teamName(m, tid), strokes: T.strokes || 0, cur: showCur ? cur : '？？？', done: T.done, gaveUp: T.gaveUp, ms: T.ms, clubs: T.clubs, pulse: Date.now() - (pulses[tid] || 0) < 900 };
          });
        }
        return this.fighters().filter((p) => p.id !== PID).map((p) => {
          if (lastSeen[p.id] !== p.strokes) { lastSeen[p.id] = p.strokes; pulses[p.id] = Date.now(); }
          const away = p.online === false && !p.done && !p.gaveUp;
          return { id: p.id, name: away ? `${pn(p)}（通信切れ）` : pn(p), strokes: p.strokes || 0, cur: showCur ? p.cur : '？？？', done: p.done, gaveUp: p.gaveUp, ms: p.ms, clubs: p.clubs, hcp: typeof p.hcp === 'number' ? p.hcp : 0, pulse: Date.now() - (pulses[p.id] || 0) < 900 };
        });
      },
      // 途中経過：モードに合わせた順位と点数
      rankRows: (rows, play) => {
        const me = rows.find((r) => r.me);
        if (me) {
          me.id = team ? team.tid : PID;
          me.pid = team ? (m.order[team.tid] || [])[0] : PID;
          me.ms = play.done ? play.elapsed : null;
          me.clubs = play.clubsUsed;
          const mp = this.me();
          me.hcp = mp && typeof mp.hcp === 'number' ? mp.hcp : 0;
        }
        const out = this.rankLive(m, rows);
        const multi = (m.holes || 1) > 1;
        const lab = MODE_LABEL[m.mode || 'stroke'];
        return { rows: out, head: `LEADERBOARD<span class="bh-sub">${multi ? `HOLE ${m.hole}/${m.holes} ・ 右は合計` : `${esc(lab)}${(m.mode || 'stroke') === 'stroke' ? ' ・ 右はpt' : ''}`} ・ タップで順位表</span>` };
      },
      onStandings: () => this.openStand(),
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
    const rec = { strokes: st.strokes, cur: st.cur, path: st.path.slice(-60), times: (st.times || []).slice(-60).map((x) => Math.round(x)), log: (st.log || []).slice(-60), clubs: st.clubsUsed || {} };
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
    if (this.standModal) { this.standModal.close(); this.standModal = null; }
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
    const bg = this.R && this.R.match && this.R.match.kind === 'bingo';
    this.waitModal = openModal(`<h2>${st.done ? `${bg ? 'BINGO' : 'CUP IN'} ・ ${st.strokes}打` : st.timeUp ? '時間切れ' : 'ギブアップ'}</h2>
      <p class="center muted">みんなのプレイが終わるのを待っています…（途中経過）</p><ul class="wait-list" id="wait-list"></ul>
      <div class="btns"><button class="btn ghost" data-a="close">記事を見ながら待つ</button></div>`);
    this.waitModal.el.querySelector('[data-a=close]').onclick = () => { this.waitModal.close(); this.waitModal = null; };
    this.renderWait();
  }

  renderWait() {
    const el = document.getElementById('wait-list');
    if (!el) return;
    const m = this.R && this.R.match;
    if (!m) return;
    if (m.kind === 'bingo') {
      const L = m.bingo.lines;
      el.innerHTML = this.bingoRows(m).map((r) => `<li class="${r.done ? 'done' : ''} ${r.me ? 'me' : ''}"><span><i class="wpos">${esc(r.pos)}</i>${esc(r.name)}${r.me ? '（あなた）' : ''}</span><b>${r.done ? `BINGO ${r.strokes}打` : `${r.bl || 0}/${L}列・${r.bg || 0}マス${r.gaveUp ? '（終了）' : ' プレイ中…'}`}</b></li>`).join('');
      return;
    }
    el.innerHTML = this.rankLive(m, this.liveRows(m)).map((r) => `<li class="${r.done ? 'done' : ''} ${r.me ? 'me' : ''}"><span><i class="wpos">${esc(r.pos)}</i>${esc(r.name)}${r.me ? '（あなた）' : ''}</span><b>${r.done ? `CUP IN ${r.strokes}打${m.mode === 'pts' ? `・${r.pts}pt` : ''}` : r.gaveUp ? 'ギブアップ' : r.away ? '通信切れ（待っています）' : `${r.strokes}打 プレイ中…`}</b></li>`).join('');
  }

  /** ラウンドの合計（ギブアップはパー+4） */
  seriesTotals(m, rows) {
    const out = this.cardTotals(m.series, m.round - 1);
    for (const r of rows) for (const id of r.ids) {
      if (!out[id]) out[id] = { sum: 0, parSum: 0, pt: 0, n: 0 };
      out[id].sum += holeScore({ d: r.done, s: r.strokes, p: m.par });
      out[id].parSum += m.par == null ? 4 : m.par;
      out[id].pt += r.done ? ((rating(r.strokes, m.par, r.ms, true, r.clubs) || { pts: 0 }).pts) : 0;
      out[id].n++;
    }
    return out;
  }

  /** ラウンドのカード（r<from>〜r<to>）の合計：{ pid: { sum, parSum, pt, n } } */
  cardTotals(from, to) {
    const out = {};
    for (const [id, p] of Object.entries((this.R && this.R.players) || {})) {
      const t = { sum: 0, parSum: 0, pt: 0, n: 0 };
      for (let r = from; r <= to; r++) {
        const c = p && p.card && p.card[`r${r}`];
        if (!c) continue;
        t.sum += holeScore(c); t.parSum += c.p == null ? 4 : c.p; t.pt += c.pt || 0; t.n++;
      }
      out[id] = t;
    }
    return out;
  }

  /** いまの順位（途中経過）。プレイ中の人も今の打数で並べる */
  liveRows(m) {
    const team = this.myTeam(m);
    const st = this.play && this.playRound === m.round ? this.play.state() : null;
    const showCur = !this.R || this.R.showCur !== false;
    if (m.mode === 'team') {
      return Object.keys(m.order || {}).map((tid) => {
        const mine = !!(team && team.tid === tid);
        const src = mine && st ? st : (this.teamState(tid) || {});
        const path = src.path || [m.start];
        return { id: tid, pid: m.order[tid][0], name: this.teamName(m, tid), me: mine, strokes: src.strokes || 0, done: !!src.done, gaveUp: !!src.gaveUp, ms: src.ms, clubs: src.clubsUsed || src.clubs, cur: mine || showCur ? path[path.length - 1] : '？？？' };
      });
    }
    return this.fighters().map((p) => {
      const mine = p.id === PID && st;
      const src = mine ? st : p;
      return {
        id: p.id, name: pn(p), me: p.id === PID, strokes: src.strokes || 0, done: !!src.done, gaveUp: !!src.gaveUp, ms: src.done ? src.ms : null, clubs: src.clubsUsed || src.clubs,
        cur: mine || showCur ? src.cur : '？？？', hcp: typeof p.hcp === 'number' ? p.hcp : 0, away: p.online === false && !p.done && !p.gaveUp,
      };
    });
  }

  /** rows に順位（pos）・点数（st・tp）などを付けて、順位の順に並べる */
  rankLive(m, rows) {
    const par = m.par == null ? null : m.par;
    const P = par == null ? 4 : par;
    const mode = m.mode || 'stroke';
    const multi = (m.holes || 1) > 1;
    const prior = multi ? this.cardTotals(m.series, m.round - 1) : {};
    for (const r of rows) {
      const pr = prior[r.pid || r.id] || { sum: 0, parSum: 0, pt: 0, n: 0 };
      r.prior = pr;
      r.pts = r.done ? ((rating(r.strokes, par, r.ms, true, r.clubs) || { pts: 0 }).pts) : null;
      r.hole = r.done ? r.strokes : r.gaveUp ? P + 4 : r.strokes;
      r.total = pr.sum + r.hole;
      r.ptTotal = pr.pt + (r.pts || 0);
      // 終わったホールまでのパーとの差
      r.thru = pr.sum - pr.parSum + (r.done || r.gaveUp ? r.hole - P : 0);
      r.net = mode === 'hcp' && r.done ? r.strokes - P - (r.hcp || 0) : null;
      const grp = r.done ? 0 : r.gaveUp ? 2 : 1;
      if (multi) {
        const k = mode === 'pts' ? -r.ptTotal : mode === 'hcp' ? r.total - (r.hcp || 0) * (pr.n + 1) : r.total;
        r.key = [k, grp];
      } else {
        const k = grp !== 0 ? r.strokes : mode === 'pts' ? -r.pts : mode === 'hcp' ? r.net : r.strokes;
        r.key = [grp, k, grp === 0 ? Math.round(r.ms || 0) : 0];
      }
    }
    const cmp = (a, b) => { for (let i = 0; i < a.key.length; i++) if (a.key[i] !== b.key[i]) return a.key[i] - b.key[i]; return 0; };
    rows.sort((a, b) => cmp(a, b) || (b.me ? 1 : 0) - (a.me ? 1 : 0));
    for (const r of rows) {
      const first = rows.findIndex((x) => cmp(x, r) === 0);
      const same = rows.filter((x) => cmp(x, r) === 0).length > 1;
      r.rank = !multi && r.gaveUp ? null : first + 1;
      r.pos = r.rank == null ? '–' : `${same ? 'T' : ''}${r.rank}`;
      if (multi) {
        r.st = `${r.strokes}打`;
        r.tp = mode === 'pts' ? `${r.ptTotal}pt` : `計${r.total}`;
      } else {
        r.st = mode === 'pts' && r.done ? `${r.pts}pt` : `${r.strokes}打`;
        // ふつうの勝負でも、カップインした人の pt を右に出す
        r.tp = mode === 'hcp' && r.done ? fmtNet(r.net) : mode === 'pts' ? (r.done ? toPar(r.strokes, par) : '') : r.pts != null ? `${r.pts}pt` : '';
      }
    }
    return rows;
  }

  // ---------- 途中経過の順位表 ----------
  openStand() {
    const m = this.R && this.R.match;
    if (!m) return;
    if (this.standModal) this.standModal.close();
    this.standModal = openModal('<div id="stand-body"></div><div class="btns"><button class="btn primary" data-a="close">とじる</button></div>', { onClose: () => { this.standModal = null; } });
    this.standModal.el.querySelector('[data-a=close]').onclick = () => this.standModal && this.standModal.close();
    this.renderStand();
  }

  renderStand() {
    const el = document.getElementById('stand-body');
    const m = this.R && this.R.match;
    if (!el || !m) return;
    const mode = m.mode || 'stroke';
    const multi = (m.holes || 1) > 1;
    const rows = this.rankLive(m, this.liveRows(m));
    const status = (r) => (r.done ? `CUP IN ・ ${fmtTime(r.ms || 0)}` : r.gaveUp ? 'ギブアップ' : r.away ? '通信切れ' : `プレイ中 ・ ${esc(r.cur || '')}`);
    const c4h = multi ? '差' : mode === 'pts' ? 'pt' : mode === 'hcp' ? 'NET' : '差';
    const c5h = multi ? (mode === 'pts' ? 'pt計' : '計') : '状態';
    el.innerHTML = `<h2>途中経過<small>${multi ? `HOLE ${m.hole} / ${m.holes} ・ ` : ''}${esc(MODE_LABEL[mode])} ・ ${esc(m.start)} → ${esc(m.goal)} ・ PAR ${m.par == null ? '–' : m.par}</small></h2>
      <div class="card stand"><div class="card-h"><span>#</span><span>なまえ</span><span>打</span><span>${c4h}</span><span>${c5h}</span></div>
      ${rows.map((r) => {
        const c4 = multi ? fmtD(r.thru) : mode === 'pts' ? (r.done ? r.pts : '–') : mode === 'hcp' ? (r.done ? fmtNet(r.net) : '–') : (r.done ? toPar(r.strokes, m.par) || '–' : '–');
        const c5 = multi ? (mode === 'pts' ? r.ptTotal : r.total) : (r.done ? '⛳' : r.gaveUp ? '🏳' : '…');
        return `<div class="card-r ${r.me ? 'meline' : ''} ${r.gaveUp ? 'out' : ''}"><span class="no">${esc(r.pos)}</span><span class="tp">${esc(r.name)}${r.me ? '（あなた）' : ''}<small>${status(r)}</small></span><span class="s">${r.strokes}</span><span>${esc(c4)}</span><span>${esc(c5)}</span></div>`;
      }).join('')}</div>
      <p class="muted small">${multi ? `合計はこれまでのホール＋今のホール（プレイ中の人は今の打数）。ギブアップ・時間切れはパー+4。${mode === 'pts' ? 'タイム込みは査定ポイントの合計で順位を決めます' : mode === 'hcp' ? 'ハンデ戦はハンディキャップを引いた合計で順位を決めます' : ''}` : mode === 'pts' ? 'pt＝査定ポイント（打数＋タイム）。カップインした人から順位がつきます' : mode === 'hcp' ? 'NET＝パーとの差からハンディキャップを引いたもの' : 'カップインした人が上。同じ打数なら早くゴールした人が上'}</p>`;
  }

  /** 待合室：ラウンドの途中経過 */
  renderLobbyStand() {
    const box = $('lb-stand');
    const R = this.R;
    const sr = R && R.series;
    const m = R && R.match;
    if (!sr || !m || R.state === 'playing' || m.series !== sr.id || sr.holes < 2) { box.classList.add('hidden'); return; }
    const tot = this.cardTotals(sr.id, R.round);
    const pts = (m.mode || 'stroke') === 'pts';
    const list = Object.entries(R.players || {}).filter(([id]) => tot[id] && tot[id].n).map(([id, p]) => ({ id, name: p.name, ...tot[id] }))
      .sort((a, b) => (pts ? b.pt - a.pt : a.sum - b.sum));
    if (!list.length) { box.classList.add('hidden'); return; }
    const k = (t) => (pts ? t.pt : t.sum);
    box.classList.remove('hidden');
    box.innerHTML = `<h3>途中経過 <small>HOLE ${sr.hole} / ${sr.holes} 終了</small></h3>
      <div class="card"><div class="card-h"><span>#</span><span>なまえ</span><span>H</span><span>${pts ? 'pt' : '打'}</span><span>差</span></div>
      ${list.map((t) => `<div class="card-r ${t.id === PID ? 'meline' : ''}"><span class="no">${1 + list.filter((x) => (pts ? k(x) > k(t) : k(x) < k(t))).length}</span><span class="tp">${esc(t.name)}${t.id === PID ? '（あなた）' : ''}</span><span>${t.n}</span><span class="s">${k(t)}</span><span>${fmtD(t.sum - t.parSum)}</span></div>`).join('')}</div>`;
  }

  showResults() {
    const R = this.R;
    const m = R && R.match;
    if (!m || this.resultRound === m.round) return;
    this.resultRound = m.round;
    if (this.isHost() && R.state !== 'result') NET.update(KEY(this.code), { state: 'result' }).catch(() => {});
    if (m.kind === 'bingo') { this.showBingoResults(m); return; }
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
          times: st ? st.times : T.times || [], log: st ? st.log : T.log || [], clubs: st ? st.clubsUsed : T.clubs || {},
        };
      });
    } else {
      rows = this.fighters().map((p) => {
        const mine = p.id === PID && myPlay;
        const st = mine ? myState : null;
        const away = !st && p.online === false && !p.done && !p.gaveUp;
        const row = {
          id: p.id, ids: [p.id], name: p.id === PID ? `${pn(p)}（あなた）` : pn(p), me: p.id === PID, away,
          strokes: st ? st.strokes : p.strokes || 0, done: st ? st.done : !!p.done, gaveUp: st ? st.gaveUp : !p.done,
          timeUp: mine ? (!!myPlay.timeUp || (!st.done && !st.gaveUp)) : !away && (!!p.timeUp || (!p.done && !p.gaveUp)), ms: st ? st.ms : p.ms, path: st ? st.path : p.path || [m.start],
          times: st ? st.times : p.times || [], log: st ? st.log : p.log || [], clubs: st ? st.clubsUsed : p.clubs || {},
        };
        if (m.mode === 'hcp') {
          row.hcp = typeof p.hcp === 'number' ? p.hcp : 0;
          row.net = row.done ? (row.strokes - (par == null ? 0 : par)) - row.hcp : null;
        }
        return row;
      });
    }
    const key = (r) => (m.mode === 'hcp' ? r.net : m.mode === 'pts' ? -((rating(r.strokes, par, r.ms, true, r.clubs) || { pts: 0 }).pts) : r.strokes);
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
      this.app.addRecord({ mode: m.mode === 'team' ? 'team' : 'online', start: m.start, goal: m.goal, strokes: mine.strokes, done: mine.done, res, ms: mine.ms, par, cl: mine.clubs || null });
      social.addTopicStat({ ...topic, hazardList: m.hazards || [] }, { done: mine.done, strokes: mine.strokes });
      const rt = mine.done ? rating(mine.strokes, par, mine.ms, true, mine.clubs) : null;
      NET.set(`${KEY(this.code)}/players/${PID}/card/r${m.round}`, { s: mine.strokes, d: !!mine.done, p: par, pt: rt ? rt.pts : 0 }).catch(() => {});
      social.addDex(st.path || []);
      if (m.mode !== 'team') social.saveGhost(topic, st);
      social.holeBadges({ st: { ...st, log: st.log || [] }, par, exact: m.exact, hazards: m.hazards || [], clubs: !!m.clubs, mode: 'online', res });
      const ids = [];
      if (res === 'win' && rows.length > 1) ids.push(m.mode === 'team' ? 'team' : 'champion');
      social.award(ids);
      if (res === 'win') sfx.goal(); else if (res === 'lose') sfx.lose();
    }
    if (this.isHost()) {
      // COMのスコアカードはホストが書く
      for (const r of rows) {
        if (!isCom((R.players || {})[r.id])) continue;
        const rt = r.done ? rating(r.strokes, par, r.ms, true, r.clubs) : null;
        NET.set(`${KEY(this.code)}/players/${r.id}/card/r${m.round}`, { s: r.strokes, d: !!r.done, p: par, pt: rt ? rt.pts : 0 }).catch(() => {});
      }
    }
    const nm = mine && mine.done ? scoreName(mine.strokes, par) : null;
    const title = !mine ? '結果発表' : res === 'win' ? '優勝！' : res === 'draw' ? '同率1位' : res === 'lose' ? `${mine.rank ? `${mine.rank}位` : 'カップインならず'}` : nm ? nm.ja : 'カップインならず';
    const en = !mine ? 'RESULT' : res === 'win' ? 'CHAMPION' : res === 'draw' ? 'TIE' : nm ? nm.en : 'NO RETURN';
    const sub = [nm ? `${nm.ja}（${mine.strokes}打${par != null ? `・${toPar(mine.strokes, par)}` : ''}）` : '', multi ? `HOLE ${m.hole} / ${m.holes}` : '', m.mode === 'hcp' ? 'ハンデ戦' : m.mode === 'pts' ? 'タイム込み' : m.mode === 'team' ? 'チーム戦（フォアサム）' : ''].filter(Boolean).join(' ・ ');
    let extra = '';
    if (totals) {
      const ptsMode = m.mode === 'pts';
      const tr = rows.map((r) => ({ name: r.name, me: r.me, ...totals[r.ids[0]] })).sort((a, b) => (ptsMode ? b.pt - a.pt : a.sum - b.sum));
      extra += `<div class="board-h" style="margin-top:16px">ROUND TOTAL ・ ${m.hole} / ${m.holes} HOLES</div><div class="card"><div class="card-h"><span>#</span><span>なまえ</span><span>H</span><span>${ptsMode ? 'pt' : '打'}</span><span>差</span></div>
        ${tr.map((t, i) => `<div class="card-r ${t.me ? 'meline' : ''}"><span class="no">${i + 1}</span><span class="tp">${esc(t.name)}</span><span>${t.n}</span><span class="s">${ptsMode ? t.pt : t.sum}</span><span>${fmtD(t.sum - t.parSum)}</span></div>`).join('')}</div>
        <p class="muted small">ギブアップ・時間切れのホールは「パー+4」で数えます</p>`;
      if (m.hole >= m.holes) extra = this.roundFinal(m, rows, tr, ptsMode) + extra;
    }
    extra += this.app.resultExtras({ runs: rows.slice(0, 6).map((r) => ({ name: r.name.replace(/（.*?）/g, ''), path: r.path, me: r.me })), topic, prep: { par, exact: !!m.exact, route: m.route || null, hazards: m.hazards || [] }, st: myState });
    const lastHole = !multi || m.hole >= m.holes;
    if (multi && lastHole && this.roundWin) { social.award(['champion']); this.roundWin = false; }
    this.app.showResult({
      title, en, sub, par, cls: res || (mine && mine.done ? 'win' : 'lose'), topic, rows, extra, ptsRule: m.mode === 'pts',
      buttons: [
        { label: lastHole ? '待合室にもどる' : (this.isHost() ? `次のホールへ（${m.hole + 1} / ${m.holes}）` : '待合室で次のホールを待つ'), cls: 'primary', fn: () => this.backToLobby(!lastHole) },
        { label: 'リプレイ（みんなの動きを再生）', fn: () => this.app.openReplay(rows.map((r) => ({ name: r.name.replace(/（.*?）/g, ''), me: r.me, path: r.path, times: r.times, log: r.log, done: r.done })), { goal: m.goal }) },
        { label: '結果をシェア', fn: () => this.app.shareResult(this.app.shareText(topic, myState || mine || { done: false, path: [] })) },
        this.app.favBtn({ start: m.start, goal: m.goal, hazardList: m.hazards || [] }),
        { label: '部屋から出る', cls: 'ghost', fn: () => this.leave() },
      ],
    });
    if (myState) this.app.fillReview(myState, topic, m.hazards || []);
  }

  /** ラウンドの最終結果：優勝者と、ホールごとのスコアカード（#11） */
  roundFinal(m, rows, tr, ptsMode) {
    const k = (t) => (ptsMode ? -t.pt : t.sum);
    const champs = tr.filter((t) => k(t) === k(tr[0]));
    const meT = tr.find((t) => t.me);
    this.roundWin = !!(meT && champs.includes(meT) && tr.length > 1);
    const rounds = [];
    for (let r = m.series; r <= m.round; r++) rounds.push(r);
    const cell = (id, r) => {
      if (r === m.round) { const row = rows.find((x) => x.ids.includes(id)); return row ? (row.done ? row.strokes : 'GU') : '–'; }
      const c = (((this.R.players || {})[id] || {}).card || {})[`r${r}`];
      return c ? (c.d ? c.s : 'GU') : '–';
    };
    const people = rows.map((r) => ({ id: r.ids[0], name: r.name, me: r.me, t: tr.find((x) => x.name === r.name) || {} })).sort((a, b) => k(a.t) - k(b.t));
    return `<div class="champ"><small>ROUND CHAMPION</small><b>${champs.map((c) => esc(c.name)).join('・')}</b><span>${m.holes}ホール ${ptsMode ? `${champs[0].pt}pt` : `${champs[0].sum}打（${fmtD(champs[0].sum - champs[0].parSum)}）`}${champs.length > 1 ? ' ・ 同率優勝' : ''}</span></div>
      <div class="board-h" style="margin-top:12px">SCORECARD ・ ホールごとの打数</div>
      <div class="sc-wrap"><table class="sc-table"><thead><tr><th>なまえ</th>${rounds.map((r, i) => `<th>${i + 1}</th>`).join('')}<th>計</th></tr></thead>
      <tbody>${people.map((p) => `<tr class="${p.me ? 'me' : ''}"><td>${esc(p.name)}</td>${rounds.map((r) => `<td>${cell(p.id, r)}</td>`).join('')}<td><b>${ptsMode ? `${p.t.pt}pt` : p.t.sum}</b></td></tr>`).join('')}</tbody></table></div>`;
  }

  // ---------- ビンゴ対戦 ----------
  async startBingo(round) {
    const R = this.R;
    const lines = R.bgLines || 1;
    const daily = R.bgCard === 'daily' ? dailyKey() : null;
    $('lb-msg').textContent = 'ビンゴカードを作っています…';
    const card = window.__wgBingoCard || await bingo.makeCard(daily); // __wgBingoCard はテスト用
    const startAt = NET.now() + 5000;
    const lim = R.limit == null ? 300 : R.limit;
    const active = Object.entries(R.players || {}).filter(([, p]) => p && p.online !== false && !isCom(p)).map(([id]) => id);
    const match = {
      round, kind: 'bingo', mode: 'bingo', start: card.start, goal: 'ビンゴ', strict: false, par: null, exact: false, hazards: [], clubs: false,
      bingo: { cells: card.cells.map((c) => c || ''), lines, daily: daily || '' }, startAt, limitAt: lim ? startAt + lim * 1000 : null, hole: 1, holes: 1, series: round,
    };
    const upd = { state: 'playing', round, series: { id: round, hole: 1, holes: 1 }, vote: null, match };
    for (const id of active) {
      Object.assign(upd, {
        [`players/${id}/round`]: round, [`players/${id}/strokes`]: 0, [`players/${id}/cur`]: card.start, [`players/${id}/path`]: [card.start],
        [`players/${id}/done`]: false, [`players/${id}/gaveUp`]: false, [`players/${id}/timeUp`]: false, [`players/${id}/ms`]: null,
        [`players/${id}/ready`]: false, [`players/${id}/times`]: null, [`players/${id}/clubs`]: null, [`players/${id}/bg`]: 0, [`players/${id}/bl`]: 0, [`players/${id}/mk`]: null,
      });
    }
    await NET.set(`${KEY(this.code)}/teams`, null).catch(() => {});
    await NET.update(KEY(this.code), upd);
  }

  bingoOpt(m) {
    const B = m.bingo || {};
    const cells = Array.from({ length: 25 }, (_, i) => (B.cells && B.cells[i]) || null);
    return { cells, start: m.start, lines: B.lines || 1, daily: B.daily || null };
  }

  async beginBingo(m, src, resumed) {
    const saved = ls.json('wg_online_st', {});
    const local = saved.k === `${this.code}-${m.round}` ? saved.st : null;
    const prog = (g) => ({ [`players/${PID}/bg`]: g.count(), [`players/${PID}/bl`]: g.lines(), [`players/${PID}/mk`]: g.mk() });
    const r = m.round;
    const g = await bingo.playBingo(this.app, {
      ...this.bingoOpt(m),
      net: {
        limitAt: m.limitAt || null, now: () => NET.now(), t0: m.startAt,
        resume: resumed ? { ...(local || {}), path: src.path, strokes: src.strokes, done: src.done, gaveUp: src.gaveUp, timeUp: src.timeUp, ms: src.ms, log: src.log || (local && local.log) } : null,
        onSave: (st) => ls.setJson('wg_online_st', { k: `${this.code}-${m.round}`, st }),
        rivals: () => this.fighters().filter((p) => p.id !== PID).map((p) => ({ id: p.id, name: pn(p), strokes: p.strokes || 0, done: !!p.done, gaveUp: !!p.gaveUp, ms: p.ms, bg: p.bg || 0, bl: p.bl || 0, mk: p.mk || '' })),
        onMove: (st, gg) => NET.update(KEY(this.code), { ...this.moveUpd(m, null, st), ...prog(gg) }).catch(() => {}),
        onFinish: (st, gg) => {
          NET.update(KEY(this.code), { ...this.moveUpd(m, null, st, true), ...prog(gg) }).catch(() => {});
          setTimeout(() => { if (this.play && this.playRound === r && !this.allFinished()) this.openWait(st); }, st.done ? 2300 : 0);
        },
      },
    });
    if (!g || this.playRound !== r) return;
    this.bingoG = g;
    this.play = g.play;
    $('pl-stamp').classList.remove('hidden');
    if (this.play.done || this.play.gaveUp) {
      if (this.allFinished()) this.showResults(); else this.openWait(this.play.state());
    }
  }

  /** ビンゴ対戦の順位（自分は手元の状態を使う） */
  bingoRows(m) {
    const g = this.bingoG;
    const st = this.play && this.playRound === m.round ? this.play.state() : null;
    return bingo.rankBingo(this.fighters().map((p) => {
      const mine = p.id === PID;
      const s = mine && st ? st : p;
      return {
        id: p.id, name: pn(p), me: mine, strokes: s.strokes || 0, done: !!s.done, gaveUp: !!s.gaveUp, ms: s.done ? s.ms : null, path: s.path || [m.start],
        times: s.times || [], log: s.log || [], bg: mine && g ? g.count() : p.bg || 0, bl: mine && g ? g.lines() : p.bl || 0, mk: mine && g ? g.mk() : p.mk || '',
      };
    }));
  }

  showBingoResults(m) {
    const rows = this.bingoRows(m);
    const g = this.bingoG;
    const opt = this.bingoOpt(m);
    this.stopPlay(true);
    this.bingoG = null;
    const mine = rows.find((r) => r.me);
    let res = null;
    if (mine && rows.length > 1) res = mine.rank === 1 ? (rows.filter((r) => r.rank === 1).length > 1 ? 'draw' : 'win') : 'lose';
    if (mine) {
      this.app.addRecord({ mode: 'bingo', start: m.start, goal: `ビンゴ${opt.lines}列`, strokes: mine.strokes, done: mine.done, res, ms: mine.ms, par: null });
      social.addDex(mine.path || []);
      const ids = [];
      if ((mine.bl || 0) >= 1) ids.push('bingo');
      if ((mine.bl || 0) >= 3) ids.push('bingo3');
      if (res === 'win') ids.push('champion');
      social.award(ids);
      if (res === 'win') sfx.goal(); else if (res === 'lose') sfx.lose();
    }
    const title = !mine ? '結果発表' : res === 'win' ? '優勝！' : res === 'draw' ? '同率1位' : `${mine.rank}位`;
    const en = !mine ? 'RESULT' : res === 'win' ? 'CHAMPION' : res === 'draw' ? 'TIE' : mine.done ? 'BINGO!' : 'NO BINGO';
    bingo.showNetResult(this.app, {
      g, rows, opt, title, en, cls: res === 'lose' || !mine ? 'lose' : 'win',
      buttons: [
        { label: '待合室にもどる', cls: 'primary', fn: () => this.backToLobby(false) },
        { label: 'リプレイ（みんなの動きを再生）', fn: () => this.app.openReplay(rows.map((r) => ({ name: r.name, me: r.me, path: r.path, times: r.times, log: r.log, done: r.done })), { goal: 'ビンゴ' }) },
        { label: '部屋から出る', cls: 'ghost', fn: () => this.leave() },
      ],
    });
  }

  // ---------- 部屋のCOM（ホストの画面で動かす） ----------
  addRoomCom() {
    const R = this.R;
    if (!this.isHost() || !R) return;
    const ps = Object.values(R.players || {});
    const coms = ps.filter(isCom);
    if (coms.length >= MAX_ROOM_COMS || ps.length >= MAX_PLAYERS) { toast('これ以上は入れられません'); return; }
    const lv = COM_LEVELS[ls.get('wg_roomcomlv')] ? ls.get('wg_roomcomlv') : 'normal';
    const used = new Set(coms.map((p) => p.cl));
    const cl = 'ABCDEFGH'.split('').find((c) => !used.has(c)) || 'X';
    const id = `com-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    NET.set(`${KEY(this.code)}/players/${id}`, {
      name: `COM ${cl}（${COM_LEVELS[lv].name}）`, com: lv, cl, mark: COM_LEVELS[lv].icon, joined: NET.now(), online: true, round: -1, strokes: 0, hcp: 0,
    }).then(() => toast(`COM ${cl}（${COM_LEVELS[lv].name}）が入りました`)).catch((e) => toast(netError(e)));
  }

  /** ホストなら、対戦中のCOMを動かす（ホストが替わったら新しいホストが続きから） */
  driveComs() {
    const R = this.R;
    const m = R && R.match;
    if (!this.isHost() || !m || R.state !== 'playing') { this.stopComs(); return; }
    this.comRun = this.comRun || {};
    for (const [k, c] of Object.entries(this.comRun)) if (c.round !== m.round) { c.stop(); delete this.comRun[k]; }
    const fs = this.fighters();
    for (const p of fs) {
      if (!isCom(p) || p.done || p.gaveUp || this.comRun[p.id]) continue;
      const base = `${KEY(this.code)}/players/${p.id}`;
      const lim = m.limitAt ? m.limitAt - m.startAt : 0;
      const write = (c, fin) => {
        const timeUp = !!(lim && c.elapsed > lim && !c.done);
        if (timeUp) c.stop();
        const upd = { strokes: c.strokes, cur: c.cur, path: c.path.slice(-60), times: c.times.slice(-60).map((x) => Math.round(x)), clubs: {} };
        if (fin || c.done || timeUp) Object.assign(upd, { done: c.done, gaveUp: !c.done, timeUp, ms: c.done ? Math.round(c.ms) : null });
        NET.update(base, upd).catch(() => {});
      };
      const c = new Com({
        start: m.start, goal: m.goal, level: p.com, strict: m.strict, hazards: m.hazards || [],
        resume: (p.strokes || 0) > 0 ? { path: p.path, strokes: p.strokes, times: p.times } : null,
        t0: Date.now() - Math.max(0, NET.now() - m.startAt),
        onMove: (x) => write(x, false),
        onFinish: (x) => write(x, true),
      });
      c.round = m.round;
      this.comRun[p.id] = c;
      const wait = Math.max(0, m.startAt - NET.now());
      setTimeout(() => {
        if (this.comRun && this.comRun[p.id] === c && !c.stopped) {
          c.t0Fix = Date.now() - Math.max(0, NET.now() - m.startAt);
          c.run();
        }
      }, wait);
    }
    // 人がみんな終わったら、COMは早送り
    const humans = fs.filter((p) => !isCom(p) && !this.isAway(p));
    const mine = this.play && (this.play.done || this.play.gaveUp);
    if (humans.length && humans.every((p) => (p.id === PID ? mine || p.done || p.gaveUp : p.done || p.gaveUp))) {
      for (const c of Object.values(this.comRun)) c.rush();
    }
  }

  stopComs() {
    for (const c of Object.values(this.comRun || {})) c.stop();
    this.comRun = {};
  }

  // ---------- 待合室：プレイヤーのメニュー（フレンド・ホストを渡す・退出させる）（#8） ----------
  playerMenu(pid) {
    const p = (this.R.players || {})[pid];
    if (!p) return;
    if (isCom(p)) {
      if (!this.isHost()) { toast(`${p.name}：${(COM_LEVELS[p.com] || COM_LEVELS.normal).desc}`); return; }
      if (this.R.state === 'playing' && p.round === (this.R.match || {}).round) { toast('対戦中のCOMは外せません'); return; }
      if (confirm(`${p.name} を外しますか？`)) NET.update(KEY(this.code), { [`players/${pid}`]: null }).catch(() => {});
      return;
    }
    const host = this.isHost();
    const fr = this.isFriend(pid);
    const m = openModal(`<h2>${esc(p.name)}${p.lv ? `<small>Lv${p.lv} ${esc(social.levelTitle(p.lv))}</small>` : ''}</h2>
      <div class="btns col">
        ${fr ? '<p class="center muted">フレンドです</p>' : '<button class="btn primary" data-a="friend">フレンドに登録</button>'}
        ${host ? '<button class="btn" data-a="host">ホストを渡す</button><button class="btn danger" data-a="kick">部屋から退出させる</button>' : ''}
        <button class="btn ghost" data-a="close">閉じる</button></div>`);
    m.el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-a]');
      if (!b) return;
      sfx.click();
      const a = b.dataset.a;
      m.close();
      if (a === 'friend') { this.addFriend(pid, p.name); toast(`${p.name} をフレンドに登録しました`); this.renderLobby(); }
      else if (a === 'host' && this.isHost()) { await NET.update(KEY(this.code), { host: pid }).catch(() => {}); this.pickerOn = false; toast(`${p.name} にホストを渡しました`); }
      else if (a === 'kick' && this.isHost() && confirm(`${p.name} を部屋から退出させますか？`)) {
        await NET.update(KEY(this.code), { [`players/${pid}`]: null, [`kicked/${pid}`]: NET.now() }).catch(() => {});
        toast(`${p.name} を退出させました`);
      }
    });
  }

  // ---------- お題の投票（#7） ----------
  async makeVote() {
    if (!this.isHost()) return;
    const kind = this.topic.kind;
    if (!(LEVELS[kind] || kind === 'course' || kind === 'random')) { toast('「じぶんで」以外のお題の種類で使えます'); return; }
    const cands = [];
    for (let i = 0; i < 3; i++) {
      let t = newTopic(kind, { genre: this.topic.genre });
      if (kind === 'random') { try { const [a, b] = await wiki.randomTitles(2); t = { ...t, start: a, goal: b }; } catch { toast('ランダム記事を読みこめませんでした'); return; } }
      if (cands.some((c) => c.start === t.start && c.goal === t.goal)) { i--; continue; }
      cands.push({ start: t.start, goal: t.goal });
    }
    NET.update(KEY(this.code), { vote: { c: cands, v: null, t: NET.now() } }).catch(() => {});
  }

  voteCounts() {
    const V = this.R && this.R.vote;
    if (!V) return [];
    const n = (V.c || []).map(() => 0);
    for (const [id, i] of Object.entries(V.v || {})) if ((this.R.players || {})[id] && n[i] != null) n[i]++;
    return n;
  }

  async decideVote() {
    const V = this.R && this.R.vote;
    if (!this.isHost() || !V) return;
    const n = this.voteCounts();
    const best = Math.max(...n);
    const tops = n.map((x, i) => (x === best ? i : -1)).filter((i) => i >= 0);
    const win = V.c[tops[Math.floor(Math.random() * tops.length)]];
    Object.assign(this.topic, { start: win.start, goal: win.goal });
    const td = this.topicData();
    await NET.update(KEY(this.code), { vote: null, topic: td }).catch(() => {});
    if (this.R) this.R.topic = td;  // 描き直しで古いお題にもどらないように
    this.pickerOn = false;
    this.renderLobby();
    toast(`お題は「${win.start} → ${win.goal}」に決まりました`);
  }

  renderVote() {
    const box = $('lb-vote');
    const V = this.R && this.R.vote;
    if (!V || this.R.state === 'playing') { box.classList.add('hidden'); return; }
    const n = this.voteCounts();
    const mine = (V.v || {})[PID];
    const voters = Object.keys(V.v || {}).filter((id) => (this.R.players || {})[id]).length;
    const all = Object.values(this.R.players || {}).filter((p) => p && p.online !== false && !isCom(p)).length;
    box.classList.remove('hidden');
    box.innerHTML = `<h3>お題の投票 <small>${voters} / ${all}人が投票</small></h3>
      <div class="votes">${(V.c || []).map((c, i) => `<button class="vote ${mine === i ? 'on' : ''}" data-vi="${i}"><span><span class="k">TEE</span>${esc(c.start)}</span><span><span class="k pin">PIN</span>${esc(c.goal)}</span><b>${n[i]}票</b></button>`).join('')}</div>
      ${this.isHost() ? '<div class="row" style="margin-top:8px"><button class="btn primary" data-a="decide">投票をしめきって決める</button><button class="btn ghost" data-a="cancel">やめる</button></div>' : '<p class="muted small center">ホストがしめきると、いちばん票が多いお題に決まります</p>'}`;
  }

  // ---------- チャットの記録（#5） ----------
  renderChat() {
    const box = $('lb-chat');
    const list = (this.chat || []).slice(-30).reverse();
    box.classList.toggle('hidden', !list.length);
    if (!list.length) return;
    const hm = (t) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
    box.innerHTML = `<h3>メッセージ <small>スタンプと言葉の記録</small></h3><ul class="chat">${list.map((c) => `<li class="${c.from === PID ? 'me' : ''}"><small>${hm(c.t)}</small><b>${esc(c.name)}</b><span>${esc(c.s)}</span></li>`).join('')}</ul>`;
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
      ent = Object.entries(v.players || {}).filter(([, p]) => p && p.round === m.round).map(([id, p]) => ({ id, name: pn(p), strokes: p.strokes || 0, cur: p.cur || m.start, done: p.done, gaveUp: p.gaveUp, off: p.online === false }));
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
    const mine = ls.json('wg_mystamps', []).filter((x) => typeof x === 'string' && x).slice(0, 6);
    const recent = (this.chat || []).slice(-4).reverse();
    const m = openModal(`<h2>スタンプ<small>みんなの画面に表示されます</small></h2>
      ${recent.length ? `<ul class="chat mini">${recent.map((c) => `<li class="${c.from === PID ? 'me' : ''}"><b>${esc(c.name)}</b><span>${esc(c.s)}</span></li>`).join('')}</ul>` : ''}
      <div class="stamps">${STAMPS.map((s) => `<button class="btn" data-s="${esc(s)}">${esc(s)}</button>`).join('')}</div>
      ${mine.length ? `<h3>最近つかった言葉</h3><div class="stamps mine">${mine.map((s) => `<button class="btn" data-s="${esc(s)}">${esc(s)}</button>`).join('')}</div>` : ''}
      <label class="lbl" for="st-in">言葉を入れて送る（${STAMP_MAX}文字まで）</label>
      <div class="row st-free"><input class="inp" id="st-in" maxlength="${STAMP_MAX}" placeholder="例：その記事うまい！" autocomplete="off" enterkeyhint="send"><button class="btn primary" data-a="send">送る</button></div>
      <div class="btns"><button class="btn ghost" data-a="close">閉じる</button></div>`);
    const inp = m.el.querySelector('#st-in');
    const sendFree = () => {
      const v = inp.value.replace(/\s+/g, ' ').trim().slice(0, STAMP_MAX);
      if (!v) { inp.focus(); return; }
      ls.setJson('wg_mystamps', [v, ...mine.filter((x) => x !== v)].slice(0, 6));
      m.close();
      this.sendStamp(v);
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); sendFree(); } });
    m.el.onclick = (e) => {
      if (e.target.closest('[data-a=close]')) { m.close(); return; }
      if (e.target.closest('[data-a=send]')) { sfx.click(); sendFree(); return; }
      const b = e.target.closest('[data-s]');
      if (!b) return;
      sfx.click();
      m.close();
      this.sendStamp(b.dataset.s);
    };
  }

  sendStamp(text) {
    if (!this.code || !text) return;
    const now = Date.now();
    if (now - (this.lastStamp || 0) < 1200) { toast('スタンプは少し間をあけて送ってね'); return; }
    this.lastStamp = now;
    const id = `${now.toString(36)}${PID.slice(0, 4)}`;
    NET.set(`${KEY(this.code)}/ev/${id}`, { from: PID, name: myName(), s: String(text).slice(0, STAMP_MAX), t: NET.now() }).catch(() => toast('スタンプを送れませんでした'));
  }

  onStamps(ev) {
    const now = NET.now();
    for (const [id, e] of Object.entries(ev)) {
      if (this.seenEv.has(id)) continue;
      this.seenEv.add(id);
      if (!e) continue;
      this.chat = this.chat || [];
      this.chat.push({ id, from: e.from, name: String(e.name || 'ななし').slice(0, 10), s: String(e.s || '').slice(0, STAMP_MAX), t: e.t || now });
      this.chat.sort((a, b) => a.t - b.t);
      if (this.chat.length > 60) this.chat.splice(0, this.chat.length - 60);
      if (document.body.dataset.screen === 'lobby') this.renderChat();
      if (now - (e.t || 0) > 8000) continue;
      const el = $('stamp-pop');
      const d = document.createElement('div');
      const text = String(e.s || '').slice(0, STAMP_MAX);
      d.className = `stamp ${[...text].length > 4 ? 'long' : ''}`;
      d.innerHTML = `<small>${esc(String(e.name || '').slice(0, 10))}${e.from === PID ? '（あなた）' : ''}</small>${esc(text)}`;
      el.appendChild(d);
      while (el.children.length > 4) el.firstChild.remove();
      const life = [...text].length > 8 ? 4200 : 2600;
      d.style.setProperty('--life', `${life}ms`);
      setTimeout(() => d.remove(), life);
      if (e.from !== PID) sfx.ping();
    }
    // 古いスタンプのおそうじ（ホスト）
    // 30分より古いものと、40件をこえた古いものを消す（あとから入った人もしばらくは読める）
    if (this.isHost()) {
      const es = Object.entries(ev).sort((a, b) => ((a[1] && a[1].t) || 0) - ((b[1] && b[1].t) || 0));
      es.forEach(([id, e], i) => { if (!e || now - (e.t || 0) > 30 * 60000 || i < es.length - 40) NET.remove(`${KEY(this.code)}/ev/${id}`).catch(() => {}); });
    }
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
    const ids = Object.keys(ps).filter((id) => id !== PID && !isCom(ps[id]));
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
