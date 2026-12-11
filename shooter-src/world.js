// Карта бази: статична геометрія (злита в кілька мешів заради FPS), колізії коробками,
// навігаційна сітка для наземних ворогів, вибухові об'єкти, точки підбору.
import { THREE, scene, clamp, rand, smooth, TAU, pick } from './core.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { T, withRepeat, fbm, N1, N2, N3 } from './tex.js';

export const boxes = [];        // {x0,y0,z0,x1,y1,z1, nd, dead, ex}
export const explosives = [];   // {meshes, box, alive, pos, big}
export const pickupSpots = [];  // {x,z}
export const M = {};
export const ARENA = 70.2;
const parts = new Map();
const CAST = new Set();
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();

/* ---------- будівельник статики ---------- */
function std(o) { return new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, vertexColors: true, ...o }); }
function prep(geo) {
  if (geo.index) geo = geo.toNonIndexed();
  for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(k)) geo.deleteAttribute(k);
  if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
  return geo;
}
function planarUV(geo, tile) {
  const p = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ax >= ay && ax >= az) { u = p.getZ(i); v = p.getY(i); } else if (ay >= az) { u = p.getX(i); v = p.getZ(i); } else { u = p.getX(i); v = p.getY(i); }
    uv.setXY(i, u / tile, v / tile);
  }
}
// додає геометрію в «кошик» матеріалу key; tile>0 — світові UV
export function add(key, geo, { pos = [0, 0, 0], ry = 0, rx = 0, rz = 0, sc = null, tile = 0, tint = 1, uvScale = null } = {}) {
  geo = prep(geo);
  if (uvScale) { const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * uvScale[0], uv.getY(i) * uvScale[1]); }
  _e.set(rx, ry, rz, 'YXZ'); _q.setFromEuler(_e); _p.set(pos[0], pos[1], pos[2]);
  if (sc) _s.set(sc[0], sc[1], sc[2]); else _s.set(1, 1, 1);
  geo.applyMatrix4(_m4.compose(_p, _q, _s));
  if (tile) planarUV(geo, tile);
  const n = geo.attributes.position.count, col = new Float32Array(n * 3);
  const t = Array.isArray(tint) ? tint : [tint, tint, tint];
  for (let i = 0; i < n; i++) { col[i * 3] = t[0]; col[i * 3 + 1] = t[1]; col[i * 3 + 2] = t[2]; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (!parts.has(key)) parts.set(key, []);
  parts.get(key).push(geo);
  return geo;
}
export function col(x0, y0, z0, x1, y1, z1, o = {}) {
  const b = { x0: Math.min(x0, x1), y0: Math.min(y0, y1), z0: Math.min(z0, z1), x1: Math.max(x0, x1), y1: Math.max(y0, y1), z1: Math.max(z0, z1), nd: !!o.nd, dead: false, ex: null, nav: o.nav !== false };
  boxes.push(b); return b;
}
// коробка з низом на висоті y
function box(key, w, h, d, x, y, z, o = {}) {
  const g = o.r ? new RoundedBoxGeometry(w, h, d, 2, o.r) : new THREE.BoxGeometry(w, h, d);
  add(key, g, { pos: [x, y + h / 2, z], ry: o.ry || 0, tile: o.tile ?? 2, tint: o.tint ?? 1 });
  if (o.col !== false) return col(x - w / 2, y, z - d / 2, x + w / 2, y + h, z + d / 2, o);
  return null;
}
const ao = [];
function aoBlob(x, z, w, d, ry = 0, k = 1) { ao.push([x, z, w, d, ry, k]); }

/* ---------- рельєф ---------- */
export function terrainH(x, z) {
  const d = Math.max(Math.abs(x), Math.abs(z)), k = smooth(84, 170, d);
  if (k <= 0) return 0;
  const n = fbm(N1, x / 1600 + 0.5, z / 1600 + 0.5, 16, 5);
  return k * (6 + 34 * (n - 0.45)) + Math.max(0, d - 280) * 0.06;
}

