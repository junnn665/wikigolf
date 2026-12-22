// 比較用（案2）：ホームの空撮を本物の3D（WebGL・three.js）で描く
// 地形の起伏・フェアウェイの刈り目・グリーン・バンカー・池・木（影つき）・旗。ドローンのようにゆっくり回る
import * as THREE from '../lib/three.module.min.js';

// 0〜1 のなめらかなノイズ
function noise2(x, y) {
  const h = (i, j) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
  const xi = Math.floor(x); const yi = Math.floor(y);
  const xf = x - xi; const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf); const v = yf * yf * (3 - 2 * yf);
  const a = h(xi, yi); const b = h(xi + 1, yi); const c = h(xi, yi + 1); const d = h(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x, y) => noise2(x, y) * 0.5 + noise2(x * 2.1, y * 2.1) * 0.25 + noise2(x * 4.3, y * 4.3) * 0.125;

// フェアウェイの道すじ（ティー → グリーン）
const P0 = new THREE.Vector2(-70, 105); const P1 = new THREE.Vector2(-20, 10); const P2 = new THREE.Vector2(58, -52);
const bez = (t) => new THREE.Vector2(
  (1 - t) ** 2 * P0.x + 2 * (1 - t) * t * P1.x + t * t * P2.x,
  (1 - t) ** 2 * P0.y + 2 * (1 - t) * t * P1.y + t * t * P2.y,
);
const SAMPLES = Array.from({ length: 80 }, (_, i) => bez(i / 79));
function fairwayDist(x, z) {
  let best = 1e9; let bt = 0;
  SAMPLES.forEach((p, i) => { const d = (p.x - x) ** 2 + (p.y - z) ** 2; if (d < best) { best = d; bt = i / 79; } });
  return { d: Math.sqrt(best), t: bt };
}
const GREEN = { x: 62, z: -56, r: 19 };
const BUNKERS = [{ x: -10, z: 24, r: 9, sx: 1.6 }, { x: 86, z: -42, r: 6, sx: 1.3 }, { x: 44, z: -76, r: 5, sx: 1.5 }];
const WATER = { x: 100, z: 18, rx: 34, rz: 20 };

function heightAt(x, z) {
  let h = (fbm(x * 0.012 + 3, z * 0.012 + 7) - 0.45) * 26;
  const fw = fairwayDist(x, z).d;
  const gd = Math.hypot(x - GREEN.x, z - GREEN.z);
  // フェアウェイとグリーンはならす
  const flat = Math.max(smooth(40, 14, fw), smooth(34, 18, gd));
  h = h * (1 - flat * 0.75);
  for (const b of BUNKERS) { const d = Math.hypot((x - b.x) / b.sx, z - b.z); if (d < b.r) h -= (1 - d / b.r) * 1.6; }
  const wd = Math.hypot((x - WATER.x) / WATER.rx, (z - WATER.z) / WATER.rz);
  if (wd < 1.25) h = Math.min(h, -2.2 + wd * 2.2 - (1.25 - wd) * 3);
  return h;
}
function smooth(a, b, v) { const t = Math.min(1, Math.max(0, (a - v) / (a - b))); return t * t * (3 - 2 * t); }

