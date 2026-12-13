// Wikipedia（日本語版）とのやりとり
// ブラウザから直接 API を呼ぶ（origin=* で CORS 可）。記事の本文 HTML を取ってきて、
// 「たどってよい青いリンク」だけを残し、それ以外のリンクはただの文字にする。

export const WIKI_HOST = 'https://ja.wikipedia.org';
const API = `${WIKI_HOST}/w/api.php`;

// 記事以外（名前空間つき）のページ。リンク先がこれで始まっていたら飛べない
const NS_PREFIX = /^(ファイル|画像|File|Image|Category|カテゴリ|Help|Wikipedia|WP|Portal|ポータル|Template|Special|特別|Module|ノート|利用者|User|Talk|プロジェクト|Project|MediaWiki|Draft|TimedText|Media|メディア)(‐ノート|-ノート|‐会話|\stalk)?:/i;
const INTERWIKI = /^(wikt|wiktionary|commons|meta|species|wikidata|en|zh|ko|de|fr):/i;

/** タイトルの表記をそろえる（_ → 空白、先頭の英字は大文字） */
export function norm(t) {
  let s = String(t || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  if (s) s = s[0].toUpperCase() + s.slice(1);
  return s;
}

export const wikiUrl = (title) => `${WIKI_HOST}/wiki/${encodeURIComponent(String(title).replace(/ /g, '_'))}`;

async function api(params, { tries = 3 } = {}) {
  const q = new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params });
  let last = null;
  for (let i = 0; i < tries; i++) {
    try {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = setTimeout(() => ctl && ctl.abort(), 15000);
      const r = await fetch(`${API}?${q}`, ctl ? { signal: ctl.signal } : {});
      clearTimeout(timer);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      last = e;
      await new Promise((ok) => setTimeout(ok, 400 * (i + 1)));
    }
  }
  throw last || new Error('network');
}

/** リンクのhrefから記事タイトルを取り出す。飛べないリンクなら null */
export function linkTitle(a) {
  const href = a.getAttribute('href') || '';
  if (a.classList.contains('new') || a.classList.contains('external') || a.classList.contains('extiw')) return null;
  if (!href.startsWith('/wiki/') && !href.startsWith('./')) return null;
  let path = href.startsWith('./') ? href.slice(2) : href.slice(6);
  path = path.split('#')[0].split('?')[0];
  if (!path) return null;
  let t;
  try { t = decodeURIComponent(path); } catch { return null; }
  t = norm(t);
  if (!t || NS_PREFIX.test(t) || INTERWIKI.test(t)) return null;
  return t;
}

const cache = new Map();

/**
 * 記事を取ってくる
 * @returns {Promise<{title:string, html:string, links:string[], from?:string}>}
 *   html … 加工ずみの本文。飛べるリンクは <a class="wg-a" data-t="タイトル">
 *   links … 飛べるリンク先（重複なし）
 */
export async function getPage(title, { strict = false } = {}) {
  const key = `${strict ? 1 : 0}|${norm(title)}`;
  if (cache.has(key)) return cache.get(key);
  const p = (async () => {
    const j = await api({ action: 'parse', page: norm(title), redirects: '1', prop: 'text', disableeditsection: '1', disablelimitreport: '1', disabletoc: '1' });
    if (j.error) {
      const e = new Error(j.error.code === 'missingtitle' ? 'missing' : (j.error.info || 'error'));
      e.code = j.error.code;
      throw e;
    }
    const parse = j.parse || {};
    const out = cleanHtml(parse.text || '', { strict });
    const redirectedFrom = parse.redirects && parse.redirects[0] ? norm(parse.redirects[0].from) : null;
    return { title: norm(parse.title || title), html: out.html, links: out.links, from: redirectedFrom };
  })();
  cache.set(key, p);
  p.catch(() => cache.delete(key));
  if (cache.size > 120) cache.delete(cache.keys().next().value);
  return p;
}