/* ---------- об'єкти ---------- */
function wallRun(key, axis, a0, a1, c, t, H, openings = [], o = {}) {
  // стіна вздовж осі axis ('x' або 'z') від a0 до a1, на координаті c, товщина t, висота H
  // openings: [{a, w, y0, y1}] — центр і ширина прорізу
  const ops = openings.slice().sort((p, q) => p.a - q.a);
  let cur = a0;
  const seg = (s0, s1, y0, y1) => {
    if (s1 - s0 < 0.02 || y1 - y0 < 0.02) return;
    const L = s1 - s0, m = (s0 + s1) / 2;
    if (axis === 'x') box(key, L, y1 - y0, t, m, y0, c, { tile: o.tile ?? 3, tint: o.tint ?? 1 });
    else box(key, t, y1 - y0, L, c, y0, m, { tile: o.tile ?? 3, tint: o.tint ?? 1 });
  };
  for (const op of ops) {
    const s0 = op.a - op.w / 2, s1 = op.a + op.w / 2;
    seg(cur, s0, 0, H);
    seg(s0, s1, 0, op.y0);
    seg(s0, s1, op.y1, H);
    cur = s1;
  }
  seg(cur, a1, 0, H);
}
function house(cx, cz, w, d, H, door, { roof = true, ruined = false, stairs = false, tint = 1 } = {}) {
  const t = 0.32, x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2;
  const win = a => ({ a, w: 1.1, y0: 1.05, y1: 2.0 });
  const dr = a => ({ a, w: 1.7, y0: 0, y1: 2.25 });
  const sides = {
    n: [x0, x1, z0, 'x'], s: [x0, x1, z1, 'x'], w: [z0, z1, x0, 'z'], e: [z0, z1, x1, 'z']
  };
  for (const k of ['n', 's', 'w', 'e']) {
    const [a0, a1, c, ax] = sides[k];
    const mid = (a0 + a1) / 2, ops = [];
    if (k === door) ops.push(dr(mid + (a1 - a0) * 0.12)); else if (a1 - a0 > 5.5) { ops.push(win(mid - (a1 - a0) * 0.22), win(mid + (a1 - a0) * 0.22)); } else ops.push(win(mid));
    const h = ruined && (k === 'e' || k === 's') ? H * rand(0.45, 0.7) : H;
    wallRun('plaster', ax, ax === 'x' ? a0 - t / 2 : a0 + t / 2, ax === 'x' ? a1 + t / 2 : a1 - t / 2, c, t, h, ops.filter(op => op.y0 < h - 0.3), { tint });
  }
  if (roof && !ruined) {
    box('plaster', w + 0.3, 0.24, d + 0.3, cx, H, cz, { tile: 3, tint: tint * 0.95 });
    for (const [px, pz, pw, pd] of [[cx, z0, w + 0.3, 0.2], [cx, z1, w + 0.3, 0.2], [x0, cz, 0.2, d + 0.3], [x1, cz, 0.2, d + 0.3]]) box('plaster', pw, 0.55, pd, px, H + 0.24, pz, { tile: 3, tint });
    // дерев'яні балки, що виступають
    for (let i = 0; i < Math.floor(w / 1.2); i++) add('wood', new THREE.CylinderGeometry(0.07, 0.07, 0.5, 6), { pos: [x0 + 0.6 + i * 1.2, H - 0.12, z0 - 0.15], rx: Math.PI / 2, tile: 0 });
  }
  if (ruined) { for (let i = 0; i < 5; i++) { const s = rand(0.3, 0.7); add('plaster', new THREE.DodecahedronGeometry(s, 0), { pos: [cx + rand(-w / 2, w / 2), s * 0.4, cz + rand(-d / 2, d / 2)], ry: rand(0, TAU), rx: rand(0, 1), tile: 1.5 }); } }
  if (stairs && roof) {
    const n = Math.ceil(H / 0.3), run = 0.34, sx = x1 + 0.8;
    for (let i = 0; i < n; i++) {
      const top = Math.min(H + 0.24, (i + 1) * (H + 0.24) / n);
      box('plaster', 1.3, top, run, sx, 0, z1 - 0.3 - (n - i) * run + run / 2 + 0.3 - 0.0, { tile: 3, tint: tint * 0.92 });
    }
  }
  aoBlob(cx, cz, w + 1.6, d + 1.6, 0, 0.9);
}
function container(x, z, alongZ, lvl, ci) {
  const L = 6.06, W = 2.44, H = 2.59, y = lvl * H;
  const key = 'corr' + ci;
  add(key, new THREE.BoxGeometry(alongZ ? W : L, H, alongZ ? L : W), { pos: [x, y + H / 2, z], tile: 2, tint: rand(0.9, 1.05) });
  for (const sx of [-1, 1]) for (const sy of [0.09, H - 0.09]) for (const sz of [-1, 1]) {
    const px = alongZ ? sx * (W / 2 - 0.1) : sx * (L / 2 - 0.1), pz = alongZ ? sz * (L / 2 - 0.1) : sz * (W / 2 - 0.1);
    add('metalDark', new THREE.BoxGeometry(0.22, 0.2, 0.22), { pos: [x + px, y + sy, z + pz], tile: 0 });
  }
  for (const b of [-0.95, -0.35, 0.35, 0.95]) add('metalDark', new THREE.CylinderGeometry(0.025, 0.025, 2.4, 6), { pos: alongZ ? [x + b, y + 1.3, z + L / 2 + 0.03] : [x + L / 2 + 0.03, y + 1.3, z + b], tile: 0 });
  const w2 = alongZ ? W : L, d2 = alongZ ? L : W;
  const existing = boxes.find(q => !q.dead && Math.abs((q.x0 + q.x1) / 2 - x) < 0.01 && Math.abs((q.z0 + q.z1) / 2 - z) < 0.01 && Math.abs(q.y1 - y) < 0.01);
  if (existing) existing.y1 = y + H; else col(x - w2 / 2, y, z - d2 / 2, x + w2 / 2, y + H, z + d2 / 2);
  if (!lvl) aoBlob(x, z, w2 + 1.2, d2 + 1.2);
}
function truck(x, z, ry, paint = 'olive', burnt = false) {
  const g = new THREE.Group();
  const P = burnt ? 'char' : paint, cosR = Math.cos(ry), sinR = Math.sin(ry);
  const put = (key, geo, lx, ly, lz, o = {}) => add(key, geo, { pos: [x + lx * cosR + lz * sinR, ly, z - lx * sinR + lz * cosR], ry: ry + (o.ry || 0), rx: o.rx || 0, rz: o.rz || 0, tile: o.tile || 0 });
  put(P, new RoundedBoxGeometry(2.4, 1.9, 2.2, 3, 0.12), 0, 1.75, -3.0);         // кабіна
  put(P, new RoundedBoxGeometry(2.45, 0.5, 1.4, 2, 0.08), 0, 1.15, -4.55);       // капот
  put('glass', new THREE.BoxGeometry(2.2, 0.75, 0.05), 0, 2.2, -4.1, { rx: -0.12 });
  for (const s of [-1, 1]) put('glass', new THREE.BoxGeometry(0.05, 0.6, 1.1), s * 1.21, 2.2, -3.1);
  put('metalDark', new THREE.BoxGeometry(2.5, 0.3, 0.2), 0, 0.75, -5.3);         // бампер
  put('metalDark', new THREE.BoxGeometry(1.1, 0.25, 9.2), 0, 0.85, -0.6);        // рама
  put(P, new THREE.BoxGeometry(2.5, 0.15, 5.4), 0, 1.25, 1.3);                   // платформа
  for (const s of [-1, 1]) put(P, new THREE.BoxGeometry(0.08, 0.6, 5.4), s * 1.21, 1.6, 1.3);
  put(P, new THREE.BoxGeometry(2.5, 0.6, 0.08), 0, 1.6, 3.97);
  if (!burnt) {
    const tarp = new THREE.CylinderGeometry(1.25, 1.25, 5.3, 16, 1, false, -Math.PI / 2, Math.PI);
    put('canvas', tarp, 0, 1.9, 1.3, { rx: Math.PI / 2, tile: 0 });
    put('canvas', new THREE.BoxGeometry(2.5, 0.05, 5.3), 0, 1.9, 1.3);
  }
  const wheel = new THREE.CylinderGeometry(0.52, 0.52, 0.42, 20);
  for (const [wx, wz] of [[-1.05, -3.6], [1.05, -3.6], [-1.05, 0.6], [1.05, 0.6], [-1.05, 2.1], [1.05, 2.1]]) {
    put('rubber', wheel.clone(), wx, 0.52, wz, { rz: Math.PI / 2 });
    put('metalLight', new THREE.CylinderGeometry(0.26, 0.26, 0.44, 12), wx, 0.52, wz, { rz: Math.PI / 2 });
  }
  if (!burnt) for (const s of [-0.85, 0.85]) put('lampDim', new THREE.CylinderGeometry(0.11, 0.11, 0.06, 10), s, 1.2, -5.42, { rx: Math.PI / 2 });
  // колізія: кабіна і кузов
  const fp = (lx, lz) => [x + lx * cosR + lz * sinR, z - lx * sinR + lz * cosR];
  const [ax, az] = fp(0, -3.6), [bx, bz] = fp(0, 1.3);
  const sw = Math.abs(sinR) > 0.5;
  col(ax - (sw ? 1.9 : 1.25), 0, az - (sw ? 1.25 : 1.9), ax + (sw ? 1.9 : 1.25), 2.7, az + (sw ? 1.25 : 1.9));
  col(bx - (sw ? 2.7 : 1.25), 0, bz - (sw ? 1.25 : 2.7), bx + (sw ? 2.7 : 1.25), burnt ? 1.9 : 3.1, bz + (sw ? 1.25 : 2.7));
  aoBlob(x - 0.6 * sinR, z - 0.6 * cosR, sw ? 11 : 3.6, sw ? 3.6 : 11, 0, 1);
  return g;
}
function palm(x, z, h = rand(6, 9)) {
  const segs = 8, lean = rand(-0.25, 0.25), leanDir = rand(0, TAU);
  let px = x, pz = z, py = 0;
  for (let i = 0; i < segs; i++) {
    const r0 = 0.24 - i * 0.012, r1 = 0.24 - (i + 1) * 0.012, len = h / segs;
    const bend = lean * Math.pow((i + 0.5) / segs, 2);
    const nx = px + Math.cos(leanDir) * bend * len, nz = pz + Math.sin(leanDir) * bend * len;
    add('bark', new THREE.CylinderGeometry(r1, r0, len, 10, 1), { pos: [(px + nx) / 2, py + len / 2, (pz + nz) / 2], tile: 0, uvScale: [1, 1 / segs], tint: rand(0.9, 1.05) });
    px = nx; pz = nz; py += len;
  }
  col(x - 0.3, 0, z - 0.3, x + 0.3, h, z + 0.3, { nd: true });
  const frond = new THREE.PlaneGeometry(1.1, 3.6, 1, 8);
  const fp = frond.attributes.position;
  for (let i = 0; i < fp.count; i++) { const v = fp.getY(i) + 1.8; fp.setZ(i, -0.06 * v * v + Math.abs(fp.getX(i)) * 0.25); fp.setY(i, v); }
  frond.computeVertexNormals();
  const n = 10;
  for (let i = 0; i < n; i++) {
    const a = i / n * TAU + rand(-0.2, 0.2), droop = rand(0.75, 1.25);
    add('leaf', frond.clone(), { pos: [px, py - 0.1, pz], ry: a, rx: -droop, tile: 0, tint: rand(0.85, 1.05) });
  }
  add('bark', new THREE.SphereGeometry(0.32, 8, 6), { pos: [px, py - 0.15, pz], tile: 0, tint: 0.7 });
  aoBlob(x, z, 3, 3, 0, 0.5);
}
function lightPole(x, z) {
  add('metalLight', new THREE.CylinderGeometry(0.09, 0.14, 9.5, 10), { pos: [x, 4.75, z], tile: 0 });
  add('metalLight', new THREE.BoxGeometry(0.9, 0.2, 0.45), { pos: [x, 9.55, z], tile: 0 });
  add('lamp', new THREE.BoxGeometry(0.8, 0.04, 0.36), { pos: [x, 9.43, z], tile: 0 });
  col(x - 0.18, 0, z - 0.18, x + 0.18, 9.6, z + 0.18, { nd: true });
}
function tower(cx, cz, stairsDir = 1) {
  const H = 4.5;
  for (const [lx, lz] of [[-1.8, -1.8], [1.8, -1.8], [-1.8, 1.8], [1.8, 1.8]]) {
    box('metalDark', 0.22, H, 0.22, cx + lx, 0, cz + lz, { tile: 1 });
    box('metalDark', 0.12, 2.4, 0.12, cx + lx * 1.02, H + 0.2, cz + lz * 1.02, { tile: 1, col: false });
  }
  for (const s of [-1, 1]) {
    add('metalDark', new THREE.BoxGeometry(4.6, 0.08, 0.08), { pos: [cx, H / 2, cz + s * 1.8], rz: 0.8, tile: 0 });
    add('metalDark', new THREE.BoxGeometry(0.08, 0.08, 4.6), { pos: [cx + s * 1.8, H / 2, cz], rx: 0.8, tile: 0 });
  }
  box('wood', 4.2, 0.2, 4.2, cx, H, cz, { tile: 1.5 });
  // поручні з проходом для сходів
  box('wood', 4.2, 1.0, 0.1, cx, H + 0.2, cz - 2.05 * stairsDir, { tile: 1.5 });
  box('wood', 0.1, 1.0, 4.2, cx - 2.05, H + 0.2, cz, { tile: 1.5 });
  box('wood', 0.1, 1.0, 4.2, cx + 2.05, H + 0.2, cz, { tile: 1.5 });
  box('wood', 2.6, 1.0, 0.1, cx + 0.8, H + 0.2, cz + 2.05 * stairsDir, { tile: 1.5 });
  box('corr4', 4.8, 0.14, 4.8, cx, H + 2.6, cz, { tile: 2 });
  // сходи
  const n = Math.ceil((H + 0.2) / 0.3), run = 0.36;
  for (let i = 0; i < n; i++) {
    const top = (i + 1) * (H + 0.2) / n;
    box('wood', 1.2, 0.12, run, cx - 1.3, top - 0.12, cz + stairsDir * (2.1 + (n - 1 - i) * run + run / 2), { tile: 1.5 });
    col(cx - 1.9, 0, cz + stairsDir * (2.1 + (n - 1 - i) * run), cx - 0.7, top, cz + stairsDir * (2.1 + (n - i) * run));
  }
  add('metalDark', new THREE.BoxGeometry(0.06, 0.06, n * run * 1.25), { pos: [cx - 1.92, (H + 0.2) / 2 + 0.5, cz + stairsDir * (2.1 + n * run / 2)], rx: stairsDir * Math.atan2(H + 0.2, n * run), tile: 0 });
}
function mast(cx, cz, H = 24) {
  const r = 0.9;
  for (const [lx, lz] of [[-r, -r], [r, -r], [-r, r], [r, r]]) add('metalLight', new THREE.CylinderGeometry(0.05, 0.07, H, 6), { pos: [cx + lx * 0.7, H / 2, cz + lz * 0.7], tile: 0 });
  for (let y = 1; y < H; y += 1.6) for (const s of [-1, 1]) {
    add('metalLight', new THREE.BoxGeometry(r * 1.6, 0.04, 0.04), { pos: [cx, y, cz + s * r * 0.7], rz: 0.7, tile: 0 });
    add('metalLight', new THREE.BoxGeometry(0.04, 0.04, r * 1.6), { pos: [cx + s * r * 0.7, y, cz], rx: 0.7, tile: 0 });
  }
  add('lampRed', new THREE.SphereGeometry(0.18, 10, 8), { pos: [cx, H + 0.2, cz], tile: 0 });
  add('metalLight', new THREE.CylinderGeometry(0.6, 0.6, 0.12, 16), { pos: [cx + 0.5, H * 0.75, cz], rz: Math.PI / 2, tile: 0 });
  col(cx - r, 0, cz - r, cx + r, H, cz + r, { nd: true });
}
function tent(cx, cz, alongX = true) {
  const sh = new THREE.Shape([new THREE.Vector2(-2.2, 0), new THREE.Vector2(2.2, 0), new THREE.Vector2(0, 2.6)]);
  const g = new THREE.ExtrudeGeometry(sh, { depth: 5.5, bevelEnabled: false }).translate(0, 0, -2.75);
  add('canvas', g, { pos: [cx, 0, cz], ry: alongX ? Math.PI / 2 : 0, tile: 2 });
  add('metalDark', new THREE.CylinderGeometry(0.03, 0.03, 2.7, 6), { pos: alongX ? [cx - 2.8, 1.3, cz] : [cx, 1.3, cz - 2.8], tile: 0 });
  if (alongX) col(cx - 2.75, 0, cz - 2.2, cx + 2.75, 2.6, cz + 2.2); else col(cx - 2.2, 0, cz - 2.75, cx + 2.2, 2.6, cz + 2.75);
  aoBlob(cx, cz, alongX ? 7 : 5.4, alongX ? 5.4 : 7);
}
function crate(x, z, l = 0, s = 1.25) { add('wood', new RoundedBoxGeometry(s, s, s, 2, 0.03), { pos: [x, l * s + s / 2, z], ry: rand(-0.12, 0.12), tile: 0, tint: rand(0.85, 1.05) }); col(x - s / 2, l * s, z - s / 2, x + s / 2, (l + 1) * s, z + s / 2); if (!l) aoBlob(x, z, s + 0.8, s + 0.8); }
const barrelGeo = () => new THREE.CylinderGeometry(0.29, 0.29, 0.88, 24, 1);
function barrel(x, z, tipped = false) {
  if (tipped) { add('barrel', barrelGeo(), { pos: [x, 0.29, z], rz: Math.PI / 2, ry: rand(0, TAU), tile: 0 }); col(x - 0.45, 0, z - 0.45, x + 0.45, 0.58, z + 0.45, { nd: true }); }
  else { add('barrel', barrelGeo(), { pos: [x, 0.44, z], ry: rand(0, TAU), tile: 0, tint: rand(0.85, 1.05) }); col(x - 0.3, 0, z - 0.3, x + 0.3, 0.88, z + 0.3, { nd: true }); }
  aoBlob(x, z, 1, 1, 0, 0.7);
}
function jersey(x, z, alongX = true) {
  add('conc', JERSEY.clone(), { pos: [x, 0, z], ry: alongX ? rand(-0.04, 0.04) : Math.PI / 2 + rand(-0.04, 0.04), tile: 4, tint: rand(0.82, 1.02) });
  if (alongX) col(x - 1.52, 0, z - 0.31, x + 1.52, 0.81, z + 0.31); else col(x - 0.31, 0, z - 1.52, x + 0.31, 0.81, z + 1.52);
  aoBlob(x, z, alongX ? 3.6 : 1.3, alongX ? 1.3 : 3.6, 0, 0.8);
}
let JERSEY;
const bagList = [];
function sandbags(x, z, len, alongX = true, layers = 6) {
  const n = Math.round(len / 0.56);
  for (let l = 0; l < layers; l++) for (let k = 0; k < n; k++) for (const dz of [-0.17, 0.17]) {
    const lx = -len / 2 + 0.28 + k * 0.56 + (l % 2 ? 0.28 : 0); if (lx > len / 2 - 0.2) continue;
    bagList.push({ x: alongX ? x + lx : x + dz, y: 0.085 + l * 0.15, z: alongX ? z + dz : z + lx, ry: (alongX ? 0 : Math.PI / 2) + rand(-0.12, 0.12) });
  }
  const h = layers * 0.15 + 0.02;
  if (alongX) col(x - len / 2, 0, z - 0.36, x + len / 2, h, z + 0.36, { nd: true }); else col(x - 0.36, 0, z - len / 2, x + 0.36, h, z + len / 2, { nd: true });
  aoBlob(x, z, alongX ? len + 0.6 : 1.2, alongX ? 1.2 : len + 0.6, 0, 0.7);
}
function road(x0, z0, x1, z1, w) {
  const L = Math.hypot(x1 - x0, z1 - z0), g = new THREE.PlaneGeometry(w, L, 1, Math.max(1, Math.round(L / 10))).rotateX(-Math.PI / 2);
  const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i), uv.getY(i) * L / 7);
  add('road', g, { pos: [(x0 + x1) / 2, 0.02 + roadN++ * 0.004, (z0 + z1) / 2], ry: Math.atan2(x1 - x0, z1 - z0), tile: 0 });
}
let roadN = 0;
function explosiveBarrel(x, z) {
  const m = new THREE.Mesh(barrelGeo().translate(0, 0.44, 0), M.redBarrel);
  m.position.set(x, 0, z); m.rotation.y = rand(0, TAU); m.castShadow = m.receiveShadow = true; scene.add(m);
  const b = col(x - 0.3, 0, z - 0.3, x + 0.3, 0.88, z + 0.3, { nd: true, nav: false });
  const e = { meshes: [m], box: b, alive: true, pos: new THREE.Vector3(x, 0.6, z), big: false }; b.ex = e; explosives.push(e);
}
function fuelTank(x, z) {
  const g = new THREE.Group(); g.position.set(x, 0, z);
  const body = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 8, 28, 1).rotateZ(Math.PI / 2), M.tank); body.position.y = 2.0; g.add(body);
  for (const s of [-1, 1]) { const cap = new THREE.Mesh(new THREE.SphereGeometry(1.4, 20, 12, 0, TAU, 0, Math.PI / 2).scale(1, 1, 0.3).rotateZ(s * Math.PI / 2), M.tank); cap.position.set(s * 4, 2.0, 0); g.add(cap); }
  const stripe = new THREE.Mesh(new THREE.CylinderGeometry(1.41, 1.41, 0.5, 28, 1, true).rotateZ(Math.PI / 2), M.stripe); stripe.position.y = 2.0; g.add(stripe);
  g.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } });
  scene.add(g);
  for (const s of [-2.6, 0, 2.6]) add('conc', new THREE.BoxGeometry(0.5, 0.9, 2.2), { pos: [x + s, 0.45, z], tile: 2 });
  const b = col(x - 4.4, 0, z - 1.4, x + 4.4, 3.4, z + 1.4, { nd: true, nav: true });
  const e = { meshes: [g], box: b, alive: true, pos: new THREE.Vector3(x, 2, z), big: true }; b.ex = e; explosives.push(e);
  aoBlob(x, z, 10, 4);
}

