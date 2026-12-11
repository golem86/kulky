// Процедурні текстури: шум, PBR-карти (колір, нормалі, шорсткість) і спрайти ефектів.
import { THREE, clamp, lerp, rand, TAU, renderer } from './core.js';

function mulberry(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
export function makeNoise(seed) {
  const r = mulberry(seed), T = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) T[i] = r();
  return (x, y, px, py = px) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const x0 = ((xi % px) + px) % px, y0 = ((yi % py) + py) % py, x1 = (x0 + 1) % px, y1 = (y0 + 1) % py;
    const a = T[(y0 & 255) * 256 + (x0 & 255)], b = T[(y0 & 255) * 256 + (x1 & 255)];
    const c = T[(y1 & 255) * 256 + (x0 & 255)], d = T[(y1 & 255) * 256 + (x1 & 255)];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}
export const N1 = makeNoise(11), N2 = makeNoise(23), N3 = makeNoise(37), N4 = makeNoise(51);
export function fbm(n, x, y, fx, oct, fy = fx) {
  let s = 0, a = 1, t = 0;
  for (let o = 0; o < oct; o++) { s += a * n(x * fx, y * fy, fx, fy); t += a; a *= 0.5; fx *= 2; fy *= 2; }
  return s / t;
}
export const rng = mulberry(4242);

let aniso = 4;
function dataTex(data, size, srgb) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
// fn(u, v, out): out.h висота, out.r/g/b колір, out.ro шорсткість, out.a прозорість
export function genMaps(size, fn, strength) {
  const n = size * size, H = new Float32Array(n);
  const C = new Uint8Array(n * 4), R = new Uint8Array(n * 4), NM = new Uint8Array(n * 4);
  const o = { h: 0, r: 0, g: 0, b: 0, ro: 0.8, a: 1 };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    o.a = 1; fn(x / size, y / size, o);
    const i = y * size + x, j = i * 4;
    H[i] = o.h;
    C[j] = clamp(o.r, 0, 1) * 255; C[j + 1] = clamp(o.g, 0, 1) * 255; C[j + 2] = clamp(o.b, 0, 1) * 255; C[j + 3] = clamp(o.a, 0, 1) * 255;
    R[j] = R[j + 1] = R[j + 2] = clamp(o.ro, 0.03, 1) * 255; R[j + 3] = 255;
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const l = H[y * size + (x - 1 + size) % size], r = H[y * size + (x + 1) % size];
    const u = H[((y - 1 + size) % size) * size + x], d = H[((y + 1) % size) * size + x];
    const nx = (l - r) * strength, ny = (u - d) * strength, len = Math.hypot(nx, ny, 1), j = (y * size + x) * 4;
    NM[j] = (nx / len * 0.5 + 0.5) * 255; NM[j + 1] = (ny / len * 0.5 + 0.5) * 255; NM[j + 2] = (1 / len * 0.5 + 0.5) * 255; NM[j + 3] = 255;
  }
  return { map: dataTex(C, size, true), normalMap: dataTex(NM, size, false), roughnessMap: dataTex(R, size, false) };
}
export function withRepeat(maps, rx, ry = rx) {
  const out = {};
  for (const k of ['map', 'normalMap', 'roughnessMap']) { const t = maps[k].clone(); t.repeat.set(rx, ry); t.needsUpdate = true; out[k] = t; }
  return out;
}

