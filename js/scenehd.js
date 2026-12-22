// 比較用（案3）：いまの空撮の絵を描きこむ（光・芝の段差・バンカーのレーキ跡・池の映りこみ・木を増やして輪郭をゆらす）
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
};

// フェアウェイの中心線（index.html の path と同じ）
function fairwayPts() {
  const segs = [[[150, 300], [175, 235], [205, 190], [262, 150]], [[262, 150], [319, 110], [330, 108], [345, 100]]];
  const pts = [];
  for (const [a, b, c, d] of segs) {
    for (let i = 0; i <= 30; i++) {
      const t = i / 30; const u = 1 - t;
      pts.push([u ** 3 * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t ** 3 * d[0], u ** 3 * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t ** 3 * d[1]]);
    }
  }
  return pts;
}

export function apply(svg) {
  const defs = svg.querySelector('defs');
  defs.insertAdjacentHTML('beforeend', `
    <linearGradient id="hd-sun" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff2cf" stop-opacity=".32"/><stop offset=".45" stop-color="#fff2cf" stop-opacity="0"/><stop offset="1" stop-color="#001208" stop-opacity=".45"/></linearGradient>
    <radialGradient id="hd-green" cx=".38" cy=".35" r=".75"><stop offset="0" stop-color="#bff0c8" stop-opacity=".28"/><stop offset=".6" stop-color="#bff0c8" stop-opacity="0"/><stop offset="1" stop-color="#062414" stop-opacity=".35"/></radialGradient>
    <radialGradient id="hd-tree" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#4b9a62"/><stop offset=".45" stop-color="#22603b"/><stop offset="1" stop-color="#0f3a22"/></radialGradient>
    <radialGradient id="hd-tree2" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#4f8a4a"/><stop offset=".5" stop-color="#28603a"/><stop offset="1" stop-color="#173f22"/></radialGradient>
    <radialGradient id="hd-pine" cx=".4" cy=".35" r=".8"><stop offset="0" stop-color="#2f7351"/><stop offset="1" stop-color="#0a2a1b"/></radialGradient>
    <pattern id="hd-rake" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(-18)"><rect width="5" height="1.1" fill="#9c8450" opacity=".55"/></pattern>
    <filter id="hd-leaf" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency=".09" numOctaves="2" seed="5"/><feDisplacementMap in="SourceGraphic" scale="7" xChannelSelector="R" yChannelSelector="G"/></filter>
    <filter id="hd-blur2"><feGaussianBlur stdDeviation="2.2"/></filter>
    <filter id="hd-blur5"><feGaussianBlur stdDeviation="6"/></filter>
    <filter id="hd-edge" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency=".06" numOctaves="2" seed="9"/><feDisplacementMap in="SourceGraphic" scale="4" xChannelSelector="R" yChannelSelector="G"/></filter>
  `);

  const fw = svg.querySelector('path[stroke="url(#sc-mow)"]');
  const d = fw.getAttribute('d');
  // ファーストカット（フェアウェイのまわりの少し長い芝）
  fw.before(el('path', { d, fill: 'none', stroke: '#245e3b', 'stroke-width': 76, 'stroke-linecap': 'round', filter: 'url(#hd-edge)' }));
  // 刈り目のしまに、ゆるい光のむら
  fw.after(el('path', { d, fill: 'none', stroke: '#c9f0c4', 'stroke-width': 62, 'stroke-linecap': 'round', opacity: '.07', 'stroke-dasharray': '40 60' }));
  // ティーグラウンド
  fw.after(el('rect', { x: 156, y: 236, width: 26, height: 12, rx: 2, fill: '#3e9c62', transform: 'rotate(-58 169 242)', stroke: '#1d5233', 'stroke-width': 1 }));

  // グリーン：ふちの段差と、なだらかな傾き
  const g = svg.querySelector('ellipse[fill="url(#sc-mow2)"]');
  g.after(el('ellipse', { cx: 303, cy: 120, rx: 50, ry: 28, fill: 'url(#hd-green)' }));
  g.after(el('ellipse', { cx: 303, cy: 121, rx: 50, ry: 28, fill: 'none', stroke: '#0f3a22', 'stroke-width': 1.4, opacity: '.6' }));

  // バンカー：レーキ跡と、内側の影
  svg.querySelectorAll('ellipse[fill="url(#sc-sand)"]').forEach((b) => {
    const a = { cx: b.getAttribute('cx'), cy: b.getAttribute('cy'), rx: b.getAttribute('rx'), ry: b.getAttribute('ry') };
    b.setAttribute('filter', 'url(#hd-edge)');
    b.after(el('ellipse', { ...a, fill: 'url(#hd-rake)', opacity: '.6' }));
    b.after(el('ellipse', { ...a, cy: +a.cy + 1.5, fill: 'none', stroke: '#7d6a3e', 'stroke-width': 2, opacity: '.35', filter: 'url(#hd-blur2)' }));
  });

  // 池：岸の明るいふち・まわりの木の映りこみ・光のすじ
  const wg = svg.querySelector('path[fill="url(#sc-water)"]');
  const wd = wg.getAttribute('d');
  wg.before(el('path', { d: wd, fill: 'none', stroke: '#3b7a48', 'stroke-width': 5, opacity: '.8', filter: 'url(#hd-edge)' }));
  const refl = el('g', { opacity: '.45', filter: 'url(#hd-blur2)' });
  el('ellipse', { cx: 432, cy: 206, rx: 14, ry: 8, fill: '#0b2a1d' }, refl);
  el('ellipse', { cx: 372, cy: 202, rx: 12, ry: 6, fill: '#0b2a1d' }, refl);
  wg.after(refl);
  wg.after(el('path', { d: 'M366 206 C380 200 404 198 420 202', fill: 'none', stroke: '#eaf7fb', 'stroke-width': 2, opacity: '.35', 'stroke-linecap': 'round', filter: 'url(#hd-blur2)' }));

  // 木：数を増やし、種類（広葉樹・明るい広葉樹・松）と大きさをばらす。輪郭は葉っぽくゆらす
  const old = svg.querySelector('.sc-trees');
  const trees = el('g', { class: 'sc-trees' });
  const shadows = el('g', { filter: 'url(#hd-blur2)', opacity: '.6' }, trees);
  const crowns = el('g', { filter: 'url(#hd-leaf)' }, trees);
  const pts = fairwayPts();
  const away = (x, y) => {
    if (pts.some(([px, py]) => (px - x) ** 2 + (py - y) ** 2 < 46 ** 2)) return false;
    if (((x - 303) / 70) ** 2 + ((y - 120) / 44) ** 2 < 1) return false;
    if (((x - 384) / 62) ** 2 + ((y - 176) / 36) ** 2 < 1) return false;
    if (((x - 364) / 26) ** 2 + ((y - 142) / 16) ** 2 < 1) return false;
    return true;
  };
  let k = 7;
  const rnd = () => { k = (k * 16807) % 2147483647; return k / 2147483647; };
  const list = [];
  for (let n = 0; n < 900 && list.length < 120; n++) {
    const x = -10 + rnd() * 490; const y = -10 + rnd() * 280;
    // 林のかたまりになるように
    const dense = Math.sin(x * 0.021 + 1.3) * Math.cos(y * 0.027 - 0.4) + Math.sin(x * 0.05 + y * 0.03) * 0.4;
    if (dense < 0.05 || !away(x, y)) continue;
    if (list.some((t) => (t.x - x) ** 2 + (t.y - y) ** 2 < 70)) continue;
    list.push({ x, y, r: 6 + rnd() * 10, kind: rnd() < 0.18 ? 'pine' : rnd() < 0.35 ? 'b' : 'a' });
  }
  list.sort((a, b) => a.y - b.y);
  for (const t of list) {
    el('ellipse', { cx: t.x + t.r * 0.7, cy: t.y + t.r * 0.55, rx: t.r * 1.15, ry: t.r * 0.7, fill: '#03110a' }, shadows);
    if (t.kind === 'pine') {
      el('circle', { cx: t.x, cy: t.y, r: t.r * 0.8, fill: 'url(#hd-pine)' }, crowns);
      el('circle', { cx: t.x - t.r * 0.2, cy: t.y - t.r * 0.2, r: t.r * 0.35, fill: '#3e8a60', opacity: '.5' }, crowns);
    } else {
      el('circle', { cx: t.x, cy: t.y, r: t.r, fill: t.kind === 'b' ? 'url(#hd-tree2)' : 'url(#hd-tree)' }, crowns);
      el('circle', { cx: t.x - t.r * 0.35, cy: t.y - t.r * 0.35, r: t.r * 0.45, fill: t.kind === 'b' ? '#6e9f5e' : '#5aa86f', opacity: '.28' }, crowns);
    }
  }
  old.replaceWith(trees);

  // 午後の光（左上から）と、ふちの暗さ
  const grain = svg.querySelector('rect[filter="url(#sc-grain)"]');
  grain.before(el('rect', { width: 468, height: 260, fill: 'url(#hd-sun)', style: 'mix-blend-mode:soft-light' }));
  grain.before(el('rect', { width: 468, height: 260, fill: 'url(#hd-sun)', opacity: '.5' }));
}