/* ---------- побудова світу ---------- */
export function buildWorld(Q) {
  M.ground = new THREE.MeshStandardMaterial({ ...withRepeat(T.sand, 1200 / 6), vertexColors: true, roughness: 1 });
  M.conc = std({ ...T.conc, color: 0xc4bcb0 });
  M.plaster = std({ ...T.plaster });
  M.wood = std({ ...T.wood });
  M.metalDark = std({ ...T.metal, color: 0x2d2b29, metalness: 0.7, roughness: 0.55 });
  M.metalLight = std({ ...T.metal, color: 0x8d9094, metalness: 0.85, roughness: 0.42 });
  M.olive = std({ ...T.olive, metalness: 0.3 });
  M.sandPaint = std({ ...T.sandPaint, metalness: 0.3 });
  M.char = std({ ...T.metal, color: 0x1c1916, metalness: 0.4, roughness: 0.85 });
  M.canvas = std({ ...T.canvas, side: THREE.DoubleSide });
  M.rubber = std({ ...T.rubber });
  M.glass = std({ color: 0x0f1418, metalness: 0.3, roughness: 0.06 });
  M.bark = std({ ...T.bark });
  M.leaf = std({ map: T.leaf, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85 });
  M.barrel = std({ ...T.barrelOl, metalness: 0.45 });
  M.redBarrel = new THREE.MeshStandardMaterial({ ...T.barrelRed, metalness: 0.45 });
  M.tank = new THREE.MeshStandardMaterial({ ...T.metal, color: 0xd8d6d0, metalness: 0.6, roughness: 0.35 });
  M.stripe = new THREE.MeshStandardMaterial({ color: 0xb8241a, roughness: 0.6, metalness: 0.2 });
  M.lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.86, 0.6).multiplyScalar(5), vertexColors: true });
  M.lampDim = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.9, 0.7).multiplyScalar(1.6), vertexColors: true });
  M.lampRed = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.05, 0.03).multiplyScalar(6), vertexColors: true });
  M.road = std({ ...T.road, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  M.hangar = std({ ...T.corr[3], metalness: 0.4, side: THREE.DoubleSide });
  T.corr.forEach((m, i) => { M['corr' + i] = std({ ...m, metalness: 0.35 }); });
  for (const k of ['conc', 'plaster', 'wood', 'metalDark', 'metalLight', 'olive', 'sandPaint', 'char', 'canvas', 'rubber', 'bark', 'leaf', 'barrel', 'hangar', 'corr0', 'corr1', 'corr2', 'corr3', 'corr4']) CAST.add(k);
  const prof = new THREE.Shape([[-0.3, 0], [0.3, 0], [0.3, 0.08], [0.13, 0.33], [0.1, 0.81], [-0.1, 0.81], [-0.13, 0.33], [-0.3, 0.08]].map(([a, b]) => new THREE.Vector2(a, b)));
  JERSEY = new THREE.ExtrudeGeometry(prof, { depth: 3, bevelEnabled: false }).translate(0, 0, -1.5).rotateY(Math.PI / 2);

  // земля з дюнами
  const tg = new THREE.PlaneGeometry(1200, 1200, 100, 100); tg.rotateX(-Math.PI / 2);
  const tp = tg.attributes.position, cols = new Float32Array(tp.count * 3);
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i), z = tp.getZ(i);
    tp.setY(i, terrainH(x, z));
    const c = 0.82 + 0.34 * (fbm(N2, x / 1600 + 0.5, z / 1600 + 0.5, 64, 3) - 0.5);
    cols[i * 3] = c; cols[i * 3 + 1] = c * 0.98; cols[i * 3 + 2] = c * 0.95;
  }
  tg.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  tg.computeVertexNormals();
  const ground = new THREE.Mesh(tg, M.ground); ground.receiveShadow = true; scene.add(ground);

  // периметр: Т-стіни, ворота, колючий дріт
  const wallGeo = mergeGeometries([
    prep(new THREE.BoxGeometry(1.5, 3.4, 0.3).translate(0, 2.0, 0)),
    prep(new THREE.BoxGeometry(1.5, 0.55, 1.2).translate(0, 0.275, 0))
  ]);
  planarUV(wallGeo, 4);
  const wp = [];
  for (let t = -70.25; t <= 70.3; t += 1.54) {
    if (Math.abs(t) > 5.6) wp.push([t, -71, 0], [t, 71, 0]);
    wp.push([-71, t, Math.PI / 2], [71, t, Math.PI / 2]);
  }
  const walls = new THREE.InstancedMesh(wallGeo, new THREE.MeshStandardMaterial({ ...T.conc, color: 0xc4bcb0 }), wp.length);
  const dm = new THREE.Object3D(), tint = new THREE.Color();
  wp.forEach(([x, z, r], i) => { dm.position.set(x, 0, z); dm.rotation.set(0, r + rand(-0.015, 0.015), 0); dm.updateMatrix(); walls.setMatrixAt(i, dm.matrix); walls.setColorAt(i, tint.setScalar(rand(0.86, 1.04))); });
  walls.castShadow = walls.receiveShadow = true; scene.add(walls);
  col(-71.6, 0, -71.6, -5.2, 3.7, -70.4); col(5.2, 0, -71.6, 71.6, 3.7, -70.4);
  col(-71.6, 0, 70.4, -5.2, 3.7, 71.6); col(5.2, 0, 70.4, 71.6, 3.7, 71.6);
  col(-71.6, 0, -71.6, -70.4, 3.7, 71.6); col(70.4, 0, -71.6, 71.6, 3.7, 71.6);
  const wire = new THREE.InstancedMesh(new THREE.TorusGeometry(0.28, 0.012, 3, 8), M.metalDark.clone(), 380);
  wire.material.vertexColors = false;
  let wi = 0;
  for (let t = -70.5; t <= 70.5 && wi < 376; t += 0.75) {
    for (const [x, z, r] of [[t, -71, 0], [t, 71, 0], [-71, t, Math.PI / 2], [71, t, Math.PI / 2]]) {
      if (wi >= 380 || (Math.abs(z) > 70 && Math.abs(x) < 5.6 && r === 0)) continue;
      if (Math.random() < 0.5) continue;
      dm.position.set(x, 3.95, z); dm.rotation.set(0, r + Math.PI / 2 + rand(-0.3, 0.3), rand(-0.2, 0.2)); dm.updateMatrix(); wire.setMatrixAt(wi++, dm.matrix);
    }
  }
  wire.count = wi; scene.add(wire);
  for (const gz of [-71, 71]) {
    for (const s of [-1, 1]) box('conc', 1.2, 4.6, 1.2, s * 6, 0, gz, { tile: 4 });
    add('stripe', new THREE.BoxGeometry(5.6, 0.12, 0.12), { pos: [-2.6, 1.05, gz], rz: gz < 0 ? 0.55 : 0, tile: 0 });
  }
  M.stripeV = std({ color: 0xc23a22, roughness: 0.6 }); CAST.add('stripe');

  // дороги
  road(0, -86, 0, 86, 7); road(-70, 2, 70, 2, 6); road(-3, -26, -42, -26, 5); road(-42, -26, -42, -34, 5); road(3, 30, 52, 30, 5);

  // гелімайданчик
  box('conc', 18, 0.12, 18, -18, 0, -13, { tile: 4, col: false });
  const mark = new THREE.Mesh(new THREE.PlaneGeometry(15, 15).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: T.pad, transparent: true, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false }));
  mark.position.set(-18, 0.121, -13); mark.receiveShadow = true; scene.add(mark);

  // ангар
  const HX = -42, HZ0 = -60, HZ1 = -32, HR = 11;
  const arch = new THREE.CylinderGeometry(HR, HR, HZ1 - HZ0, 32, 1, true, -Math.PI / 2, Math.PI);
  add('hangar', arch, { pos: [HX, 0, (HZ0 + HZ1) / 2], rx: -Math.PI / 2, tile: 0, uvScale: [17, 14] });
  add('hangar', new THREE.CircleGeometry(HR, 32, 0, Math.PI), { pos: [HX, 0, HZ0], tile: 2 });
  for (let z = HZ0 + 0.1; z <= HZ1; z += 4.66) add('metalDark', new THREE.TorusGeometry(HR - 0.12, 0.1, 4, 24, Math.PI), { pos: [HX, 0, z], tile: 0 });
  box('conc', 22, 0.1, 28, HX, 0, (HZ0 + HZ1) / 2, { tile: 4, col: false, tint: 0.85 });
  box('hangar', 6.5, 7.5, 0.25, HX - 8, 0, HZ1 - 0.2, { tile: 2 });
  col(HX - HR - 0.3, 0, HZ0, HX - HR + 1.4, 6, HZ1); col(HX + HR - 1.4, 0, HZ0, HX + HR + 0.3, 6, HZ1);
  col(HX - HR, 0, HZ0 - 0.4, HX + HR, HR, HZ0 + 0.2);
  col(HX - 6, 9.2, HZ0, HX + 6, HR + 0.3, HZ1, { nav: false }); col(HX - 10.5, 5, HZ0, HX - 6, 9.6, HZ1, { nav: false }); col(HX + 6, 5, HZ0, HX + 10.5, 9.6, HZ1, { nav: false });
  truck(HX + 4, -50, 0, 'sandPaint');
  for (const [x, z, l] of [[HX - 7, -56, 0], [HX - 5.7, -56, 0], [HX - 6.3, -56, 1], [HX - 7, -54.6, 0], [HX + 8, -40, 0]]) crate(x, z, l);
  for (const [x, z] of [[HX - 8, -44], [HX - 8.6, -43.4], [HX - 7.5, -43]]) barrel(x, z);
  box('metalDark', 3, 0.9, 1, HX + 8, 0, -56, { tile: 1 });
  aoBlob(HX, (HZ0 + HZ1) / 2, 24, 30, 0, 0.5);

  // контейнерний двір
  const rows = [-60, -51, -42, -33, -24], xs = [18, 25, 32, 39, 46, 53, 60];
  const forceGap = { '-51': [32], '-33': [32], '-60': [53], '-42': [53], '-24': [53, 18] };
  for (const z of rows) for (const x of xs) {
    if ((forceGap[z] || []).includes(x) || Math.random() < 0.12) continue;
    const ci = Math.random() * 5 | 0, lv = Math.random() < 0.45 ? 2 : 1;
    for (let l = 0; l < lv; l++) container(x + (l ? rand(-0.1, 0.1) : 0), z, false, l, l ? Math.random() * 5 | 0 : ci);
  }
  container(64.5, -46.5, true, 0, 1); container(64.5, -37.5, true, 0, 3);
  for (const [x, z] of [[22, -46.5], [42, -28.5], [56, -55], [35, -37.5]]) crate(x, z);

  // село
  house(-50, 26, 9, 7, 3.2, 'n', { stairs: true });
  house(-34, 22, 7, 6, 3, 'e', { tint: 0.95 });
  house(-56, 44, 8, 8, 3.2, 'e', { ruined: true, tint: 0.9 });
  house(-38, 42, 7, 7, 3, 's', { tint: 1.03 });
  house(-22, 48, 6, 6, 2.8, 'w', { ruined: true });
  house(-44, 60, 10, 6, 3.4, 'n', { stairs: true, tint: 0.97 });
  house(-24, 30, 6, 5, 2.8, 'n', { tint: 1.02 });
  wallRun('plaster', 'x', -64, -52, 35, 0.4, 1.6, [{ a: -58, w: 2, y0: 0, y1: 1.6 }]);
  wallRun('plaster', 'z', 38, 54, -29, 0.4, 1.6, [{ a: 46, w: 2.2, y0: 0, y1: 1.6 }]);
  for (const [x, z] of [[-46, 34], [-30, 35], [-61, 56], [-29, 58], [-53, 15], [-17, 38], [-35, 53], [-63, 30], [-15, 60]]) palm(x, z);
  for (const [x, z, l] of [[-28, 24, 0], [-29.3, 24, 0], [-42, 50, 0], [-60, 22, 0], [-60, 23.3, 0], [-59.9, 22.6, 1]]) crate(x, z, l);
  for (const [x, z, t] of [[-31, 42, 0], [-31.7, 42.5, 0], [-47, 52, 1], [-18, 22, 0]]) barrel(x, z, !!t);

  // казарми
  {
    const bx = 36, bz = 20, w = 18, d = 7, H = 3.2;
    wallRun('corr3', 'x', bx - w / 2, bx + w / 2, bz - d / 2, 0.15, H, [{ a: bx - 5, w: 1.3, y0: 1.1, y1: 2.0 }, { a: bx, w: 1.3, y0: 1.1, y1: 2.0 }, { a: bx + 5, w: 1.3, y0: 1.1, y1: 2.0 }], { tile: 2 });
    wallRun('corr3', 'x', bx - w / 2, bx + w / 2, bz + d / 2, 0.15, H, [{ a: bx - 4, w: 1.7, y0: 0, y1: 2.3 }, { a: bx + 4, w: 1.7, y0: 0, y1: 2.3 }, { a: bx, w: 1.3, y0: 1.1, y1: 2.0 }], { tile: 2 });
    wallRun('corr3', 'z', bz - d / 2, bz + d / 2, bx - w / 2, 0.15, H, [], { tile: 2 });
    wallRun('corr3', 'z', bz - d / 2, bz + d / 2, bx + w / 2, 0.15, H, [{ a: bz, w: 1.3, y0: 1.1, y1: 2.0 }], { tile: 2 });
    add('corr4', new THREE.BoxGeometry(w + 0.8, 0.12, d + 1.2), { pos: [bx, H + 0.3, bz], rx: 0.06, tile: 2 });
    col(bx - w / 2 - 0.4, H, bz - d / 2 - 0.6, bx + w / 2 + 0.4, H + 0.55, bz + d / 2 + 0.6, { nav: false });
    box('wood', w - 0.4, 0.05, d - 0.4, bx, 0, bz, { col: false, tile: 1.5, tint: 0.8 });
    for (let i = 0; i < 4; i++) {
      const x = bx - 7 + i * 4.6;
      box('metalDark', 0.9, 0.05, 2, x, 0.45, bz - 2.2, { col: false, tile: 1 }); box('canvas', 0.85, 0.12, 1.9, x, 0.5, bz - 2.2, { col: false, tile: 1 });
      box('metalDark', 0.9, 0.05, 2, x, 1.45, bz - 2.2, { col: false, tile: 1 }); box('canvas', 0.85, 0.12, 1.9, x, 1.5, bz - 2.2, { col: false, tile: 1 });
      col(x - 0.45, 0, bz - 3.2, x + 0.45, 1.7, bz - 1.2);
      for (const s of [-0.43, 0.43]) for (const t of [-0.95, 0.95]) add('metalDark', new THREE.BoxGeometry(0.04, 1.6, 0.04), { pos: [x + s, 0.8, bz - 2.2 + t], tile: 0 });
    }
    aoBlob(bx, bz, w + 1.5, d + 1.5);
    const b2x = 36, b2z = 38;
    box('corr3', w, H, d, b2x, 0, b2z, { tile: 2, tint: 0.92 });
    add('corr4', new THREE.BoxGeometry(w + 0.8, 0.12, d + 1.2), { pos: [b2x, H + 0.3, b2z], rx: -0.06, tile: 2 });
    for (const a of [-6, -2, 2, 6]) for (const s of [-1, 1]) add('glass', new THREE.BoxGeometry(1.3, 0.9, 0.04), { pos: [b2x + a, 1.55, b2z + s * (d / 2 + 0.02)], tile: 0 });
    for (const a of [-4, 4]) add('metalDark', new THREE.BoxGeometry(1.2, 2.2, 0.06), { pos: [b2x + a, 1.1, b2z + d / 2 + 0.03], tile: 0 });
    aoBlob(b2x, b2z, w + 1.5, d + 1.5);
  }
  for (const x of [24, 34, 44]) tent(x, 54);
  tower(61, 61, -1); tower(-61, -61, 1); tower(61, -10, 1);
  mast(57, 30);
  fuelTank(59, 45);

  // центр, блокпости
  box('conc', 3, 2.6, 3, 7, 0, -7, { tile: 4 });
  add('glass', new THREE.BoxGeometry(3.02, 0.8, 2.2), { pos: [7, 1.7, -7], tile: 0 });
  box('conc', 3.4, 0.2, 3.4, 7, 2.6, -7, { tile: 4, col: false });
  for (const [x, z, a] of [[-2.5, -58, 1], [2.5, -52, 1], [-2.5, 52, 1], [2.5, 58, 1], [-8, 8, 0], [10, 10, 1], [-12, -4, 0], [18, -14, 0], [-26, 6, 1], [26, -2, 0], [12, -30, 1], [-6, 22, 0], [-8, -40, 1], [48, 8, 0], [-48, 8, 0], [30, 62, 1], [-62, -30, 0]]) jersey(x, z, !!a);
  for (const [x, z, l, a] of [[0, 14, 4, 1], [-14, -2, 3.2, 0], [14, -4, 3.2, 0], [-6, -66, 4, 1], [6, 66, 4, 1], [24, 8, 3.2, 1], [-30, -6, 3.2, 1], [44, -8, 3.2, 0], [-10, 36, 3.2, 0], [50, 62, 3.2, 1]]) sandbags(x, z, l, !!a);
  truck(9, -40, 0); truck(20, 12, Math.PI / 2, 'olive', true); truck(-9, 40, Math.PI, 'olive'); truck(48, -4, -Math.PI / 2, 'sandPaint'); truck(-30, 12, Math.PI / 2, 'sandPaint', true);
  for (const [x, z, l] of [[10, -18, 0], [11.3, -18, 0], [10.6, -18, 1], [-16, -30, 0], [-16, -31.3, 0], [28, 26, 0], [28, 27.3, 0], [-6, 10, 0], [-6, 11.3, 0], [-6.05, 10.6, 1], [44, -30, 0], [18, 40, 0], [-38, -18, 0], [-36.7, -18, 0], [52, 24, 0], [-24, -46, 0]]) crate(x, z, l);
  for (const [x, z, t] of [[18, -22, 0], [18.7, -22.4, 0], [-22, 18, 0], [38, -14, 0], [38.6, -14.6, 0], [-38, -12, 1], [8, 26, 0], [8.6, 26.5, 0], [-30, -38, 0], [56, 10, 0]]) barrel(x, z, !!t);
  for (const [x, z] of [[-9.5, -15.2], [15.4, 6.9], [-34.6, 6.2], [26, -20], [-12, 32.4], [40, 13], [-26, 36], [50, -18], [-44, -24]]) explosiveBarrel(x, z);
  for (const z of [-64, -40, -16, 20, 44, 66]) lightPole(4.8, z);
  for (const x of [-60, -36, 24, 50]) lightPole(x, 6.2);

  // каміння в дюнах
  const rockGeo = new THREE.IcosahedronGeometry(1, 1), rp = rockGeo.attributes.position;
  for (let i = 0; i < rp.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(rp, i), k = 0.75 + 0.5 * N3(v.x * 2 + 9, v.z * 2 + 9 + v.y, 256); rp.setXYZ(i, v.x * k, v.y * k * 0.7, v.z * k); }
  rockGeo.computeVertexNormals();
  const rocks = new THREE.InstancedMesh(rockGeo, new THREE.MeshStandardMaterial({ ...T.conc, color: 0xa08a70 }), 80);
  for (let i = 0; i < 80; i++) {
    const a = Math.random() * TAU, r = rand(86, 320), x = Math.cos(a) * r, z = Math.sin(a) * r, s = rand(0.8, 5) * (r > 140 ? 2 : 1);
    dm.position.set(x, terrainH(x, z) - s * 0.25, z); dm.rotation.set(rand(-0.3, 0.3), Math.random() * TAU, rand(-0.3, 0.3)); dm.scale.set(s * rand(0.8, 1.4), s, s * rand(0.8, 1.3)); dm.updateMatrix(); rocks.setMatrixAt(i, dm.matrix);
  }
  rocks.castShadow = rocks.receiveShadow = true; scene.add(rocks);
  dm.scale.set(1, 1, 1);

  // мішки з піском (інстанси)
  const bagGeo = new THREE.SphereGeometry(0.5, 8, 4).scale(0.6, 0.17, 0.34);
  const bags = new THREE.InstancedMesh(bagGeo, new THREE.MeshStandardMaterial({ ...withRepeat(T.canvas, 1), color: 0xd8c49a }), bagList.length);
  bagList.forEach((b, i) => { dm.position.set(b.x, b.y, b.z); dm.rotation.set(rand(-0.05, 0.05), b.ry, rand(-0.06, 0.06)); dm.scale.setScalar(rand(0.94, 1.06)); dm.updateMatrix(); bags.setMatrixAt(i, dm.matrix); bags.setColorAt(i, tint.setRGB(rand(0.88, 1.05), rand(0.88, 1.02), rand(0.85, 1))); });
  bags.castShadow = bags.receiveShadow = true; scene.add(bags);
  dm.scale.set(1, 1, 1);

  // суха трава
  const gq = Math.round(700 * Q.grass);
  const gGeo = mergeGeometries([new THREE.PlaneGeometry(0.9, 0.6).translate(0, 0.3, 0), new THREE.PlaneGeometry(0.9, 0.6).translate(0, 0.3, 0).rotateY(Math.PI / 2)]);
  const grass = new THREE.InstancedMesh(gGeo, new THREE.MeshStandardMaterial({ map: T.grass, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 1 }), gq);
  let gi = 0, tries = 0;
  while (gi < gq && tries++ < gq * 6) {
    const x = rand(-110, 110), z = rand(-110, 110);
    if (Math.abs(x) < 4.5 || Math.abs(z - 2) < 4) continue;
    if (boxes.some(b => x > b.x0 - 0.5 && x < b.x1 + 0.5 && z > b.z0 - 0.5 && z < b.z1 + 0.5)) continue;
    const s = rand(0.6, 1.5); dm.position.set(x, terrainH(x, z), z); dm.rotation.set(0, rand(0, TAU), 0); dm.scale.set(s, s * rand(0.8, 1.3), s); dm.updateMatrix();
    grass.setMatrixAt(gi, dm.matrix); grass.setColorAt(gi, tint.setScalar(rand(0.75, 1.1))); gi++;
  }
  grass.count = gi; grass.receiveShadow = true; scene.add(grass);
  dm.scale.set(1, 1, 1);

  // м'які контактні тіні
  const aoMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: T.ao, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, color: 0x000000 }), ao.length);
  ao.forEach(([x, z, w, d, ry, k], i) => { dm.position.set(x, 0.03, z); dm.rotation.set(0, ry, 0); dm.scale.set(w, 1, d); dm.updateMatrix(); aoMesh.setMatrixAt(i, dm.matrix); aoMesh.setColorAt(i, tint.setScalar(1 - k)); });
  aoMesh.material.opacity = 1; aoMesh.renderOrder = 1; scene.add(aoMesh);

  // точки підбору
  pickupSpots.push(...[[-42, -38], [-30, 26], [-50, 26], [36, 20], [30, 52], [25, -42], [50, -33], [0, -10], [-18, -13], [58, -2], [-56, 44], [-44, 60], [12, 30], [-62, -50], [62, 54]].map(([x, z]) => ({ x, z })));

  // злиття статики
  M.stripe = M.stripeV;
  for (const [key, list] of parts) {
    if (!list.length) continue;
    const geo = mergeGeometries(list); geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, M[key]);
    mesh.castShadow = CAST.has(key); mesh.receiveShadow = !key.startsWith('lamp');
    if (key === 'road') { mesh.castShadow = false; mesh.renderOrder = 0; }
    scene.add(mesh);
  }
  parts.clear();
  indexBoxes();
  buildNav();
}