// 地面の色を、細かい絵として描く（1単位 = 約3.3ピクセル）
function paintGround() {
  const W = 1400; const H = 1000; const S = W / 420;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const X = (x) => (x + 210) * S; const Z = (z) => (z + 150) * S;
  // ラフ：まだらに
  g.fillStyle = '#1e4b2d'; g.fillRect(0, 0, W, H);
  let k = 3; const rnd = () => { k = (k * 16807) % 2147483647; return k / 2147483647; };
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * W; const y = rnd() * H; const r = 6 + rnd() * 40;
    g.fillStyle = rnd() < 0.5 ? 'rgba(48,96,52,.18)' : 'rgba(10,36,20,.2)';
    g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  }
  const stripes = (w, a, b, ang) => {
    const p = document.createElement('canvas'); p.width = w * 2; p.height = 8;
    const q = p.getContext('2d'); q.fillStyle = a; q.fillRect(0, 0, w, 8); q.fillStyle = b; q.fillRect(w, 0, w, 8);
    const pat = g.createPattern(p, 'repeat'); pat.setTransform(new DOMMatrix().rotate(ang)); return pat;
  };
  const path = () => { g.beginPath(); g.moveTo(X(P0.x), Z(P0.y)); g.quadraticCurveTo(X(P1.x), Z(P1.y), X(P2.x), Z(P2.y)); };
  g.lineCap = 'round';
  // ファーストカット → フェアウェイ（刈り目のしま）
  path(); g.strokeStyle = '#2a6339'; g.lineWidth = 34 * S; g.stroke();
  path(); g.strokeStyle = stripes(22, '#3d8749', '#33783f', 38); g.lineWidth = 27 * S; g.stroke();
  // ティー
  g.save(); g.translate(X(-72), Z(110)); g.rotate(-0.9); g.fillStyle = '#48955a'; g.fillRect(-14, -26, 28, 52); g.restore();
  // グリーン
  g.fillStyle = '#2f6c3e'; g.beginPath(); g.arc(X(GREEN.x), Z(GREEN.z), (GREEN.r + 3.5) * S, 0, 7); g.fill();
  g.fillStyle = stripes(12, '#4fa25b', '#46954f', -60); g.beginPath(); g.arc(X(GREEN.x), Z(GREEN.z), GREEN.r * S, 0, 7); g.fill();
  // バンカー（砂のつぶつぶ）
  for (const b of BUNKERS) {
    g.save(); g.translate(X(b.x), Z(b.z)); g.scale(b.sx, 1);
    g.fillStyle = '#2f6c3e'; g.beginPath(); g.arc(0, 0, (b.r + 1.4) * S, 0, 7); g.fill();
    const gr = g.createRadialGradient(-b.r, -b.r, 2, 0, 0, b.r * S); gr.addColorStop(0, '#eee0b4'); gr.addColorStop(1, '#c9b27a');
    g.fillStyle = gr; g.beginPath(); g.arc(0, 0, b.r * S, 0, 7); g.fill();
    g.restore();
  }
  // 池の底
  g.save(); g.translate(X(WATER.x), Z(WATER.z)); g.scale(WATER.rx, WATER.rz);
  g.fillStyle = '#26402a'; g.beginPath(); g.arc(0, 0, 1.12 * S, 0, 7); g.fill(); g.restore();
  // 細かいざらつき
  const img = g.getImageData(0, 0, W, H); const d = img.data;
  for (let i = 0; i < d.length; i += 4) { const n = (rnd() - 0.5) * 18; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(img, 0, 0);
  return cv;
}

