// Firebase Realtime Database への接続（都道府県ゲーム・トランプデュエルと共用の odeko-ddb38）
import { PID } from './util.js?v=10';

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

// ---------- 通信 ----------
export let NET = null;
let netPromise = null;
let connected = true;
const connCbs = [];
export const isConnected = () => connected;
export const onConn = (cb) => connCbs.push(cb);
const setConn = (ok) => { connected = ok; connCbs.forEach((f) => f(ok)); };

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
export function ensureNet() {
  if (NET) return Promise.resolve(true);
  // テスト用：親ページの偽データベースにつなぐ
  try { if (window.parent !== window && window.parent.FAKE_NET) NET = window.parent.FAKE_NET.client(PID); } catch { /* 別オリジン */ }
  if (!NET && window.NET_OVERRIDE) NET = window.NET_OVERRIDE;
  if (NET) { NET.onConnected(setConn); return Promise.resolve(true); }
  if (!netPromise) {
    const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VER}/`;
    const timeout = new Promise((_, ng) => setTimeout(() => ng(new Error('timeout')), 10000));
    netPromise = Promise.race([loadScript(`${base}firebase-app-compat.js`).then(() => loadScript(`${base}firebase-database-compat.js`)), timeout])
      .then(() => { NET = firebaseNet(); NET.onConnected(setConn); return true; })
      .catch(() => { netPromise = null; return false; });
  }
  return netPromise;
}
export function netError(e) {
  console.warn(e);
  const m = String((e && (e.code || e.message)) || e);
  if (/permission/i.test(m)) return 'データベースに書きこめませんでした';
  return '通信できませんでした。電波のよい所でもう一度ためしてね';
}

/** path の下を child の大きい順（desc=false なら小さい順）に n 件 */
export async function top(path, child, n = 50, desc = true) {
  if (!(await ensureNet())) return [];
  const v = (await NET.get(path)) || {};
  const out = Object.entries(v).filter(([, x]) => x && typeof x === 'object').map(([id, x]) => ({ id, ...x }));
  out.sort((a, b) => (desc ? (b[child] || 0) - (a[child] || 0) : (a[child] || 0) - (b[child] || 0)));
  return out.slice(0, n);
}

/** 文字列から短いキー（Firebase のキーに使える） */
export function hashKey(s) {
  let h1 = 0x811c9dc5; let h2 = 0x01000193;
  for (const ch of String(s)) { const c = ch.codePointAt(0); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 + c, 2246822519); }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}