/* ---------- просторовий індекс коробок ---------- */
const HC = 6, hash = new Map();
let stamp = 1;
const hk = (ix, iz) => (ix + 512) * 2048 + (iz + 512);
function indexBoxes() {
  hash.clear();
  for (const b of boxes) for (let ix = Math.floor(b.x0 / HC); ix <= Math.floor(b.x1 / HC); ix++) for (let iz = Math.floor(b.z0 / HC); iz <= Math.floor(b.z1 / HC); iz++) {
    const k = hk(ix, iz); if (!hash.has(k)) hash.set(k, []); hash.get(k).push(b);
  }
}
const nearOut = [];
export function nearBoxes(x, z, r) {
  nearOut.length = 0; stamp++;
  for (let ix = Math.floor((x - r) / HC); ix <= Math.floor((x + r) / HC); ix++) for (let iz = Math.floor((z - r) / HC); iz <= Math.floor((z + r) / HC); iz++) {
    const l = hash.get(hk(ix, iz)); if (!l) continue;
    for (const b of l) if (b._s !== stamp && !b.dead) { b._s = stamp; nearOut.push(b); }
  }
  return nearOut;
}

/* ---------- колізії ---------- */
// штовхає коло (p.x, p.z) з коробок, що перекривають висоти [feet+step, feet+h]
export function pushOut(p, r, feet, h, step = 0.45) {
  let hit = false;
  for (const b of nearBoxes(p.x, p.z, r + 0.5)) {
    if (b.y1 <= feet + step || b.y0 >= feet + h) continue;
    const cx = clamp(p.x, b.x0, b.x1), cz = clamp(p.z, b.z0, b.z1), dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
    if (d2 >= r * r) continue;
    hit = true;
    if (d2 > 1e-8) { const d = Math.sqrt(d2); p.x = cx + dx / d * r; p.z = cz + dz / d * r; }
    else {
      const l = p.x - b.x0, rr = b.x1 - p.x, f = p.z - b.z0, k = b.z1 - p.z, m = Math.min(l, rr, f, k);
      if (m === l) p.x = b.x0 - r; else if (m === rr) p.x = b.x1 + r; else if (m === f) p.z = b.z0 - r; else p.z = b.z1 + r;
    }
  }
  return hit;
}
// найвища поверхня під колом, на яку можна стати
export function floorAt(x, z, r, feet, step = 0.45) {
  let g = Math.abs(x) < 84 && Math.abs(z) < 84 ? 0 : terrainH(x, z);
  for (const b of nearBoxes(x, z, r + 0.1)) {
    if (b.y1 > feet + step + 1e-3) continue;
    if (x + r * 0.7 < b.x0 || x - r * 0.7 > b.x1 || z + r * 0.7 < b.z0 || z - r * 0.7 > b.z1) continue;
    if (b.y1 > g) g = b.y1;
  }
  return g;
}
export function ceilingAt(x, z, r, feet, top) {
  let c = Infinity;
  for (const b of nearBoxes(x, z, r + 0.1)) {
    if (b.y0 < feet + 0.5 || b.y0 > top + 0.3) continue;
    if (x + r * 0.7 < b.x0 || x - r * 0.7 > b.x1 || z + r * 0.7 < b.z0 || z - r * 0.7 > b.z1) continue;
    c = Math.min(c, b.y0);
  }
  return c;
}
export function insideBox(p) {
  if (p.y < (Math.abs(p.x) < 84 && Math.abs(p.z) < 84 ? 0.02 : terrainH(p.x, p.z))) return true;
  for (const b of nearBoxes(p.x, p.z, 0.1)) if (p.y > b.y0 && p.y < b.y1 && p.x > b.x0 && p.x < b.x1 && p.z > b.z0 && p.z < b.z1) return b;
  return false;
}
// промінь проти коробок і землі; повертає {t, box, nx, ny, nz}
export const GROUND = { ground: true, nd: false };
export function rayWorld(o, d, maxT, out) {
  let best = maxT, hb = null, ax = -1;
  const ix = 1 / (d.x || 1e-9), iy = 1 / (d.y || 1e-9), iz = 1 / (d.z || 1e-9);
  for (const b of boxes) {
    if (b.dead) continue;
    const t1 = (b.x0 - o.x) * ix, t2 = (b.x1 - o.x) * ix;
    let tmin = t1 < t2 ? t1 : t2, tmax = t1 < t2 ? t2 : t1, a = 0;
    const s1 = (b.y0 - o.y) * iy, s2 = (b.y1 - o.y) * iy, smin = s1 < s2 ? s1 : s2, smax = s1 < s2 ? s2 : s1;
    if (smin > tmin) { tmin = smin; a = 1; } if (smax < tmax) tmax = smax;
    const u1 = (b.z0 - o.z) * iz, u2 = (b.z1 - o.z) * iz, umin = u1 < u2 ? u1 : u2, umax = u1 < u2 ? u2 : u1;
    if (umin > tmin) { tmin = umin; a = 2; } if (umax < tmax) tmax = umax;
    if (tmax >= tmin && tmin > 0 && tmin < best) { best = tmin; hb = b; ax = a; }
  }
  if (d.y < -1e-5) {
    const tg = -o.y / d.y;
    if (tg > 0 && tg < best) { const x = o.x + d.x * tg, z = o.z + d.z * tg; if (Math.abs(x) < 84 && Math.abs(z) < 84) { best = tg; hb = GROUND; ax = 1; } }
  }
  out.t = best; out.box = hb;
  out.nx = ax === 0 ? -Math.sign(d.x) : 0; out.ny = ax === 1 ? (hb === GROUND ? 1 : -Math.sign(d.y)) : 0; out.nz = ax === 2 ? -Math.sign(d.z) : 0;
  return hb;
}
const _r = {};
export function lineOfSight(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, L = Math.hypot(dx, dy, dz);
  _d.set(dx / L, dy / L, dz / L);
  return !rayWorld(a, _d, L - 0.3, _r);
}
const _d = new THREE.Vector3();