/* ---------- функції матеріалів ---------- */
const sandFn = (u, v, o) => {
  const big = fbm(N1, u, v, 4, 5), fine = fbm(N2, u, v, 32, 3);
  const rip = Math.sin(TAU * (12 * v + 2.2 * big + 0.8 * N3(u * 8, v * 8, 8))) * 0.5 + 0.5;
  const peb = N4(u * 128, v * 128, 128), p = peb > 0.84 ? (peb - 0.84) / 0.16 : 0;
  o.h = 0.55 * big + 0.2 * fine + 0.1 * rip + 0.4 * p;
  const c = 0.9 + 0.28 * (big - 0.5) + 0.14 * (fine - 0.5) + 0.04 * rip - 0.3 * p;
  o.r = 0.80 * c; o.g = 0.64 * c; o.b = 0.46 * c; o.ro = 0.96 - 0.08 * fine - 0.2 * p;
};
const concFn = (u, v, o) => {
  const b = fbm(N2, u, v, 4, 6), f = N1(u * 128, v * 128, 128), st = fbm(N3, u, v, 2, 4);
  const pit = N4(u * 256, v * 256, 256) > 0.9 ? 1 : 0;
  const su = Math.min(u % 0.5, 0.5 - u % 0.5), sv = Math.min(v % 0.5, 0.5 - v % 0.5);
  const seam = Math.min(su, sv) < 0.003 ? 1 : 0;
  o.h = 0.35 * b + 0.12 * f - 0.5 * seam - 0.3 * pit;
  let c = 0.7 + 0.18 * (b - 0.5) + 0.08 * (f - 0.5) - 0.35 * Math.max(0, st - 0.55) - 0.15 * pit;
  if (seam) c *= 0.62;
  o.r = c; o.g = c * 0.97; o.b = c * 0.92; o.ro = 0.9 + 0.08 * (f - 0.5) - 0.12 * Math.max(0, st - 0.55);
};
const corrFn = paint => (u, v, o) => {
  const ph = (u * 8) % 1;
  const ridge = ph < 0.15 ? ph / 0.15 : ph < 0.5 ? 1 : ph < 0.65 ? 1 - (ph - 0.5) / 0.15 : 0;
  const rust = fbm(N3, u, v, 4, 5), streak = fbm(N1, u, v, 32, 3, 2), dent = fbm(N2, u, v, 2, 3);
  const r = clamp((rust - 0.6) * 4, 0, 1), dirt = clamp((streak - 0.48) * 1.6, 0, 0.5);
  o.h = ridge * 0.9 + 0.15 * dent + 0.05 * r;
  const k = 1 - 0.4 * dirt;
  o.r = lerp(paint[0], 0.40, r) * k; o.g = lerp(paint[1], 0.21, r) * k; o.b = lerp(paint[2], 0.11, r) * k;
  o.ro = lerp(0.5, 0.92, r) + 0.12 * dirt;
};
const woodFn = (u, v, o) => {
  const frame = u < 0.09 || u > 0.91 || v < 0.09 || v > 0.91;
  const plank = Math.floor(v * 5), pv = (v * 5) % 1;
  const gap = !frame && (pv < 0.035 || pv > 0.965);
  const grain = frame && (u < 0.09 || u > 0.91) ? fbm(N1, u, v + 0.3, 32, 3, 2) : fbm(N1, u + plank * 0.37, v, 2, 3, 32);
  const g = Math.sin(TAU * grain * 7) * 0.5 + 0.5, tone = 0.88 + 0.22 * (N2(plank * 3 + 1, 5, 64) - 0.5);
  const knot = N4(u * 16, v * 16, 16) > 0.93 ? 0.6 : 1;
  o.h = (frame ? 0.8 : 0.5) + 0.08 * g; if (gap) o.h = 0.05;
  let c = (0.72 + 0.22 * g) * tone * knot; if (frame) c *= 0.82; if (gap) c *= 0.3;
  o.r = 0.64 * c; o.g = 0.47 * c; o.b = 0.29 * c; o.ro = 0.82 + 0.1 * g;
};
const grainFn = (u, v, o) => {
  const g = fbm(N1, u, v, 2, 4, 32), r = Math.sin(TAU * g * 9) * 0.5 + 0.5;
  o.h = 0.2 * r; const c = 0.75 + 0.25 * r;
  o.r = 0.5 * c; o.g = 0.3 * c; o.b = 0.17 * c; o.ro = 0.55 + 0.15 * r;
};
const barrelFn = (paint, band) => (u, v, o) => {
  const ribs = Math.exp(-Math.pow((v - 0.33) / 0.014, 2)) + Math.exp(-Math.pow((v - 0.67) / 0.014, 2));
  const wear = fbm(N3, u, v, 8, 4), scr = N1(u * 64, v * 4, 64, 4);
  const r = clamp((wear - 0.6) * 4 + (scr > 0.86 ? 0.35 : 0), 0, 1);
  let p = paint;
  if (band && v > 0.43 && v < 0.57) p = Math.floor(u * 24) % 2 ? [0.86, 0.68, 0.08] : [0.08, 0.08, 0.08];
  o.h = ribs * 0.8 + 0.06 * wear;
  o.r = lerp(p[0], 0.38, r); o.g = lerp(p[1], 0.2, r); o.b = lerp(p[2], 0.1, r);
  o.ro = lerp(0.48, 0.9, r);
};
const metalFn = (u, v, o) => {
  const f = fbm(N4, u, v, 8, 4), s = N2(u * 128, v * 4, 128, 4);
  o.h = 0.3 * f; const c = 0.92 + 0.12 * (f - 0.5);
  o.r = o.g = o.b = c; o.ro = 0.5 + 0.3 * (f - 0.5) + (s > 0.82 ? 0.12 : 0);
};
const plasterFn = (u, v, o) => {
  const b = fbm(N1, u, v, 4, 5), f = N2(u * 64, v * 64, 64), crackN = fbm(N3, u, v, 8, 4);
  const crack = Math.abs(crackN - 0.5) < 0.008 ? 1 : 0;
  const bare = fbm(N4, u, v, 4, 4) > 0.64;
  let c, h;
  if (bare) {
    const row = Math.floor(v * 36), bu = (u * 12 + (row % 2) * 0.5) % 1, bv = (v * 36) % 1;
    const mortar = bu < 0.06 || bv < 0.12;
    h = mortar ? 0.1 : 0.35 + 0.05 * f; c = mortar ? 0.55 : 0.62 + 0.15 * (N1(row * 7 + Math.floor(u * 12 + (row % 2) * 0.5), 3, 256) - 0.5);
    o.r = c * 0.78; o.g = c * 0.6; o.b = c * 0.44;
  } else {
    h = 0.6 + 0.12 * b + 0.04 * f - crack * 0.25;
    c = 0.86 + 0.16 * (b - 0.5) + 0.05 * (f - 0.5) - crack * 0.3;
    o.r = c * 0.84; o.g = c * 0.72; o.b = c * 0.56;
  }
  const dirt = smoothstepLow(v);
  o.r *= 1 - dirt * 0.25; o.g *= 1 - dirt * 0.27; o.b *= 1 - dirt * 0.3;
  o.h = h; o.ro = 0.92;
};
function smoothstepLow(v) { const t = clamp((0.18 - (v % 1)) / 0.18, 0, 1); return t * t; }
const roadFn = (u, v, o) => {
  const b = fbm(N2, u, v, 4, 5), f = N4(u * 128, v * 128, 128), gr = N1(u * 256, v * 256, 256);
  const tr = Math.exp(-Math.pow((u - 0.3) / 0.06, 2)) + Math.exp(-Math.pow((u - 0.7) / 0.06, 2));
  const treadMark = tr * (0.5 + 0.5 * Math.sin(v * TAU * 64));
  o.h = 0.3 * b + 0.2 * f + 0.2 * (gr > 0.8 ? 1 : 0) - 0.15 * tr + 0.05 * treadMark;
  const c = 0.6 + 0.2 * (b - 0.5) + 0.1 * (f - 0.5) - 0.12 * tr + (gr > 0.85 ? 0.12 : 0);
  o.r = 0.72 * c; o.g = 0.6 * c; o.b = 0.47 * c; o.ro = 0.9 - 0.15 * tr;
  const edge = Math.min(u, 1 - u), ragged = 0.05 + 0.08 * fbm(N3, u, v, 2, 3, 16);
  o.a = clamp((edge - ragged * 0.5) / ragged, 0, 1);
};
const camoFn = (u, v, o) => {
  const a = fbm(N1, u, v, 4, 4), b = fbm(N2, u + 0.3, v, 4, 4), c = fbm(N3, u, v + 0.6, 8, 3);
  let col = [0.55, 0.5, 0.37];
  if (a > 0.58) col = [0.42, 0.33, 0.22];
  if (b > 0.6) col = [0.36, 0.38, 0.24];
  if (c > 0.66) col = [0.22, 0.2, 0.15];
  const weave = Math.sin(u * TAU * 128) * Math.sin(v * TAU * 128);
  o.h = 0.5 + 0.2 * weave; const k = 0.95 + 0.05 * weave;
  o.r = col[0] * k; o.g = col[1] * k; o.b = col[2] * k; o.ro = 0.9;
};
const fabricFn = col => (u, v, o) => {
  const w = Math.sin(u * TAU * 96) * 0.5 + Math.sin(v * TAU * 96) * 0.5, d = fbm(N3, u, v, 4, 4), s = fbm(N1, u, v, 2, 3, 16);
  o.h = 0.4 + 0.15 * w + 0.2 * d;
  const k = (0.92 + 0.06 * w) * (1 - 0.25 * clamp((d - 0.55) * 3, 0, 1)) * (1 - 0.15 * clamp((s - 0.5) * 2, 0, 1));
  o.r = col[0] * k; o.g = col[1] * k; o.b = col[2] * k; o.ro = 0.95;
};
const rubberFn = (u, v, o) => {
  const blk = (Math.floor(u * 48) + Math.floor(v * 4 + (Math.floor(u * 48) % 2) * 0.5)) % 2;
  const groove = (u * 48) % 1 < 0.15 || Math.abs(v - 0.5) < 0.03;
  o.h = groove ? 0 : 0.6 + 0.1 * blk; const c = groove ? 0.07 : 0.13 + 0.03 * N2(u * 64, v * 8, 64, 8);
  o.r = c; o.g = c; o.b = c * 1.05; o.ro = groove ? 0.95 : 0.8;
};
const paintFn = paint => (u, v, o) => {
  const d = fbm(N3, u, v, 4, 5), s = N1(u * 128, v * 8, 128, 8), mud = clamp((0.35 - (v % 1)) * 3, 0, 1) * fbm(N2, u, v, 8, 3);
  const scr = s > 0.88 ? 1 : 0, rust = clamp((d - 0.68) * 5, 0, 1);
  o.h = 0.4 + 0.1 * d - 0.15 * scr;
  o.r = lerp(lerp(paint[0], 0.6, scr * 0.5), 0.36, rust); o.g = lerp(lerp(paint[1], 0.58, scr * 0.5), 0.2, rust); o.b = lerp(lerp(paint[2], 0.55, scr * 0.5), 0.1, rust);
  o.r = lerp(o.r, 0.5, mud * 0.6); o.g = lerp(o.g, 0.4, mud * 0.6); o.b = lerp(o.b, 0.28, mud * 0.6);
  o.ro = 0.55 + 0.3 * rust + 0.3 * mud;
};
const barkFn = (u, v, o) => {
  const ring = (v * 18 + 0.3 * Math.floor(u * 10) * 0.1) % 1, dia = Math.abs(((u * 10 + v * 18 * 0.5) % 1) - 0.5);
  const n = fbm(N2, u, v, 4, 3, 16);
  o.h = 0.5 + 0.4 * Math.sin(ring * Math.PI) - 0.2 * (dia < 0.05 ? 1 : 0) + 0.1 * n;
  const c = 0.55 + 0.2 * Math.sin(ring * Math.PI) + 0.1 * (n - 0.5);
  o.r = c * 0.6; o.g = c * 0.52; o.b = c * 0.42; o.ro = 0.95;
};

