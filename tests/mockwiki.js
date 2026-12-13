// テスト用：Wikipedia API のかわりに小さな記事グラフで答える（本番では使わない）
const G = {
  '日本': ['東京都', '富士山', '寿司', 'アメリカ合衆国'],
  '富士山': ['静岡県', '山梨県', '日本'],
  '静岡県': ['お茶', '日本', '富士山'],
  '山梨県': ['富士山'],
  '緑茶': ['静岡県'],
  '寿司': ['魚', '日本', '米'],
  '米': ['寿司'],
  '魚': ['サメ', '寿司'],
  'サメ': ['魚', 'クジラ'],
  'クジラ': ['サメ'],
  '東京都': ['日本', '東京タワー'],
  '東京タワー': ['東京都'],
  'アメリカ合衆国': ['日本', 'ハンバーガー'],
  'ハンバーガー': ['アメリカ合衆国', 'パン'],
  'パン': ['小麦', 'ハンバーガー'],
  '小麦': ['パン'],
};
const REDIRECT = { 'お茶': '緑茶', 'シャーク': 'サメ' };
const resolveT = (t) => REDIRECT[t] || t;
const exists = (t) => !!G[resolveT(t)];

function html(t) {
  const a = (x) => `<a href="/wiki/${encodeURIComponent(x)}" title="${x}">${x}</a>`;
  const links = G[t];
  return `<div class="mw-parser-output"><p><b>${t}</b>（テスト記事）は、${links.slice(0, -1).map(a).join('、')}と関係がある。</p>
  <p>画像：<a href="/wiki/%E3%83%95%E3%82%A1%E3%82%A4%E3%83%AB:X.jpg" class="mw-file-description"><img src="//upload.wikimedia.org/x.png" width="10" height="10"></a>
  まだない記事：<a href="/w/index.php?title=%E3%81%AA%E3%81%84&amp;action=edit&amp;redlink=1" class="new" title="ない (存在しないページ)">ない記事</a>
  外部：<a class="external text" href="https://example.com">example</a> <a href="#cite_note-1">[1]</a>
  カテゴリ：<a href="/wiki/Category:%E3%83%86%E3%82%B9%E3%83%88">Category:テスト</a></p>
  <div class="navbox"><p>ナビ：${a(links[links.length - 1])}</p></div>
  <script>window.HACKED=1</script><img src="x" onerror="window.HACKED=2"></div>`;
}

function handle(url) {
  const u = new URL(url);
  const q = Object.fromEntries(u.searchParams);
  const act = q.action;
  if (act === 'parse') {
    const raw = q.page;
    const t = resolveT(raw);
    if (!G[t]) return { error: { code: 'missingtitle', info: 'missing' } };
    const out = { title: t, pageid: 1 };
    if (t !== raw) out.redirects = [{ from: raw, to: t }];
    if (q.prop === 'links') out.links = G[t].map((x) => ({ ns: 0, title: x, exists: exists(x) }));
    else out.text = html(t);
    return { parse: out };
  }
  if (act === 'opensearch') {
    const s = q.search || '';
    return [s, Object.keys(G).filter((k) => k.includes(s)).slice(0, 8), [], []];
  }
  if (act === 'query') {
    if (q.list === 'random') return { query: { random: [{ title: '東京タワー' }, { title: 'クジラ' }] } };
    if (q.list === 'backlinks') {
      const goal = q.bltitle;
      const bl = Object.keys(G).filter((k) => G[k].some((x) => resolveT(x) === goal)).map((k) => ({ title: k, ns: 0 }));
      for (const [r, to] of Object.entries(REDIRECT)) if (to === goal) bl.push({ title: r, ns: 0, redirect: true, redirlinks: Object.keys(G).filter((k) => G[k].includes(r)).map((k) => ({ title: k })) });
      return { query: { backlinks: bl } };
    }
    const t = resolveT(q.titles);
    if (!G[t]) return { query: { pages: [{ title: q.titles, missing: true, ns: 0 }] } };
    if ((q.prop || '').includes('extracts')) return { query: { pages: [{ title: t, ns: 0, extract: `${t}はテスト用の記事です。` }] } };
    return { query: { pages: [{ title: t, ns: 0, pageid: 1 }] } };
  }
  return { error: { code: 'unknown' } };
}
module.exports = { handle, G };