/* ---------- навігаційна сітка (потокове поле) ---------- */
const NMIN = -90, NN = 180;
const block = new Uint8Array(NN * NN), dist = new Int32Array(NN * NN), queue = new Int32Array(NN * NN);
function buildNav() {
  block.fill(0);
  for (const b of boxes) {
    // клітинка заблокована, якщо коробка (з запасом) хоч трохи на неї заходить — так тонкі стіни теж видно
    if (!b.nav || b.y0 > 2.6 || b.y1 < 0.35) continue;
    const m = 0.25;
    const i0 = Math.max(0, Math.floor(b.x0 - m - NMIN)), i1 = Math.min(NN - 1, Math.ceil(b.x1 + m - NMIN) - 1);
    const j0 = Math.max(0, Math.floor(b.z0 - m - NMIN)), j1 = Math.min(NN - 1, Math.ceil(b.z1 + m - NMIN) - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) block[j * NN + i] = 1;
  }
  for (let j = 0; j < NN; j++) for (let i = 0; i < NN; i++) if (i < 2 || j < 2 || i > NN - 3 || j > NN - 3) block[j * NN + i] = 1;
}
const cellOf = v => clamp(Math.floor(v - NMIN), 0, NN - 1);
export function updateFlow(tx, tz) {
  dist.fill(0x3fffffff);
  let ti = cellOf(tx), tj = cellOf(tz);
  if (block[tj * NN + ti]) {
    let found = false;
    for (let r = 1; r < 6 && !found; r++) for (let dj = -r; dj <= r && !found; dj++) for (let di = -r; di <= r; di++) {
      const i = ti + di, j = tj + dj; if (i < 0 || j < 0 || i >= NN || j >= NN) continue;
      if (!block[j * NN + i]) { ti = i; tj = j; found = true; break; }
    }
  }
  let h = 0, t = 0;
  queue[t++] = tj * NN + ti; dist[tj * NN + ti] = 0;
  while (h < t) {
    const c = queue[h++], ci = c % NN, cj = (c / NN) | 0, nd = dist[c] + 1;
    if (ci > 0) { const n = c - 1; if (!block[n] && dist[n] > nd) { dist[n] = nd; queue[t++] = n; } }
    if (ci < NN - 1) { const n = c + 1; if (!block[n] && dist[n] > nd) { dist[n] = nd; queue[t++] = n; } }
    if (cj > 0) { const n = c - NN; if (!block[n] && dist[n] > nd) { dist[n] = nd; queue[t++] = n; } }
    if (cj < NN - 1) { const n = c + NN; if (!block[n] && dist[n] > nd) { dist[n] = nd; queue[t++] = n; } }
  }
}
export function flowDir(x, z, out) {
  const i = cellOf(x), j = cellOf(z), c = j * NN + i;
  let best = dist[c], bi = 0, bj = 0;
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
    if (!di && !dj) continue;
    const ni = i + di, nj = j + dj; if (ni < 0 || nj < 0 || ni >= NN || nj >= NN) continue;
    const n = nj * NN + ni; if (block[n]) continue;
    if (di && dj && (block[j * NN + ni] || block[nj * NN + i])) continue;
    const dd = dist[n] + (di && dj ? 0.4 : 0);
    if (dd < best) { best = dd; bi = di; bj = dj; }
  }
  if (!bi && !bj) { out.x = 0; out.z = 0; return dist[c] < 3; }
  const tx = (i + bi + 0.5 + NMIN) - x, tz = (j + bj + 0.5 + NMIN) - z, l = Math.hypot(tx, tz) || 1;
  out.x = tx / l; out.z = tz / l;
  return false;
}
export const navDist = (x, z) => dist[cellOf(z) * NN + cellOf(x)];