/* ---------- полотна ---------- */
export function canvasTex(size, draw, srgb = true, h = size) {
  const c = document.createElement('canvas'); c.width = size; c.height = h;
  draw(c.getContext('2d'), size, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}
export function radial(ctx, x, y, r, stops) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  for (const [o, c] of stops) g.addColorStop(o, c);
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
}

export const T = {};
export async function buildTextures(progress) {
  if (renderer) aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  await progress(0.03, 'Генерую пісок…');
  T.sand = genMaps(512, sandFn, 9);
  await progress(0.09, 'Генерую бетон…');
  T.conc = genMaps(512, concFn, 7);
  await progress(0.15, 'Штукатурю стіни…');
  T.plaster = genMaps(512, plasterFn, 8);
  await progress(0.21, 'Прокладаю дороги…');
  T.road = genMaps(256, roadFn, 6);
  await progress(0.25, 'Фарбую контейнери…');
  T.corr = [[0.55, 0.15, 0.1], [0.15, 0.28, 0.44], [0.72, 0.36, 0.12], [0.56, 0.57, 0.55], [0.33, 0.36, 0.22]].map(p => genMaps(256, corrFn(p), 10));
  await progress(0.33, 'Збиваю ящики…');
  T.wood = genMaps(256, woodFn, 6);
  T.grain = genMaps(256, grainFn, 3);
  T.barrelOl = genMaps(256, barrelFn([0.3, 0.33, 0.2], false), 8);
  T.barrelRed = genMaps(256, barrelFn([0.62, 0.08, 0.05], true), 8);
  T.metal = genMaps(128, metalFn, 4);
  await progress(0.4, 'Шию тканини…');
  T.camo = genMaps(256, camoFn, 3);
  T.canvas = genMaps(256, fabricFn([0.46, 0.44, 0.3]), 4);
  T.rubber = genMaps(128, rubberFn, 5);
  T.olive = genMaps(256, paintFn([0.3, 0.32, 0.2]), 4);
  T.sandPaint = genMaps(256, paintFn([0.62, 0.53, 0.38]), 4);
  T.bark = genMaps(256, barkFn, 6);

  // спрайти
  T.smoke = canvasTex(128, (c, s) => {
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * TAU, r = Math.random() * s * 0.2;
      radial(c, s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r, s * rand(0.18, 0.32), [[0, 'rgba(255,255,255,0.32)'], [1, 'rgba(255,255,255,0)']]);
    }
  });
  T.flash = canvasTex(128, (c, s) => {
    c.translate(s / 2, s / 2);
    for (let i = 0; i < 6; i++) {
      c.rotate(TAU / 6 + rand(-0.2, 0.2));
      const g = c.createLinearGradient(0, 0, s * 0.48, 0); g.addColorStop(0, 'rgba(255,240,200,1)'); g.addColorStop(1, 'rgba(255,140,40,0)');
      c.fillStyle = g; c.beginPath(); c.moveTo(0, -s * 0.03); c.lineTo(s * rand(0.3, 0.48), 0); c.lineTo(0, s * 0.03); c.fill();
    }
    radial(c, 0, 0, s * 0.3, [[0, 'rgba(255,255,235,1)'], [0.35, 'rgba(255,200,110,0.9)'], [1, 'rgba(255,120,30,0)']]);
  });
  T.fire = canvasTex(128, (c, s) => {
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * TAU, r = Math.random() * s * 0.16;
      radial(c, s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r, s * rand(0.14, 0.3), [[0, 'rgba(255,245,210,0.95)'], [0.35, 'rgba(255,160,60,0.7)'], [1, 'rgba(255,80,10,0)']]);
    }
  });
  T.spark = canvasTex(32, (c, s) => radial(c, s / 2, s / 2, s / 2, [[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(255,220,150,0.8)'], [1, 'rgba(255,150,50,0)']]));
  T.hole = canvasTex(64, (c, s) => {
    radial(c, s / 2, s / 2, s / 2, [[0, 'rgba(10,8,6,1)'], [0.22, 'rgba(15,12,10,0.95)'], [0.4, 'rgba(40,35,30,0.5)'], [1, 'rgba(40,35,30,0)']]);
    c.strokeStyle = 'rgba(20,16,12,0.6)'; c.lineWidth = 1;
    for (let i = 0; i < 7; i++) { const a = Math.random() * TAU; c.beginPath(); c.moveTo(s / 2, s / 2); c.lineTo(s / 2 + Math.cos(a) * s * rand(0.2, 0.45), s / 2 + Math.sin(a) * s * rand(0.2, 0.45)); c.stroke(); }
  });
  T.scorch = canvasTex(128, (c, s) => {
    for (let i = 0; i < 18; i++) { const a = Math.random() * TAU, r = Math.random() * s * 0.2; radial(c, s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r, s * rand(0.15, 0.35), [[0, 'rgba(12,10,8,0.5)'], [1, 'rgba(12,10,8,0)']]); }
  });
  T.rotor = canvasTex(128, (c, s) => {
    radial(c, s / 2, s / 2, s / 2, [[0, 'rgba(30,30,30,0.5)'], [0.85, 'rgba(40,40,40,0.28)'], [0.97, 'rgba(60,60,60,0.35)'], [1, 'rgba(60,60,60,0)']]);
    c.translate(s / 2, s / 2);
    for (let i = 0; i < 2; i++) { c.rotate(Math.PI); c.fillStyle = 'rgba(20,20,20,0.35)'; c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, s * 0.48, -0.25, 0.25); c.fill(); }
  });
  T.rotor.center.set(0.5, 0.5);
  T.sun = canvasTex(128, (c, s) => radial(c, s / 2, s / 2, s / 2, [[0, 'rgba(255,255,255,1)'], [0.12, 'rgba(255,250,235,1)'], [0.16, 'rgba(255,220,160,0.55)'], [0.4, 'rgba(255,170,90,0.12)'], [1, 'rgba(255,140,60,0)']]));
  T.ao = canvasTex(64, (c, s) => {
    const img = c.createImageData(s, s);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const dx = Math.max(0, Math.abs(x + 0.5 - s / 2) - s * 0.25) / (s * 0.25), dy = Math.max(0, Math.abs(y + 0.5 - s / 2) - s * 0.25) / (s * 0.25);
      const d = Math.min(1, Math.hypot(dx, dy)); const a = Math.pow(1 - d, 2) * 0.62;
      const i = (y * s + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 0; img.data[i + 3] = a * 255;
    }
    c.putImageData(img, 0, 0);
  });
  T.ring = canvasTex(128, (c, s) => radial(c, s / 2, s / 2, s / 2, [[0, 'rgba(255,255,255,0)'], [0.55, 'rgba(255,255,255,0)'], [0.72, 'rgba(255,255,255,0.9)'], [0.8, 'rgba(255,255,255,0.25)'], [1, 'rgba(255,255,255,0)']]));
  T.leaf = canvasTex(256, (c, s, h) => {
    c.strokeStyle = '#4c5a26'; c.lineWidth = 5; c.beginPath(); c.moveTo(s / 2, h); c.lineTo(s / 2, 0); c.stroke();
    for (let i = 0; i < 46; i++) {
      const y = h - (i + 1) * (h / 48), len = s * 0.48 * Math.sin((i + 2) / 50 * Math.PI) * rand(0.85, 1);
      for (const sgn of [-1, 1]) {
        const g = c.createLinearGradient(s / 2, y, s / 2 + sgn * len, y - len * 0.5);
        g.addColorStop(0, '#5a6b2a'); g.addColorStop(1, rand(0, 1) < 0.25 ? '#8a7a3a' : '#6f8034');
        c.strokeStyle = g; c.lineWidth = rand(3, 5); c.beginPath(); c.moveTo(s / 2, y); c.quadraticCurveTo(s / 2 + sgn * len * 0.5, y - len * 0.15, s / 2 + sgn * len, y - len * 0.45); c.stroke();
      }
    }
  }, true, 512);
  T.grass = canvasTex(128, (c, s) => {
    for (let i = 0; i < 38; i++) {
      const x = s / 2 + rand(-s * 0.32, s * 0.32), hgt = s * rand(0.45, 0.98), bend = rand(-s * 0.18, s * 0.18);
      c.strokeStyle = `hsl(${rand(38, 52)},${rand(30, 45)}%,${rand(42, 62)}%)`; c.lineWidth = rand(1.5, 3);
      c.beginPath(); c.moveTo(x, s); c.quadraticCurveTo(x + bend * 0.3, s - hgt * 0.6, x + bend, s - hgt); c.stroke();
    }
  });
  T.pad = canvasTex(1024, (c, s) => {
    c.lineWidth = s * 0.035; c.strokeStyle = '#e8b420';
    c.beginPath(); c.arc(s / 2, s / 2, s * 0.4, 0, TAU); c.stroke();
    c.fillStyle = '#efece4';
    const w = s * 0.07, hh = s * 0.42;
    c.fillRect(s * 0.33, s / 2 - hh / 2, w, hh); c.fillRect(s * 0.6, s / 2 - hh / 2, w, hh); c.fillRect(s * 0.33, s / 2 - w / 2, s * 0.34, w);
    const img = c.getImageData(0, 0, s, s), d = img.data;
    for (let y = 0; y < s; y += 1) for (let x = 0; x < s; x++) {
      const i = (y * s + x) * 4; if (!d[i + 3]) continue;
      const wv = fbm(N2, x / s, y / s, 8, 4), sp = N4(x / 4, y / 4, 256);
      d[i + 3] = clamp((wv - 0.32) * 3, 0, 1) * (sp > 0.8 ? 0.2 : 1) * 235;
    }
    c.putImageData(img, 0, 0);
  });
  T.cross = canvasTex(128, (c, s) => {
    c.fillStyle = '#f2f0ea'; c.fillRect(0, 0, s, s);
    c.fillStyle = '#d42a20'; c.fillRect(s * 0.38, s * 0.16, s * 0.24, s * 0.68); c.fillRect(s * 0.16, s * 0.38, s * 0.68, s * 0.24);
  });
  T.ammoLabel = canvasTex(128, (c, s) => {
    c.fillStyle = '#4a4f2e'; c.fillRect(0, 0, s, s);
    c.fillStyle = '#d9b42a'; c.fillRect(0, s * 0.42, s, s * 0.16);
    c.fillStyle = '#e8e2c8'; c.font = `bold ${s * 0.16}px sans-serif`; c.textAlign = 'center'; c.fillText('AMMO', s / 2, s * 0.32);
  });
}