export function mount(box) {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.9;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'sc-3d';
  box.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0c2f20');
  scene.fog = new THREE.Fog('#123826', 170, 360);

  // 地形（頂点の色で、ラフ・フェアウェイ・グリーン・バンカー・池のふちを塗る）
  const geo = new THREE.PlaneGeometry(420, 300, 210, 150);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();
  const c = new THREE.Color();
  const tex = new THREE.CanvasTexture(paintGround());
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0 }));
  ground.receiveShadow = true;
  scene.add(ground);

  // 池
  const water = new THREE.Mesh(
    new THREE.CircleGeometry(1, 48).scale(WATER.rx * 1.1, WATER.rz * 1.1, 1),
    new THREE.MeshStandardMaterial({ color: '#1c5a72', roughness: 0.12, metalness: 0.2, transparent: true, opacity: 0.92 }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(WATER.x, -0.9, WATER.z);
  water.receiveShadow = true;
  scene.add(water);

  // 木（葉のかたまり＋幹）。フェアウェイ・グリーン・池からはなれたところに
  const trees = [];
  let k = 1;
  const rnd = () => { k = (k * 16807) % 2147483647; return k / 2147483647; };
  while (trees.length < 260) {
    const x = -200 + rnd() * 400; const z = -145 + rnd() * 290;
    if (fairwayDist(x, z).d < 28 || Math.hypot(x - GREEN.x, z - GREEN.z) < 34) continue;
    if (Math.hypot((x - WATER.x) / WATER.rx, (z - WATER.z) / WATER.rz) < 1.35) continue;
    if (fbm(x * 0.02 + 11, z * 0.02) < 0.42) continue; // 林のかたまり
    trees.push({ x, z, s: 3.5 + rnd() * 3.5, h: rnd() });
  }
  const canopyGeo = new THREE.IcosahedronGeometry(1, 1);
  const canopy = new THREE.InstancedMesh(canopyGeo, new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true }), trees.length * 2);
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 0.35, 1, 6), new THREE.MeshStandardMaterial({ color: '#4a3a28', roughness: 1 }), trees.length);
  canopy.castShadow = true; trunk.castShadow = true; canopy.receiveShadow = true;
  const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const sc = new THREE.Vector3(); const p = new THREE.Vector3();
  const leafA = new THREE.Color('#1f5a32'); const leafB = new THREE.Color('#2f7440');
  trees.forEach((t, i) => {
    const y = heightAt(t.x, t.z);
    p.set(t.x, y + t.s * 0.6, t.z); sc.set(0.5, t.s * 1.2, 0.5); m.compose(p, q, sc); trunk.setMatrixAt(i, m);
    p.set(t.x, y + t.s * 1.5, t.z); sc.set(t.s, t.s * 1.1, t.s); m.compose(p, q, sc); canopy.setMatrixAt(i * 2, m);
    canopy.setColorAt(i * 2, c.copy(leafA).lerp(leafB, t.h));
    p.set(t.x - t.s * 0.4, y + t.s * 2.1, t.z + t.s * 0.3); sc.set(t.s * 0.7, t.s * 0.7, t.s * 0.7); m.compose(p, q, sc); canopy.setMatrixAt(i * 2 + 1, m);
    canopy.setColorAt(i * 2 + 1, c.copy(leafB).lerp(leafA, t.h * 0.5).multiplyScalar(1.12));
  });
  scene.add(canopy, trunk);

  // カップと旗
  const gy = heightAt(GREEN.x + 4, GREEN.z - 2);
  const hole = new THREE.Mesh(new THREE.CircleGeometry(0.7, 20), new THREE.MeshBasicMaterial({ color: '#050f09' }));
  hole.rotation.x = -Math.PI / 2; hole.position.set(GREEN.x + 4, gy + 0.05, GREEN.z - 2);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 14, 8), new THREE.MeshStandardMaterial({ color: '#f3efe2', roughness: 0.4 }));
  pole.position.set(GREEN.x + 4, gy + 7, GREEN.z - 2); pole.castShadow = true;
  const pin = getComputedStyle(document.body).getPropertyValue('--pin').trim() || '#d8b34a';
  const flagGeo = new THREE.PlaneGeometry(6, 3.8, 12, 4);
  flagGeo.translate(3, 0, 0);
  const flag = new THREE.Mesh(flagGeo, new THREE.MeshStandardMaterial({ color: pin, side: THREE.DoubleSide, roughness: 0.7 }));
  flag.position.set(GREEN.x + 4.15, gy + 12, GREEN.z - 2); flag.castShadow = true;
  const flagBase = flagGeo.attributes.position.array.slice();
  scene.add(hole, pole, flag);

  // ルートの点線
  const routePts = Array.from({ length: 60 }, (_, i) => { const v = bez(i / 59); const t2 = i / 59; const x = v.x + (GREEN.x + 4 - P2.x) * t2; const z = v.y + (GREEN.z - 2 - P2.y) * t2; return new THREE.Vector3(x, heightAt(x, z) + 0.5, z); });
  const route = new THREE.Line(new THREE.BufferGeometry().setFromPoints(routePts), new THREE.LineDashedMaterial({ color: '#d8b34a', dashSize: 2.2, gapSize: 2.6 }));
  route.computeLineDistances();
  scene.add(route);

  // 光：やわらかい空の光＋午後の太陽（影つき）
  scene.add(new THREE.HemisphereLight('#cfe8ff', '#1b3a22', 0.75));
  const sun = new THREE.DirectionalLight('#fff0d2', 2.4);
  sun.position.set(-130, 170, 90);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -220, right: 220, top: 170, bottom: -170, near: 10, far: 500 });
  sun.shadow.bias = -0.0006;
  scene.add(sun);

  // カメラ：ドローンのように、グリーンを中心にゆっくり回る
  const cam = new THREE.PerspectiveCamera(34, 1, 1, 900);
  const target = new THREE.Vector3(42, 0, -24);
  const place = (tt) => {
    const a = -0.55 + Math.sin(tt * 0.05) * 0.18;
    cam.position.set(target.x + Math.sin(a) * 120, 92 + Math.sin(tt * 0.07) * 5, target.z + Math.cos(a) * 120);
    cam.lookAt(target);
  };

  const resize = () => {
    const w = box.clientWidth || 390; const h = box.clientHeight || 260;
    renderer.setSize(w, h, false);
    cam.aspect = w / h;
    cam.fov = w / h < 1.4 ? 40 : 34;
    cam.updateProjectionMatrix();
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(box);

  let raf = 0;
  const t0 = performance.now();
  const frame = () => {
    const tt = (performance.now() - t0) / 1000;
    place(calm ? 0 : tt);
    // 旗をはためかせる
    const a = flagGeo.attributes.position;
    for (let i = 0; i < a.count; i++) {
      const x = flagBase[i * 3];
      a.setZ(i, flagBase[i * 3 + 2] + Math.sin(x * 0.9 - tt * 5) * 0.35 * (x / 6));
    }
    a.needsUpdate = true;
    route.material.dashOffset = calm ? 0 : -tt * 2;
    renderer.render(scene, cam);
    if (!calm) raf = requestAnimationFrame(loop);
  };
  // 画面に出ていないあいだは止める
  const loop = () => { if (document.hidden || !box.offsetParent) { raf = requestAnimationFrame(loop); return; } frame(); };
  frame();
  return () => { cancelAnimationFrame(raf); ro.disconnect(); renderer.dispose(); };
}