/** 本文 HTML を安全・遊べる形にする */
export function cleanHtml(html, { strict = false } = {}) {
  const doc = new DOMParser().parseFromString(`<div id="wg-root">${html}</div>`, 'text/html');
  const root = doc.getElementById('wg-root');
  // 動くもの・いらないもの
  root.querySelectorAll('script, noscript, iframe, object, embed, form, input, button, link[rel="stylesheet"], .mw-editsection, .mw-empty-elt, .noprint.portal, .metadata.plainlinks.ambox, #toc, .toc').forEach((n) => n.remove());
  if (strict) {
    // きびしいルール：ナビゲーション用の箱（ナビボックス）・ポータルの案内は使えない
    root.querySelectorAll('.navbox, .navbox-styles, .vertical-navbox, .sistersitebox, .portal, .noprint').forEach((n) => n.remove());
  }
  // イベント属性を消す（念のため）
  root.querySelectorAll('*').forEach((el) => {
    for (const at of [...el.attributes]) {
      const n = at.name.toLowerCase();
      if (n.startsWith('on') || (n === 'href' && /^\s*javascript:/i.test(at.value)) || n === 'srcdoc') el.removeAttribute(at.name);
    }
  });
  // 画像はプロトコル省略を https に
  root.querySelectorAll('img').forEach((img) => {
    for (const k of ['src', 'srcset']) {
      const v = img.getAttribute(k);
      if (v) img.setAttribute(k, v.replace(/(^|\s|,)\/\//g, '$1https://'));
    }
    img.setAttribute('loading', 'lazy');
    img.removeAttribute('width'); img.removeAttribute('height');
  });
  const links = new Set();
  root.querySelectorAll('a').forEach((a) => {
    const href = a.getAttribute('href') || '';
    if (href.startsWith('#')) { a.classList.add('wg-anchor'); return; }
    const t = linkTitle(a);
    if (t) {
      a.className = 'wg-a';
      a.setAttribute('data-t', t);
      a.removeAttribute('href');
      a.setAttribute('role', 'link');
      a.setAttribute('tabindex', '0');
      links.add(t);
    } else {
      // 飛べないリンクはただの文字に
      const span = doc.createElement('span');
      span.className = a.classList.contains('new') ? 'wg-red' : 'wg-no';
      while (a.firstChild) span.appendChild(a.firstChild);
      a.replaceWith(span);
    }
  });
  return { html: root.innerHTML, links: [...links] };
}

/** 記事があるか確かめて、正式なタイトル（転送先）を返す。なければ null（#2 曖昧さ回避ページも見分ける） */
export async function resolve(title, { allowDisambig = true } = {}) {
  const j = await api({ action: 'query', titles: norm(title), redirects: '1', prop: 'pageprops', ppprop: 'disambiguation' });
  const pg = j.query && j.query.pages && j.query.pages[0];
  if (!pg || pg.missing || pg.invalid || pg.ns !== 0) return null;
  if (!allowDisambig && pg.pageprops && 'disambiguation' in pg.pageprops) return null;
  return norm(pg.title);
}

/** 入力中の言葉の候補 */
export async function suggest(text) {
  if (!String(text || '').trim()) return [];
  const j = await api({ action: 'opensearch', search: text, limit: '8', namespace: '0', redirects: 'resolve' }, { tries: 1 });
  return Array.isArray(j) && Array.isArray(j[1]) ? j[1].map(norm) : [];
}

/** ランダムな記事タイトル（n件） */
export async function randomTitles(n = 2) {
  const j = await api({ action: 'query', list: 'random', rnnamespace: '0', rnlimit: String(n), rnfilterredir: 'nonredirects' });
  return ((j.query && j.query.random) || []).map((r) => norm(r.title));
}

/** 記事の最初の2文（ゴールのヒント） */
export async function summary(title) {
  try {
    const j = await api({ action: 'query', prop: 'extracts|pageimages', exintro: '1', explaintext: '1', exsentences: '2', piprop: 'thumbnail', pithumbsize: '240', titles: norm(title), redirects: '1' }, { tries: 2 });
    const pg = j.query && j.query.pages && j.query.pages[0];
    if (!pg) return null;
    return { text: pg.extract || '', thumb: pg.thumbnail && pg.thumbnail.source };
  } catch { return null; }
}

/** title にリンクしている記事（COM が使う）。転送ページ経由のリンクもふくむ */
export async function backlinks(title, max = 1500) {
  const out = new Set();
  const aliases = new Set([norm(title)]);
  let cont = {};
  for (let i = 0; i < Math.ceil(max / 500); i++) {
    const j = await api({ action: 'query', list: 'backlinks', bltitle: norm(title), blnamespace: '0', bllimit: '500', blredirect: '1', ...cont });
    for (const b of (j.query && j.query.backlinks) || []) {
      if (b.redirect) aliases.add(norm(b.title));
      else out.add(norm(b.title));
      for (const r of b.redirlinks || []) out.add(norm(r.title));
    }
    if (!j.continue) break;
    cont = j.continue;
  }
  return { set: out, aliases };
}

/** 記事内のリンク一覧だけ（本文を取らないぶん軽い） */
const linkCache = new Map();
export function linksOf(title) {
  const k = norm(title);
  if (linkCache.has(k)) return linkCache.get(k);
  const p = api({ action: 'parse', page: k, redirects: '1', prop: 'links' }).then((j) => {
    if (j.error) return [];
    return ((j.parse && j.parse.links) || []).filter((l) => l.ns === 0 && l.exists).map((l) => norm(l.title));
  });
  linkCache.set(k, p);
  p.catch(() => linkCache.delete(k));
  if (linkCache.size > 400) linkCache.delete(linkCache.keys().next().value);
  return p;
}

const blCache = new Map();
/** backlinks のキャッシュつき版 */
export function backlinksCached(title, max = 2500) {
  const k = `${norm(title)}|${max}`;
  if (!blCache.has(k)) { const p = backlinks(title, max); blCache.set(k, p); p.catch(() => blCache.delete(k)); }
  return blCache.get(k);
}
