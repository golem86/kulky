// «Рубіж» — 3D-шутер від першої особи для телефона.
// Уся графіка генерується кодом: процедурні PBR-текстури, атмосферне небо,
// тіні від сонця, відблиски з карти оточення, світіння (bloom) і частинки.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;
const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

/* ---------- налаштування ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* немає сховища */ } }
};
const QUALITY = {
  high: { pr: 2, shadow: 2048, bloom: true, msaa: 4 },
  medium: { pr: 1.5, shadow: 1024, bloom: true, msaa: 0 },
  low: { pr: 1, shadow: 1024, bloom: false, msaa: 0 }
};
const settings = {
  quality: QUALITY[store.get('rb-quality', 'high')] ? store.get('rb-quality', 'high') : 'high',
  sens: clamp(Number(store.get('rb-sens', 1)) || 1, 0.4, 2.5),
  sound: store.get('rb-sound', true) !== false
};
let best = Number(store.get('rb-best', 0)) || 0;

/* ---------- шум і процедурні текстури ---------- */
function mulberry(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function makeNoise(seed) {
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
const N1 = makeNoise(11), N2 = makeNoise(23), N3 = makeNoise(37), N4 = makeNoise(51);
function fbm(n, x, y, fx, oct, fy = fx) {
  let s = 0, a = 1, t = 0;
  for (let o = 0; o < oct; o++) { s += a * n(x * fx, y * fy, fx, fy); t += a; a *= 0.5; fx *= 2; fy *= 2; }
  return s / t;
}

let maxAniso = 4;
function dataTex(data, size, srgb) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.anisotropy = maxAniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
// fn(u, v, out) заповнює висоту h, колір r,g,b і шорсткість ro
function genMaps(size, fn, strength) {
  const n = size * size, H = new Float32Array(n);
  const C = new Uint8Array(n * 4), R = new Uint8Array(n * 4), NM = new Uint8Array(n * 4);
  const o = { h: 0, r: 0, g: 0, b: 0, ro: 0.8 };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    fn(x / size, y / size, o);
    const i = y * size + x, j = i * 4;
    H[i] = o.h;
    C[j] = clamp(o.r, 0, 1) * 255; C[j + 1] = clamp(o.g, 0, 1) * 255; C[j + 2] = clamp(o.b, 0, 1) * 255; C[j + 3] = 255;
    R[j] = R[j + 1] = R[j + 2] = clamp(o.ro, 0.02, 1) * 255; R[j + 3] = 255;
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const l = H[y * size + (x - 1 + size) % size], r = H[y * size + (x + 1) % size];
    const u = H[((y - 1 + size) % size) * size + x], d = H[((y + 1) % size) * size + x];
    const nx = (l - r) * strength, ny = (u - d) * strength, len = Math.hypot(nx, ny, 1), j = (y * size + x) * 4;
    NM[j] = (nx / len * 0.5 + 0.5) * 255; NM[j + 1] = (ny / len * 0.5 + 0.5) * 255; NM[j + 2] = (1 / len * 0.5 + 0.5) * 255; NM[j + 3] = 255;
  }
  return { map: dataTex(C, size, true), normalMap: dataTex(NM, size, false), roughnessMap: dataTex(R, size, false) };
}
function withRepeat(maps, rx, ry = rx) {
  const out = {};
  for (const k of ['map', 'normalMap', 'roughnessMap']) { const t = maps[k].clone(); t.repeat.set(rx, ry); t.needsUpdate = true; out[k] = t; }
  return out;
}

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
const barrelFn = (paint, band) => (u, v, o) => {
  const ribs = Math.exp(-Math.pow((v - 0.33) / 0.014, 2)) + Math.exp(-Math.pow((v - 0.67) / 0.014, 2));
  const wear = fbm(N3, u, v, 8, 4), scr = N1(u * 64, v * 4, 64, 4);
  const r = clamp((wear - 0.6) * 4, 0, 1) + (scr > 0.86 ? 0.35 : 0);
  let p = paint;
  if (band && v > 0.43 && v < 0.57) p = Math.floor(u * 24) % 2 ? [0.86, 0.68, 0.08] : [0.08, 0.08, 0.08];
  o.h = ribs * 0.8 + 0.06 * wear;
  o.r = lerp(p[0], 0.38, clamp(r, 0, 1)); o.g = lerp(p[1], 0.2, clamp(r, 0, 1)); o.b = lerp(p[2], 0.1, clamp(r, 0, 1));
  o.ro = lerp(0.48, 0.9, clamp(r, 0, 1));
};
const metalFn = (u, v, o) => {
  const f = fbm(N4, u, v, 8, 4), s = N2(u * 128, v * 4, 128, 4);
  o.h = 0.3 * f; const c = 0.92 + 0.12 * (f - 0.5);
  o.r = o.g = o.b = c; o.ro = 0.5 + 0.3 * (f - 0.5) + (s > 0.82 ? 0.12 : 0);
};

function canvasTex(size, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function radial(ctx, x, y, r, stops) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  for (const [o, c] of stops) g.addColorStop(o, c);
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
}

/* ---------- рендерер, сцена, камера ---------- */
const canvas = $('cv');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
} catch (e) {
  $('loadtxt').textContent = 'Цей пристрій не підтримує 3D-графіку (WebGL).';
  throw e;
}
maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.82;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, 1, 0.08, 4000);
camera.rotation.order = 'YXZ';
const wScene = new THREE.Scene();
const wCam = new THREE.PerspectiveCamera(58, 1, 0.01, 20);
wCam.rotation.order = 'YXZ';

const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 6.5), THREE.MathUtils.degToRad(212));
const SKY = { turbidity: 6, rayleigh: 2.4, mieCoefficient: 0.0028, mieDirectionalG: 0.74, cloudCoverage: 0.3, cloudDensity: 0.5, cloudElevation: 0.55 };
function makeSky(scale) {
  const s = new Sky(); s.scale.setScalar(scale);
  const u = s.material.uniforms;
  for (const k in SKY) if (u[k]) u[k].value = SKY[k];
  u.sunPosition.value.copy(sunDir);
  return s;
}
const sky = makeSky(3000);
sky.material.uniforms.showSunDisc.value = 0;
scene.add(sky);
// власне сонце: керована яскравість, щоб світіння не засліплювало весь екран
const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({ color: new THREE.Color(1, 0.84, 0.6).multiplyScalar(2.1), fog: false, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true }));
sunSprite.scale.setScalar(150); sunSprite.position.copy(sunDir).multiplyScalar(1800);
scene.add(sunSprite);
scene.fog = new THREE.Fog(0xc99f7e, 50, 600);

const sun = new THREE.DirectionalLight(0xffb878, 4.2);
sun.castShadow = true;
sun.shadow.camera.left = -42; sun.shadow.camera.right = 42; sun.shadow.camera.top = 42; sun.shadow.camera.bottom = -42;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 300;
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);
scene.add(new THREE.HemisphereLight(0x9fb8ff, 0x7a5638, 0.22));

const muzzleLight = new THREE.PointLight(0xffb066, 0, 10, 2);
const boomLights = [new THREE.PointLight(0xff8a3a, 0, 30, 2), new THREE.PointLight(0xff8a3a, 0, 30, 2)];
scene.add(muzzleLight, ...boomLights);

const wSun = new THREE.DirectionalLight(0xffb878, 2.8);
const wMuzzle = new THREE.PointLight(0xffb066, 0, 1.5, 2);
wScene.add(wSun, wSun.target, wMuzzle, new THREE.HemisphereLight(0xb8ccff, 0x8a6040, 0.9));

/* ---------- стан ---------- */
const solids = [];        // що можна прострелити
const colliders = [];     // прямокутники для руху {x0,x1,z0,z1,h}
const ARENA = 54.2;
const player = { pos: new THREE.Vector3(0, 0, 6), yaw: 0, pitch: 0, hp: 100, ammo: 30, reloading: 0, lastHit: 0, bob: 0, heat: 0, fireCd: 0, dead: false };
const MAG = 30;
let state = 'loading', wave = 0, kills = 0, score = 0, toSpawn = 0, maxAlive = 3, spawnT = 0, waveBreak = 0, timeNow = 0, deadT = 0;
let shake = 0;
const drones = [], bolts = [], explosives = [];
let gun, gunParts = {};

function addCollider(x, z, sx, sz, rot, h) {
  const swap = Math.abs(Math.sin(rot)) > 0.5, hx = (swap ? sz : sx) / 2, hz = (swap ? sx : sz) / 2;
  const c = { x0: x - hx, x1: x + hx, z0: z - hz, z1: z + hz, h, dead: false };
  colliders.push(c); return c;
}
function planarUV(geo, tile) {
  const p = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ax >= ay && ax >= az) { u = p.getZ(i); v = p.getY(i); } else if (ay >= az) { u = p.getX(i); v = p.getZ(i); } else { u = p.getX(i); v = p.getY(i); }
    uv.setXY(i, u / tile, v / tile);
  }
  uv.needsUpdate = true;
  return geo;
}
function terrainH(x, z) {
  const d = Math.max(Math.abs(x), Math.abs(z)), k = smooth(62, 160, d);
  if (k <= 0) return 0;
  const n = fbm(N1, x / 1600 + 0.5, z / 1600 + 0.5, 16, 5);
  return k * (6 + 34 * (n - 0.45)) + Math.max(0, d - 260) * 0.06;
}
const sprites = {};
const mats = {};

/* ---------- побудова світу ---------- */
async function buildWorld(progress) {
  await progress(0.04, 'Генерую пісок…');
  const sandMaps = genMaps(512, sandFn, 9);
  await progress(0.16, 'Генерую бетон…');
  const concMaps = genMaps(512, concFn, 7);
  await progress(0.28, 'Фарбую контейнери…');
  const paints = [[0.55, 0.15, 0.1], [0.15, 0.28, 0.44], [0.72, 0.36, 0.12], [0.56, 0.57, 0.55], [0.33, 0.36, 0.22]];
  const corr = paints.map((p, i) => genMaps(256, corrFn(p), 10 + i * 0));
  await progress(0.42, 'Збиваю ящики…');
  const wood = genMaps(256, woodFn, 6);
  const barrelOl = genMaps(256, barrelFn([0.3, 0.33, 0.2], false), 8);
  const barrelRed = genMaps(256, barrelFn([0.62, 0.08, 0.05], true), 8);
  const metal = genMaps(128, metalFn, 4);
  mats.metal = metal;

  // спрайти ефектів
  sprites.smoke = canvasTex(128, (c, s) => {
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * TAU, r = Math.random() * s * 0.2;
      radial(c, s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r, s * rand(0.18, 0.32), [[0, 'rgba(255,255,255,0.32)'], [1, 'rgba(255,255,255,0)']]);
    }
  });
  sprites.flash = canvasTex(128, (c, s) => {
    c.translate(s / 2, s / 2);
    for (let i = 0; i < 6; i++) {
      c.rotate(TAU / 6 + rand(-0.2, 0.2));
      const g = c.createLinearGradient(0, 0, s * 0.48, 0); g.addColorStop(0, 'rgba(255,240,200,1)'); g.addColorStop(1, 'rgba(255,140,40,0)');
      c.fillStyle = g; c.beginPath(); c.moveTo(0, -s * 0.03); c.lineTo(s * rand(0.3, 0.48), 0); c.lineTo(0, s * 0.03); c.fill();
    }
    radial(c, 0, 0, s * 0.3, [[0, 'rgba(255,255,235,1)'], [0.35, 'rgba(255,200,110,0.9)'], [1, 'rgba(255,120,30,0)']]);
  });
  sprites.fire = canvasTex(128, (c, s) => {
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * TAU, r = Math.random() * s * 0.16;
      radial(c, s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r, s * rand(0.16, 0.3), [[0, 'rgba(255,240,190,0.9)'], [0.4, 'rgba(255,150,50,0.6)'], [1, 'rgba(255,80,10,0)']]);
    }
  });
  sunSprite.material.map = canvasTex(128, (c, s) => radial(c, s / 2, s / 2, s / 2, [[0, 'rgba(255,255,255,1)'], [0.12, 'rgba(255,250,235,1)'], [0.16, 'rgba(255,220,160,0.55)'], [0.4, 'rgba(255,170,90,0.12)'], [1, 'rgba(255,140,60,0)']]));
  sunSprite.material.needsUpdate = true;
  sprites.spark = canvasTex(32, (c, s) => radial(c, s / 2, s / 2, s / 2, [[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(255,220,150,0.8)'], [1, 'rgba(255,150,50,0)']]));
  sprites.hole = canvasTex(64, (c, s) => {
    radial(c, s / 2, s / 2, s / 2, [[0, 'rgba(10,8,6,1)'], [0.22, 'rgba(15,12,10,0.95)'], [0.4, 'rgba(40,35,30,0.5)'], [1, 'rgba(40,35,30,0)']]);
    c.strokeStyle = 'rgba(20,16,12,0.6)'; c.lineWidth = 1;
    for (let i = 0; i < 7; i++) { const a = Math.random() * TAU; c.beginPath(); c.moveTo(s / 2, s / 2); c.lineTo(s / 2 + Math.cos(a) * s * rand(0.2, 0.45), s / 2 + Math.sin(a) * s * rand(0.2, 0.45)); c.stroke(); }
  });
  sprites.rotor = canvasTex(128, (c, s) => {
    radial(c, s / 2, s / 2, s / 2, [[0, 'rgba(30,30,30,0.5)'], [0.85, 'rgba(40,40,40,0.28)'], [0.97, 'rgba(60,60,60,0.35)'], [1, 'rgba(60,60,60,0)']]);
    c.translate(s / 2, s / 2);
    for (let i = 0; i < 2; i++) {
      c.rotate(Math.PI);
      c.fillStyle = 'rgba(20,20,20,0.35)';
      c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, s * 0.48, -0.25, 0.25); c.fill();
    }
  });
  const padTex = canvasTex(1024, (c, s) => {
    c.lineWidth = s * 0.035; c.strokeStyle = '#e8b420';
    c.beginPath(); c.arc(s / 2, s / 2, s * 0.4, 0, TAU); c.stroke();
    c.fillStyle = '#efece4';
    const w = s * 0.07, h = s * 0.42;
    c.fillRect(s * 0.33, s / 2 - h / 2, w, h); c.fillRect(s * 0.6, s / 2 - h / 2, w, h); c.fillRect(s * 0.33, s / 2 - w / 2, s * 0.34, w);
    // знос фарби
    const img = c.getImageData(0, 0, s, s), d = img.data;
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const i = (y * s + x) * 4; if (!d[i + 3]) continue;
      const wv = fbm(N2, x / s, y / s, 8, 5), sp = N4(x / 4, y / 4, 256);
      d[i + 3] = clamp((wv - 0.32) * 3, 0, 1) * (sp > 0.8 ? 0.2 : 1) * 235;
    }
    c.putImageData(img, 0, 0);
  });

  await progress(0.55, 'Насипаю дюни…');
  // земля з дюнами
  const tg = new THREE.PlaneGeometry(1400, 1400, 200, 200); tg.rotateX(-Math.PI / 2);
  const tp = tg.attributes.position, cols = new Float32Array(tp.count * 3);
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i), z = tp.getZ(i);
    tp.setY(i, terrainH(x, z));
    const c = 0.82 + 0.34 * (fbm(N2, x / 1600 + 0.5, z / 1600 + 0.5, 64, 3) - 0.5);
    cols[i * 3] = c; cols[i * 3 + 1] = c * 0.98; cols[i * 3 + 2] = c * 0.95;
  }
  tg.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  tg.computeVertexNormals();
  const ground = new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ ...withRepeat(sandMaps, 1400 / 6), vertexColors: true, roughness: 1 }));
  ground.receiveShadow = true;
  scene.add(ground);

  // камені в дюнах
  const rockGeo = new THREE.IcosahedronGeometry(1, 2), rp = rockGeo.attributes.position;
  for (let i = 0; i < rp.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(rp, i), k = 0.75 + 0.5 * N3(v.x * 2 + 9, v.z * 2 + 9 + v.y, 256);
    rp.setXYZ(i, v.x * k, v.y * k * 0.7, v.z * k);
  }
  rockGeo.computeVertexNormals(); planarUV(rockGeo, 3);
  const rocks = new THREE.InstancedMesh(rockGeo, new THREE.MeshStandardMaterial({ ...concMaps, color: 0xa08a70 }), 90);
  const dm = new THREE.Object3D();
  for (let i = 0; i < 90; i++) {
    const a = Math.random() * TAU, r = rand(66, 300), x = Math.cos(a) * r, z = Math.sin(a) * r, s = rand(0.6, 4.5) * (r > 120 ? 2 : 1);
    dm.position.set(x, terrainH(x, z) - s * 0.25, z); dm.rotation.set(rand(-0.3, 0.3), Math.random() * TAU, rand(-0.3, 0.3)); dm.scale.set(s * rand(0.8, 1.4), s, s * rand(0.8, 1.3));
    dm.updateMatrix(); rocks.setMatrixAt(i, dm.matrix);
  }
  rocks.castShadow = rocks.receiveShadow = true;
  scene.add(rocks);

  await progress(0.64, 'Будую базу…');
  const concMat = new THREE.MeshStandardMaterial({ ...concMaps, color: 0xc4bcb0 });

  // гелімайданчик
  const pad = new THREE.Mesh(planarUV(new THREE.BoxGeometry(18, 0.12, 18).translate(0, 0.06, 0), 4), concMat);
  pad.receiveShadow = true; scene.add(pad); solids.push(pad);
  const mark = new THREE.Mesh(new THREE.PlaneGeometry(15, 15).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: padTex, transparent: true, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false }));
  mark.position.y = 0.121; mark.receiveShadow = true; scene.add(mark);

  // Т-подібні бетонні стіни по периметру
  const wallGeo = mergeGeometries([
    planarUV(new THREE.BoxGeometry(1.5, 3.4, 0.3).translate(0, 2.0, 0), 4),
    planarUV(new THREE.BoxGeometry(1.5, 0.55, 1.2).translate(0, 0.275, 0), 4)
  ]);
  const wallPos = [];
  for (let t = -55; t <= 55.01; t += 1.54) { wallPos.push([t, -56, 0], [t, 56, 0], [-56, t, Math.PI / 2], [56, t, Math.PI / 2]); }
  const walls = new THREE.InstancedMesh(wallGeo, concMat, wallPos.length);
  const tint = new THREE.Color();
  wallPos.forEach(([x, z, r], i) => {
    dm.position.set(x, 0, z); dm.rotation.set(0, r + rand(-0.015, 0.015), 0); dm.scale.set(1, 1, 1); dm.updateMatrix();
    walls.setMatrixAt(i, dm.matrix); walls.setColorAt(i, tint.setScalar(rand(0.86, 1.04)));
  });
  walls.castShadow = walls.receiveShadow = true; scene.add(walls); solids.push(walls);

  // контейнери
  const contGeo = planarUV(new THREE.BoxGeometry(6.06, 2.59, 2.44).translate(0, 1.295, 0), 2);
  const contMats = corr.map(m => new THREE.MeshStandardMaterial({ ...m, metalness: 0.35 }));
  const corners = [], bars = [];
  const CONT = [
    [-30, -22, 0, 0, 0], [-30, -22, 0, 1, 1], [-36, 8, Math.PI / 2, 0, 1], [24, -32, 0, 0, 2], [24, -29.5, 0, 0, 3],
    [34, 16, Math.PI / 2, 0, 4], [34, 16, Math.PI / 2, 1, 0], [-12, 34, 0, 0, 3], [12, 38, 0, 0, 0], [41, -6, 0, 0, 1],
    [-44, -40, Math.PI / 2, 0, 2], [-44, -36.5, Math.PI / 2, 0, 4]
  ];
  const tmpM = new THREE.Matrix4(), offM = new THREE.Matrix4();
  for (const [x, z, rot, lvl, ci] of CONT) {
    const m = new THREE.Mesh(contGeo, contMats[ci]);
    m.position.set(x + (lvl ? rand(-0.15, 0.15) : 0), lvl * 2.59, z); m.rotation.y = rot + (lvl ? rand(-0.04, 0.04) : 0);
    m.castShadow = m.receiveShadow = true; scene.add(m); solids.push(m);
    m.updateMatrixWorld();
    for (const sx of [-2.98, 2.98]) for (const sy of [0.09, 2.5]) for (const sz of [-1.17, 1.17]) corners.push(tmpM.copy(m.matrixWorld).multiply(offM.makeTranslation(sx, sy, sz)).clone());
    for (const bz of [-0.95, -0.35, 0.35, 0.95]) bars.push(tmpM.copy(m.matrixWorld).multiply(offM.makeTranslation(3.06, 1.3, bz)).clone());
    if (!lvl) addCollider(x, z, 6.06, 2.44, rot, 2.59); else colliders[colliders.length - 1].h = 5.18;
  }
  const steelDark = new THREE.MeshStandardMaterial({ color: 0x2d2b29, metalness: 0.7, roughness: 0.55, ...metal });
  const cornerIM = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2, 0.18, 0.2), steelDark, corners.length);
  corners.forEach((m, i) => cornerIM.setMatrixAt(i, m)); cornerIM.castShadow = true; scene.add(cornerIM);
  const barIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.025, 0.025, 2.4, 8), steelDark, bars.length);
  bars.forEach((m, i) => barIM.setMatrixAt(i, m)); barIM.castShadow = true; scene.add(barIM);

  // бетонні блоки
  const prof = new THREE.Shape([[-0.3, 0], [0.3, 0], [0.3, 0.08], [0.13, 0.33], [0.1, 0.81], [-0.1, 0.81], [-0.13, 0.33], [-0.3, 0.08]].map(([a, b]) => new THREE.Vector2(a, b)));
  const jerseyGeo = planarUV(new THREE.ExtrudeGeometry(prof, { depth: 3, bevelEnabled: false }).translate(0, 0, -1.5).rotateY(Math.PI / 2), 4);
  const JER = [[-8, -14, 0], [-4.9, -14, 0], [14, -10, Math.PI / 2], [14, -13.1, Math.PI / 2], [-18, 14, 0], [20, 6, 0], [6, 20, Math.PI / 2],
    [-26, -4, Math.PI / 2], [0, -30, 0], [3.1, -30, 0], [-40, 24, 0], [44, 36, 0], [-22, -44, 0], [30, 44, Math.PI / 2], [-48, 2, Math.PI / 2]];
  const jer = new THREE.InstancedMesh(jerseyGeo, concMat, JER.length);
  JER.forEach(([x, z, r], i) => {
    dm.position.set(x, 0, z); dm.rotation.set(0, r + rand(-0.05, 0.05), 0); dm.updateMatrix();
    jer.setMatrixAt(i, dm.matrix); jer.setColorAt(i, tint.setScalar(rand(0.82, 1.02)));
    addCollider(x, z, 3.05, 0.62, r, 0.81);
  });
  jer.castShadow = jer.receiveShadow = true; scene.add(jer); solids.push(jer);

  // ящики
  const CR = [[10, -18, 0], [11.3, -18, 0], [10.6, -18.1, 1], [-16, -30, 0], [-16, -31.3, 0], [-14.7, -30.2, 0], [28, 26, 0], [28, 27.3, 0], [28.1, 26.6, 1],
    [-28, 28, 0], [-6, 10, 0], [-6, 11.3, 0], [-6.1, 10.6, 1], [44, -30, 0], [18, 30, 0], [-38, -18, 0], [-36.8, -18, 0]];
  const crates = new THREE.InstancedMesh(new THREE.BoxGeometry(1.25, 1.25, 1.25).translate(0, 0.625, 0), new THREE.MeshStandardMaterial({ ...wood }), CR.length);
  CR.forEach(([x, z, l], i) => {
    dm.position.set(x, l * 1.25, z); dm.rotation.set(0, rand(-0.2, 0.2), 0); dm.updateMatrix(); crates.setMatrixAt(i, dm.matrix);
    if (!l) addCollider(x, z, 1.3, 1.3, 0, 1.25);
  });
  crates.castShadow = crates.receiveShadow = true; scene.add(crates); solids.push(crates);

  // бочки
  const barrelGeo = new THREE.CylinderGeometry(0.29, 0.29, 0.88, 28, 1).translate(0, 0.44, 0);
  const BR = [[18, -22], [18.7, -22.4], [18.3, -21.3], [-22, 20], [-22.7, 20.5], [38, -24], [38.6, -24.6], [37.5, -24.9], [-38, -12], [8, 26], [8.6, 26.5], [-30, 40]];
  const barrels = new THREE.InstancedMesh(barrelGeo, new THREE.MeshStandardMaterial({ ...barrelOl, metalness: 0.45 }), BR.length);
  BR.forEach(([x, z], i) => { dm.position.set(x, 0, z); dm.rotation.set(0, Math.random() * TAU, 0); dm.updateMatrix(); barrels.setMatrixAt(i, dm.matrix); addCollider(x, z, 0.6, 0.6, 0, 0.88); });
  barrels.castShadow = barrels.receiveShadow = true; scene.add(barrels); solids.push(barrels);
  const redMat = new THREE.MeshStandardMaterial({ ...barrelRed, metalness: 0.45 });
  for (const [x, z] of [[-9.5, -15.2], [15.4, 6.9], [-34.6, 6.2], [26, -30.6], [-12, 32.4], [40, 13]]) {
    const b = new THREE.Mesh(barrelGeo, redMat); b.position.set(x, 0, z); b.rotation.y = Math.random() * TAU;
    b.castShadow = b.receiveShadow = true; b.userData.explosive = true; scene.add(b); solids.push(b);
    explosives.push({ mesh: b, col: addCollider(x, z, 0.6, 0.6, 0, 0.88), alive: true });
  }

  // мішки з піском
  const bagGeo = new THREE.SphereGeometry(0.5, 14, 9).scale(0.6, 0.17, 0.34);
  planarUV(bagGeo, 1.5);
  const SB = [[0, 17, 0], [-20, -8, 0], [30, 0, Math.PI / 2], [-6, -40, 0], [42, -42, 0], [-46, 30, Math.PI / 2], [22, -12, 0]];
  const bagMat = new THREE.MeshStandardMaterial({ ...withRepeat(sandMaps, 1), color: 0xc9b58c, roughness: 1 });
  const bagM = [];
  for (const [x, z, r] of SB) {
    for (let l = 0; l < 6; l++) for (let k = 0; k < 6; k++) for (const dz of [-0.17, 0.17]) {
      const lx = -1.4 + k * 0.56 + (l % 2 ? 0.28 : 0); if (lx > 1.55) continue;
      dm.position.set(lx, 0.085 + l * 0.15, dz); dm.rotation.set(rand(-0.05, 0.05), rand(-0.12, 0.12), rand(-0.06, 0.06)); dm.scale.setScalar(rand(0.94, 1.06)); dm.updateMatrix();
      const w = new THREE.Matrix4().makeRotationY(r).setPosition(x, 0, z).multiply(dm.matrix);
      bagM.push(w);
    }
    addCollider(x, z, 3.3, 0.75, r, 0.9);
  }
  const bags = new THREE.InstancedMesh(bagGeo, bagMat, bagM.length);
  bagM.forEach((m, i) => { bags.setMatrixAt(i, m); bags.setColorAt(i, tint.setRGB(rand(0.88, 1.05), rand(0.88, 1.02), rand(0.85, 1))); });
  bags.castShadow = bags.receiveShadow = true; scene.add(bags); solids.push(bags);
  dm.scale.set(1, 1, 1);

  // ліхтарні стовпи
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x6d6f70, metalness: 0.8, roughness: 0.45, ...metal });
  const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.86, 0.6).multiplyScalar(5) });
  for (const [x, z] of [[-48, -48], [48, -48], [48, 48], [-4, 50]]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 9.5, 12).translate(0, 4.75, 0), poleMat);
    pole.position.set(x, 0, z); pole.castShadow = true; scene.add(pole); solids.push(pole);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.2, 0.45), poleMat); head.position.set(x, 9.55, z); head.castShadow = true; scene.add(head);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.04, 0.36), lampMat); lamp.position.set(x, 9.43, z); scene.add(lamp);
    addCollider(x, z, 0.35, 0.35, 0, 9.5);
  }

  // спостережна вежа
  const tw = new THREE.Group(); tw.position.set(-44, 0, 44);
  const woodMat = new THREE.MeshStandardMaterial({ ...wood, color: 0xb8a58a });
  for (const [lx, lz] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 6.2, 0.22).translate(0, 3.1, 0), steelDark); leg.position.set(lx, 0, lz); tw.add(leg);
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.3, 0.12).translate(0, 7.35, 0), steelDark); post.position.set(lx * 1.05, 0, lz * 1.05); tw.add(post);
    addCollider(-44 + lx, 44 + lz, 0.3, 0.3, 0, 6);
  }
  for (const r of [0, Math.PI / 2]) for (const s of [-1, 1]) {
    const br = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.08, 0.08), steelDark);
    br.position.set(r ? s * 1.6 : 0, 3, r ? 0 : s * 1.6); br.rotation.set(0, r, 0.95); tw.add(br);
    const wall = new THREE.Mesh(planarUV(new THREE.BoxGeometry(3.7, 1.1, 0.08), 1.5), woodMat);
    wall.position.set(r ? s * 1.82 : 0, 6.85, r ? 0 : s * 1.82); wall.rotation.y = r; tw.add(wall);
  }
  const deck = new THREE.Mesh(planarUV(new THREE.BoxGeometry(3.8, 0.18, 3.8), 1.5), woodMat); deck.position.y = 6.3; tw.add(deck);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.14, 4.5), contMats[4]); roof.position.y = 8.55; roof.rotation.z = 0.06; tw.add(roof);
  tw.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; solids.push(o); } });
  scene.add(tw);

  // небо для відблисків (карта оточення)
  await progress(0.74, 'Налаштовую світло…');
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene(), envSky = makeSky(50);
  envSky.material.uniforms.showSunDisc.value = 0;
  envScene.add(envSky);
  const envRT = pmrem.fromScene(envScene, 0, 0.1, 100);
  scene.environment = envRT.texture; scene.environmentIntensity = 0.5;
  wScene.environment = envRT.texture; wScene.environmentIntensity = 0.6;
  pmrem.dispose();

  await progress(0.8, 'Збираю дрони…');
  buildDronePool();
  buildGun();
  buildEffects();
}

/* ---------- дрони ---------- */
let droneGeo;
const droneMats = {};
function buildDronePool() {
  const body = [], dark = [], metalG = [], glass = [], eye = [], navR = [], navG = [], rotor = [];
  body.push(new THREE.SphereGeometry(0.42, 28, 16).scale(1, 0.42, 1.28));
  body.push(new THREE.SphereGeometry(0.28, 24, 12, 0, TAU, 0, Math.PI / 2).scale(1, 0.62, 1.35).translate(0, 0.12, -0.04));
  for (const a of [Math.PI / 4, -Math.PI / 4]) dark.push(new THREE.BoxGeometry(1.45, 0.05, 0.08).rotateY(a).translate(0, 0.03, 0));
  const tips = [[0.51, 0.51], [-0.51, 0.51], [0.51, -0.51], [-0.51, -0.51]];
  for (const [x, z] of tips) {
    metalG.push(new THREE.CylinderGeometry(0.075, 0.085, 0.13, 16).translate(x, 0.1, z));
    dark.push(new THREE.CylinderGeometry(0.02, 0.02, 0.05, 8).translate(x, 0.18, z));
    rotor.push(new THREE.CircleGeometry(0.34, 32).rotateX(-Math.PI / 2).translate(x, 0.2, z));
    (x > 0 ? navG : navR).push(new THREE.SphereGeometry(0.025, 8, 6).translate(x * 1.14, 0.03, z * 1.14));
  }
  for (const s of [-1, 1]) {
    dark.push(new THREE.CylinderGeometry(0.018, 0.018, 0.9, 8).rotateX(Math.PI / 2).translate(s * 0.28, -0.32, 0));
    for (const zz of [-0.25, 0.25]) dark.push(new THREE.CylinderGeometry(0.014, 0.014, 0.2, 6).rotateZ(s * 0.35).translate(s * 0.25, -0.22, zz));
  }
  dark.push(new THREE.CylinderGeometry(0.028, 0.03, 0.42, 10).rotateX(Math.PI / 2).translate(0, -0.17, 0.3));
  dark.push(new THREE.BoxGeometry(0.16, 0.08, 0.2).translate(0, -0.15, 0.12));
  glass.push(new THREE.SphereGeometry(0.13, 20, 14).translate(0, -0.02, 0.5));
  eye.push(new THREE.SphereGeometry(0.065, 14, 10).translate(0, -0.02, 0.585));
  droneGeo = { body: mergeGeometries(body), dark: mergeGeometries(dark), metal: mergeGeometries(metalG), glass: mergeGeometries(glass), eye: mergeGeometries(eye), navR: mergeGeometries(navR), navG: mergeGeometries(navG), rotor: mergeGeometries(rotor) };
  droneMats.body = new THREE.MeshStandardMaterial({ color: 0x585e57, metalness: 0.45, roughness: 0.5, ...mats.metal });
  droneMats.dark = new THREE.MeshStandardMaterial({ color: 0x18191a, metalness: 0.3, roughness: 0.55 });
  droneMats.metal = new THREE.MeshStandardMaterial({ color: 0xa4a8ad, metalness: 1, roughness: 0.28 });
  droneMats.glass = new THREE.MeshStandardMaterial({ color: 0x040404, metalness: 0.1, roughness: 0.04 });
  droneMats.eye = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.06, 0.03).multiplyScalar(9) });
  droneMats.navR = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.05, 0.05).multiplyScalar(6) });
  droneMats.navG = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.1, 1, 0.2).multiplyScalar(5) });
  sprites.rotor.center.set(0.5, 0.5);
  droneMats.rotor = new THREE.MeshBasicMaterial({ map: sprites.rotor, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  for (let i = 0; i < 9; i++) {
    const g = new THREE.Group(), bodyMat = droneMats.body.clone();
    const parts = [[droneGeo.body, bodyMat], [droneGeo.dark, droneMats.dark], [droneGeo.metal, droneMats.metal], [droneGeo.glass, droneMats.glass], [droneGeo.eye, droneMats.eye], [droneGeo.navR, droneMats.navR], [droneGeo.navG, droneMats.navG], [droneGeo.rotor, droneMats.rotor]];
    for (const [geo, mat] of parts) {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = mat !== droneMats.rotor && !mat.isMeshBasicMaterial;
      g.add(m);
    }
    g.scale.setScalar(1.45); g.visible = false; scene.add(g);
    drones.push({ g, bodyMat, alive: false, hp: 100, vel: new THREE.Vector3(), alt: 5, pref: 15, orbit: 1, orbitSpd: 0.3, fireT: 2, flash: 0, ph: Math.random() * 10, yaw: 0, demo: false });
  }
}

/* ---------- зброя ---------- */
function buildGun() {
  const M = mats.metal;
  const tan = new THREE.MeshStandardMaterial({ color: 0x8e7d60, metalness: 0.08, roughness: 0.78, ...M });
  const steel = new THREE.MeshStandardMaterial({ color: 0x3b3e42, metalness: 0.95, roughness: 0.3 });
  const parts = { black: [], tan: [], steel: [] };
  const box = (k, w, h, d, x, y, z, rx = 0) => parts[k].push((Math.min(w, h, d) > 0.02 ? new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.22) : new THREE.BoxGeometry(w, h, d).toNonIndexed()).rotateX(rx).translate(x, y, z));
  const cyl = (k, r1, r2, h, x, y, z, seg = 16, open = false) => parts[k].push(new THREE.CylinderGeometry(r1, r2, h, seg, 1, open).toNonIndexed().rotateX(Math.PI / 2).translate(x, y, z));
  box('black', 0.06, 0.085, 0.36, 0, 0, 0);
  for (let i = 0; i < 13; i++) box('black', 0.05, 0.012, 0.016, 0, 0.049, -0.17 + i * 0.026);
  box('tan', 0.068, 0.072, 0.3, 0, -0.004, -0.33);
  for (let i = 0; i < 5; i++) { box('black', 0.07, 0.014, 0.034, 0, 0.006, -0.23 - i * 0.05); }
  for (let i = 0; i < 9; i++) box('black', 0.05, 0.012, 0.016, 0, 0.038, -0.24 - i * 0.026);
  cyl('steel', 0.011, 0.011, 0.24, 0, 0.004, -0.58);
  cyl('black', 0.018, 0.018, 0.065, 0, 0.004, -0.71, 12);
  for (const z of [-0.695, -0.715, -0.735]) box('black', 0.04, 0.008, 0.006, 0, 0.004, z);
  box('black', 0.052, 0.05, 0.09, 0, -0.065, -0.05);
  box('black', 0.034, 0.11, 0.046, 0, -0.095, 0.11, -0.35);
  box('black', 0.012, 0.008, 0.07, 0, -0.06, 0.045);
  cyl('black', 0.017, 0.017, 0.17, 0, 0.002, 0.26);
  box('tan', 0.046, 0.075, 0.15, 0, -0.016, 0.335);
  box('black', 0.05, 0.1, 0.02, 0, -0.022, 0.415);
  box('black', 0.042, 0.01, 0.03, 0, 0.042, 0.17);
  box('black', 0.008, 0.03, 0.05, 0.032, 0.01, 0.06);
  box('black', 0.036, 0.022, 0.055, 0, 0.066, -0.03);
  parts.black.push(new THREE.CylinderGeometry(0.018, 0.018, 0.07, 24, 1, true).toNonIndexed().rotateX(Math.PI / 2).translate(0, 0.092, -0.03));
  parts.black.push(new THREE.CylinderGeometry(0.017, 0.02, 0.09, 12).toNonIndexed().translate(0, -0.08, -0.37));
  gun = new THREE.Group();
  const inner = new THREE.Group(); gun.add(inner);
  for (const k of ['black', 'tan', 'steel']) {
    const mesh = new THREE.Mesh(mergeGeometries(parts[k]), k === 'black' ? new THREE.MeshStandardMaterial({ color: 0x303336, metalness: 0.7, roughness: 0.36, ...M, side: THREE.DoubleSide }) : k === 'tan' ? tan : steel);
    inner.add(mesh);
  }
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.17, 0.072).translate(0, -0.085, 0), tan);
  mag.rotation.x = 0.2; mag.position.set(0, -0.08, -0.05); inner.add(mag);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0018, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.05, 0.05).multiplyScalar(12) }));
  dot.position.set(0, 0.092, -0.05); inner.add(dot);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.017, 24), new THREE.MeshStandardMaterial({ color: 0x5a8a9a, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.25, depthWrite: false }));
  lens.position.set(0, 0.092, -0.062); inner.add(lens);
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0.004, -0.75); inner.add(muzzle);
  const eject = new THREE.Object3D(); eject.position.set(0.04, 0.02, 0.02); inner.add(eject);
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: sprites.flash, color: new THREE.Color(2.5, 2.1, 1.6), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  flash.scale.setScalar(0.2); flash.position.copy(muzzle.position).z -= 0.04; flash.visible = false; inner.add(flash);
  const flashSide = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.09), new THREE.MeshBasicMaterial({ map: sprites.flash, color: new THREE.Color(2.5, 2.0, 1.4), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, side: THREE.DoubleSide }));
  flashSide.rotation.y = Math.PI / 2; flashSide.position.set(0, 0.004, -0.86); flashSide.visible = false; inner.add(flashSide);
  gunParts = { inner, mag, muzzle, eject, flash, flashSide };
  gun.traverse(o => { if (o.isMesh) o.frustumCulled = false; });
  wScene.add(gun);
}

/* ---------- ефекти ---------- */
const FX = { sparks: null, sp: [], puffs: [], debris: [], decals: [], tracers: [], shells: [] };
let decalIdx = 0;
function buildEffects() {
  const N = 400, geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3).fill(-9999), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  FX.sparks = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.09, map: sprites.spark, vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
  FX.sparks.frustumCulled = false; scene.add(FX.sparks);
  for (let i = 0; i < N; i++) FX.sp.push({ p: new THREE.Vector3(0, -9999, 0), v: new THREE.Vector3(), life: 0, max: 1, c: new THREE.Color() });
  for (let i = 0; i < 70; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: sprites.smoke, transparent: true, depthWrite: false }));
    s.visible = false; scene.add(s);
    FX.puffs.push({ s, v: new THREE.Vector3(), life: 0, max: 1, s0: 1, s1: 2, a: 1, fire: false });
  }
  const debGeo = new THREE.BoxGeometry(1, 1, 1);
  for (let i = 0; i < 40; i++) {
    const m = new THREE.Mesh(debGeo, i % 3 ? droneMats.dark : droneMats.body);
    m.castShadow = true; m.visible = false; scene.add(m);
    FX.debris.push({ m, v: new THREE.Vector3(), w: new THREE.Vector3(), life: 0 });
  }
  const decMat = new THREE.MeshStandardMaterial({ map: sprites.hole, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -4 });
  const decGeo = new THREE.PlaneGeometry(0.13, 0.13);
  for (let i = 0; i < 70; i++) { const d = new THREE.Mesh(decGeo, decMat); d.visible = false; scene.add(d); FX.decals.push(d); }
  const trGeo = new THREE.BoxGeometry(0.012, 0.012, 1).translate(0, 0, -0.5);
  for (let i = 0; i < 10; i++) {
    const t = new THREE.Mesh(trGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.75, 0.4).multiplyScalar(6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    t.visible = false; t.frustumCulled = false; scene.add(t); FX.tracers.push({ m: t, life: 0 });
  }
  const shellGeo = new THREE.CylinderGeometry(0.0055, 0.0055, 0.045, 10);
  const brass = new THREE.MeshStandardMaterial({ color: 0xd4a648, metalness: 1, roughness: 0.28 });
  for (let i = 0; i < 18; i++) { const m = new THREE.Mesh(shellGeo, brass); m.visible = false; scene.add(m); FX.shells.push({ m, v: new THREE.Vector3(), w: new THREE.Vector3(), life: 0 }); }
  const boltGeo = new THREE.SphereGeometry(0.08, 10, 8).scale(1, 1, 4.5);
  const boltMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.1, 0.05).multiplyScalar(10) });
  for (let i = 0; i < 24; i++) { const m = new THREE.Mesh(boltGeo, boltMat); m.visible = false; scene.add(m); bolts.push({ m, v: new THREE.Vector3(), life: 0, from: new THREE.Vector3() }); }
}
function spark(p, n, speed, col, life = 0.5, up = 0) {
  for (let k = 0; k < n; k++) {
    const s = FX.sp.find(q => q.life <= 0); if (!s) return;
    s.p.copy(p); s.v.set(rand(-1, 1), rand(-1, 1) + up, rand(-1, 1)).normalize().multiplyScalar(speed * rand(0.3, 1));
    s.life = s.max = life * rand(0.5, 1); s.c.copy(col);
  }
}
function puff(p, opt) {
  const f = FX.puffs.find(q => q.life <= 0); if (!f) return;
  f.s.position.copy(p); f.v.copy(opt.v || new THREE.Vector3(0, 0.5, 0));
  f.life = f.max = opt.life; f.s0 = opt.s0; f.s1 = opt.s1; f.a = opt.a ?? 0.8; f.fire = !!opt.fire;
  const m = f.s.material;
  m.blending = f.fire ? THREE.AdditiveBlending : THREE.NormalBlending;
  m.map = f.fire ? sprites.fire : sprites.smoke;
  m.color.copy(opt.color || new THREE.Color(0.5, 0.47, 0.42));
  m.rotation = Math.random() * TAU; m.needsUpdate = true;
  f.s.scale.setScalar(f.s0); f.s.visible = true;
}
function decal(p, n) {
  const d = FX.decals[decalIdx++ % FX.decals.length];
  d.position.copy(p).addScaledVector(n, 0.012); d.lookAt(_v1.copy(p).add(n)); d.rotateZ(Math.random() * TAU);
  d.scale.setScalar(rand(0.8, 1.2)); d.visible = true;
}
function tracer(a, b) {
  const t = FX.tracers.find(q => q.life <= 0); if (!t) return;
  const len = a.distanceTo(b);
  t.m.position.copy(a); t.m.lookAt(b); t.m.rotateY(Math.PI); t.m.scale.set(1, 1, Math.min(len, 60));
  t.life = 0.06; t.m.material.opacity = 1; t.m.visible = true;
}
function explosion(p, big) {
  const L = boomLights.find(l => l.intensity < 1) || boomLights[0];
  L.position.copy(p); L.intensity = big ? 2600 : 1600; L.userData.t = 0;
  for (let i = 0; i < (big ? 9 : 6); i++) puff(_v1.copy(p).add(_v2.set(rand(-0.6, 0.6), rand(-0.3, 0.6), rand(-0.6, 0.6))), { fire: true, life: rand(0.25, 0.5), s0: 0.6, s1: big ? rand(3.5, 5) : rand(2.5, 3.6), color: new THREE.Color(2.2, 1.5, 0.9), v: _v2.set(rand(-1, 1), rand(0.5, 2), rand(-1, 1)).clone() });
  for (let i = 0; i < (big ? 10 : 7); i++) puff(_v1.copy(p).add(_v2.set(rand(-0.8, 0.8), rand(-0.2, 0.8), rand(-0.8, 0.8))), { life: rand(2, 3.6), s0: 1, s1: big ? rand(5, 8) : rand(4, 6), a: 0.75, color: new THREE.Color(0.17, 0.16, 0.15), v: _v2.set(rand(-0.6, 0.6), rand(0.8, 1.8), rand(-0.6, 0.6)).clone() });
  spark(p, big ? 60 : 40, big ? 16 : 12, new THREE.Color(1, 0.6, 0.25), 0.9, 0.3);
  for (let i = 0; i < (big ? 10 : 8); i++) {
    const d = FX.debris.find(q => q.life <= 0); if (!d) break;
    d.m.position.copy(p); d.m.scale.set(rand(0.05, 0.18), rand(0.03, 0.08), rand(0.05, 0.2));
    d.v.set(rand(-1, 1), rand(0.2, 1.4), rand(-1, 1)).normalize().multiplyScalar(rand(4, 11)); d.w.set(rand(-10, 10), rand(-10, 10), rand(-10, 10));
    d.life = rand(3, 5); d.m.visible = true;
  }
  const dist = p.distanceTo(camera.position);
  shake = Math.max(shake, clamp((big ? 18 : 10) / (dist + 1), 0, 1.2));
  sExplosion(dist, big);
}

/* ---------- звук ---------- */
let ac = null, master, noiseBuf, humGain, humOsc;
function audioInit() {
  if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    master = ac.createGain(); master.gain.value = settings.sound ? 0.8 : 0; master.connect(ac.destination);
    noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const wind = ac.createBufferSource(); wind.buffer = noiseBuf; wind.loop = true;
    const wf = ac.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 380;
    const wg = ac.createGain(); wg.gain.value = 0.06; wind.connect(wf); wf.connect(wg); wg.connect(master); wind.start();
    humGain = ac.createGain(); humGain.gain.value = 0;
    const hf = ac.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 900; hf.connect(humGain); humGain.connect(master);
    humOsc = [ac.createOscillator(), ac.createOscillator()];
    humOsc[0].type = humOsc[1].type = 'sawtooth'; humOsc[0].frequency.value = 118; humOsc[1].frequency.value = 123.5;
    for (const o of humOsc) { o.connect(hf); o.start(); }
  } catch (e) { ac = null; }
}
function noise(t, dur, f0, f1, gain, type = 'lowpass', q = 0.8) {
  const s = ac.createBufferSource(); s.buffer = noiseBuf; s.playbackRate.value = rand(0.9, 1.1);
  const f = ac.createBiquadFilter(); f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = ac.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  s.connect(f); f.connect(g); g.connect(master); s.start(t, Math.random()); s.stop(t + dur + 0.05);
}
function tone(t, dur, f0, f1, gain, type = 'sine') {
  const o = ac.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = ac.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
}
const S = fn => (...a) => { if (!ac || !settings.sound) return; try { fn(ac.currentTime, ...a); } catch (e) { /* ignore */ } };
const sGun = S(t => { noise(t, 0.12, 8000, 900, 0.55); tone(t, 0.11, 150, 45, 0.7); noise(t + 0.02, 0.5, 900, 200, 0.12); });
const sExplosion = S((t, dist, big) => { const g = clamp(14 / (dist + 4), 0.08, 1) * (big ? 1.2 : 1); noise(t, 1.4, 1600, 60, 0.9 * g); tone(t, 0.9, 70, 25, 1.1 * g); noise(t + 0.05, 2.2, 400, 80, 0.25 * g); });
const sLaser = S((t, dist) => { const g = clamp(10 / (dist + 3), 0.03, 0.35); tone(t, 0.16, 1500, 260, g, 'square'); tone(t, 0.2, 700, 120, g * 0.6, 'sawtooth'); });
const sHurt = S(t => { noise(t, 0.25, 500, 80, 0.7); tone(t, 0.2, 90, 40, 0.6); });
const sHit = S(t => { tone(t, 0.06, 2200, 1400, 0.12, 'triangle'); });
const sClick = S(t => { noise(t, 0.03, 4000, 3000, 0.25, 'highpass'); });
const sReload = S(t => { noise(t + 0.15, 0.05, 3000, 1500, 0.35, 'bandpass', 2); noise(t + 0.9, 0.06, 2500, 1200, 0.4, 'bandpass', 2); noise(t + 1.35, 0.05, 4000, 2000, 0.45, 'bandpass', 2); });

/* ---------- керування ---------- */
const input = { mx: 0, my: 0, fire: false, keys: {} };
const ptr = new Map();
let joyId = null, lookId = null, fireId = null;
const joyEl = $('joy'), knobEl = $('knob'), touchEl = $('touch');
const joy = { x: 0, y: 0 };
const TOUCH_SENS = 0.0058, MOUSE_SENS = 0.0022;
function look(dx, dy, s) {
  player.yaw -= dx * s * settings.sens;
  player.pitch = clamp(player.pitch - dy * s * settings.sens, -1.35, 1.35);
}
touchEl.addEventListener('pointerdown', e => {
  if (state !== 'play') return;
  e.preventDefault();
  if (e.pointerType === 'mouse') {
    if (!document.pointerLockElement && touchEl.requestPointerLock) { try { const r = touchEl.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (err) { /* ignore */ } }
    if (e.button === 0) input.fire = true;
    return;
  }
  ptr.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (e.clientX < innerWidth * 0.45 && joyId === null) {
    joyId = e.pointerId; joy.x = e.clientX; joy.y = e.clientY;
    joyEl.style.transform = `translate(${joy.x - 60}px,${joy.y - 60}px)`; joyEl.classList.add('on'); knobEl.style.transform = '';
  } else if (lookId === null) lookId = e.pointerId;
});
$('fireBtn').addEventListener('pointerdown', e => {
  if (state !== 'play') return;
  e.preventDefault(); e.stopPropagation();
  fireId = e.pointerId; ptr.set(e.pointerId, { x: e.clientX, y: e.clientY }); input.fire = true; $('fireBtn').classList.add('on');
});
$('reloadBtn').addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); startReload(); });
addEventListener('pointermove', e => {
  if (e.pointerType === 'mouse') { if (document.pointerLockElement && state === 'play') look(e.movementX, e.movementY, MOUSE_SENS); return; }
  const p = ptr.get(e.pointerId); if (!p) return;
  if (e.pointerId === joyId) {
    let dx = e.clientX - joy.x, dy = e.clientY - joy.y; const l = Math.hypot(dx, dy), R = 55;
    if (l > R) { dx *= R / l; dy *= R / l; }
    input.mx = dx / R; input.my = dy / R; knobEl.style.transform = `translate(${dx}px,${dy}px)`;
  } else if (e.pointerId === lookId || e.pointerId === fireId) {
    look(e.clientX - p.x, e.clientY - p.y, TOUCH_SENS);
  }
  p.x = e.clientX; p.y = e.clientY;
}, { passive: true });
function endPtr(e) {
  if (e.pointerType === 'mouse') { if (e.button === 0) input.fire = false; return; }
  ptr.delete(e.pointerId);
  if (e.pointerId === joyId) { joyId = null; input.mx = input.my = 0; joyEl.classList.remove('on'); }
  if (e.pointerId === lookId) lookId = null;
  if (e.pointerId === fireId) { fireId = null; input.fire = false; $('fireBtn').classList.remove('on'); }
}
addEventListener('pointerup', endPtr); addEventListener('pointercancel', endPtr);
addEventListener('keydown', e => { input.keys[e.code] = true; if (e.code === 'KeyR') startReload(); if (e.code === 'Escape' && state === 'play') pauseGame(); });
addEventListener('keyup', e => { input.keys[e.code] = false; });
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && state === 'play' && !touchSeen) pauseGame(); });
let touchSeen = false;
if (matchMedia('(pointer: coarse)').matches) { touchSeen = true; document.body.classList.add('touch'); }
addEventListener('touchstart', () => { touchSeen = true; document.body.classList.add('touch'); }, { passive: true, once: true });
document.addEventListener('touchmove', e => { if (state === 'play') e.preventDefault(); }, { passive: false });
document.addEventListener('gesturestart', e => e.preventDefault());

/* ---------- ігрова логіка ---------- */
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _m4 = new THREE.Matrix4();
const ray = new THREE.Raycaster();
const eye = new THREE.Vector3();

function collide(p, r) {
  for (const c of colliders) {
    if (c.dead) continue;
    const cx = clamp(p.x, c.x0, c.x1), cz = clamp(p.z, c.z0, c.z1), dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
    if (d2 < r * r) {
      if (d2 > 1e-6) { const d = Math.sqrt(d2); p.x = cx + dx / d * r; p.z = cz + dz / d * r; }
      else { const ox = Math.min(p.x - c.x0, c.x1 - p.x), oz = Math.min(p.z - c.z0, c.z1 - p.z); if (ox < oz) p.x = p.x - c.x0 < c.x1 - p.x ? c.x0 - r : c.x1 + r; else p.z = p.z - c.z0 < c.z1 - p.z ? c.z0 - r : c.z1 + r; }
    }
  }
  p.x = clamp(p.x, -ARENA, ARENA); p.z = clamp(p.z, -ARENA, ARENA);
}
function insideSolid(p) {
  if (p.y < 0.02) return true;
  for (const c of colliders) if (!c.dead && p.y < c.h && p.x > c.x0 && p.x < c.x1 && p.z > c.z0 && p.z < c.z1) return true;
  return Math.abs(p.x) > 55.7 && Math.abs(p.x) < 56.3 && p.y < 3.7 && Math.abs(p.z) < 56.3 || Math.abs(p.z) > 55.7 && Math.abs(p.z) < 56.3 && p.y < 3.7 && Math.abs(p.x) < 56.3;
}

function startReload() {
  if (state !== 'play' || player.reloading > 0 || player.ammo === MAG) return;
  player.reloading = 1.6; sReload(); $('ammo').classList.add('rl');
}
function fire() {
  if (player.reloading > 0) return;
  if (player.ammo <= 0) { sClick(); player.fireCd = 0.25; startReload(); return; }
  player.ammo--; player.fireCd = 1 / 9.5; player.heat = Math.min(1, player.heat + 0.12);
  updateAmmo();
  const spread = 0.004 + player.heat * 0.022 + Math.hypot(input.mx, input.my) * 0.01;
  camera.getWorldDirection(_v1);
  _v1.x += rand(-spread, spread); _v1.y += rand(-spread, spread); _v1.z += rand(-spread, spread); _v1.normalize();
  const origin = camera.position;
  // дрони
  let bestT = Infinity, hitDrone = null;
  for (const d of drones) {
    if (!d.alive) continue;
    _v2.subVectors(d.g.position, origin); const t = _v2.dot(_v1); if (t < 0) continue;
    const d2 = _v2.lengthSq() - t * t; const R = 1.05;
    if (d2 < R * R) { const th = t - Math.sqrt(R * R - d2); if (th < bestT) { bestT = th; hitDrone = d; } }
  }
  ray.set(origin, _v1); ray.far = 260;
  const hits = ray.intersectObjects(solids, false);
  let wHit = hits.find(h => h.object.visible);
  let gT = Infinity;
  if (_v1.y < -1e-4) { gT = -origin.y / _v1.y; _v3.copy(origin).addScaledVector(_v1, gT); if (Math.abs(_v3.x) > 56 || Math.abs(_v3.z) > 56) gT = Infinity; }
  if (wHit && wHit.distance > gT) wHit = null;
  const muzzleW = gunParts.muzzle.getWorldPosition(new THREE.Vector3());
  let end;
  if (hitDrone && bestT < (wHit ? wHit.distance : Infinity) && bestT < gT) {
    end = origin.clone().addScaledVector(_v1, bestT);
    hitDrone.hp -= 34; hitDrone.flash = 1;
    spark(end, 10, 7, new THREE.Color(1, 0.75, 0.4), 0.35);
    showHit(hitDrone.hp <= 0); sHit();
    if (hitDrone.hp <= 0) killDrone(hitDrone);
  } else if (wHit) {
    end = wHit.point.clone();
    const n = wHit.face ? wHit.face.normal.clone() : new THREE.Vector3(0, 1, 0);
    if (wHit.instanceId != null) { wHit.object.getMatrixAt(wHit.instanceId, _m4); n.transformDirection(_m4); }
    n.transformDirection(wHit.object.matrixWorld);
    if (wHit.object.userData.explosive) { blowBarrel(wHit.object); }
    else {
      decal(end, n);
      spark(end, 6, 4, new THREE.Color(1, 0.7, 0.35), 0.3, 0.6);
      puff(end, { life: 0.7, s0: 0.15, s1: 0.8, a: 0.6, color: new THREE.Color(0.62, 0.58, 0.52), v: n.clone().multiplyScalar(0.6) });
    }
  } else if (gT < Infinity) {
    end = origin.clone().addScaledVector(_v1, gT);
    puff(end, { life: 1, s0: 0.25, s1: 1.2, a: 0.7, color: new THREE.Color(0.72, 0.6, 0.45), v: new THREE.Vector3(0, 0.7, 0) });
    spark(end, 3, 3, new THREE.Color(0.9, 0.7, 0.45), 0.25, 1);
  } else end = origin.clone().addScaledVector(_v1, 200);
  tracer(muzzleW, end);
  // віддача
  player.pitch = Math.min(1.35, player.pitch + 0.009 + player.heat * 0.004); player.yaw += rand(-0.004, 0.004);
  gunState.kick = 1;
  gunParts.flash.visible = gunParts.flashSide.visible = true; gunParts.flash.material.rotation = Math.random() * TAU;
  gunParts.flash.scale.setScalar(rand(0.17, 0.26)); gunState.flashT = 0.045;
  muzzleLight.position.copy(muzzleW); muzzleLight.intensity = 60; wMuzzle.intensity = 2.5;
  // гільза
  const sh = FX.shells.find(q => q.life <= 0) || FX.shells[0];
  gunParts.eject.getWorldPosition(sh.m.position);
  _v2.set(1, 0, 0).applyQuaternion(camera.quaternion).multiplyScalar(rand(1.8, 2.6)); _v2.y += rand(1.4, 2.2);
  sh.v.copy(_v2); sh.w.set(rand(-20, 20), rand(-20, 20), rand(-20, 20)); sh.life = 2.5; sh.m.visible = true;
  sGun();
}
function blowBarrel(mesh) {
  const e = explosives.find(x => x.mesh === mesh); if (!e || !e.alive) return;
  e.alive = false; e.col.dead = true; mesh.visible = false;
  const p = mesh.position.clone().setY(0.6);
  explosion(p, true);
  for (const d of drones) if (d.alive && d.g.position.distanceTo(p) < 8) { d.hp = 0; killDrone(d); }
  const pd = _v1.copy(player.pos).setY(1).distanceTo(p);
  if (pd < 6) damage(70 * (1 - pd / 6), p);
  for (const o of explosives) if (o.alive && o.mesh.position.distanceTo(mesh.position) < 3) setTimeout(() => blowBarrel(o.mesh), 180);
}
function killDrone(d) {
  if (!d.alive) return;
  d.alive = false; d.g.visible = false;
  explosion(d.g.position.clone(), false);
  if (!d.demo) { kills++; score += 100; updateTop(); }
}
function spawnDrone(demo = false) {
  const d = drones.find(q => !q.alive); if (!d) return null;
  const a = Math.random() * TAU, r = demo ? 20 : 80;
  d.g.position.set(Math.cos(a) * r, demo ? 7 : rand(12, 18), Math.sin(a) * r);
  d.vel.set(0, 0, 0); d.alive = true; d.demo = demo; d.hp = 100; d.flash = 0;
  d.alt = rand(4.3, 8); d.pref = rand(11, 20); d.orbit = Math.random() < 0.5 ? -1 : 1; d.orbitSpd = rand(0.18, 0.4);
  d.fireT = rand(1.5, 3); d.ph = Math.random() * 10; d.g.visible = true;
  return d;
}
function damage(n, from) {
  if (player.dead || state !== 'play') return;
  player.hp -= n; player.lastHit = timeNow; sHurt();
  vig = Math.min(1, vig + n / 40);
  if (from) {
    const ang = Math.atan2(from.x - player.pos.x, from.z - player.pos.z);
    const rel = ang - (player.yaw + Math.PI);
    $('dmgdir').style.transform = `translate(-50%,-50%) rotate(${-rel}rad)`; $('dmgdir').style.opacity = 1; dmgDirT = 1.2;
  }
  shake = Math.max(shake, 0.25);
  if (player.hp <= 0) { player.hp = 0; die(); }
  updateHP();
}
function droneFire(d) {
  const b = bolts.find(q => q.life <= 0); if (!b) return;
  const from = _v1.set(0, -0.25, 0.8).applyQuaternion(d.g.quaternion).add(d.g.position);
  const target = _v2.copy(player.pos).setY(1.2);
  const dist = from.distanceTo(target);
  const pv = _v3.set(input.mx, 0, input.my).multiplyScalar(5.5).applyAxisAngle(new THREE.Vector3(0, 1, 0), player.yaw);
  target.addScaledVector(pv, dist / 26 * rand(0, 0.9));
  const inacc = 0.6 + dist * 0.035;
  target.x += rand(-inacc, inacc); target.y += rand(-inacc * 0.5, inacc * 0.5); target.z += rand(-inacc, inacc);
  b.m.position.copy(from); b.from.copy(from); b.v.subVectors(target, from).normalize().multiplyScalar(26); b.life = 4;
  b.m.lookAt(target); b.m.visible = true;
  sLaser(dist);
}
function nextWave() {
  wave++; toSpawn = 1 + wave * 2; maxAlive = Math.min(2 + wave, 8); spawnT = 1.2;
  banner(`Хвиля ${wave}`, wave === 1 ? 'Дрони наближаються' : `Дронів: ${toSpawn}`);
  updateTop();
}

/* ---------- HUD ---------- */
let vig = 0, dmgDirT = 0, hitT = 0, bannerT = 0;
function updateHP() { $('hpfill').style.width = player.hp + '%'; $('hptxt').textContent = Math.ceil(player.hp); $('hp').classList.toggle('low', player.hp < 35); }
function updateAmmo() { $('ammoN').textContent = player.ammo; $('ammo').classList.toggle('low', player.ammo <= 8); }
function updateTop() { $('wave').textContent = `Хвиля ${wave}`; $('kills').textContent = kills; }
function showHit(kill) { const h = $('hitm'); h.classList.toggle('kill', kill); h.style.opacity = 1; hitT = kill ? 0.35 : 0.15; }
function banner(t, s) { $('bannerT').textContent = t; $('bannerS').textContent = s || ''; $('banner').classList.add('on'); bannerT = 2.4; }

/* ---------- стани гри ---------- */
function show(id) { for (const o of ['loading', 'menu', 'pause', 'over']) $(o).hidden = o !== id; $('hud').hidden = !(id === null || id === 'pause'); }
function resetWorld() {
  for (const d of drones) { d.alive = false; d.g.visible = false; }
  for (const b of bolts) { b.life = 0; b.m.visible = false; }
  for (const e of explosives) { e.alive = true; e.col.dead = false; e.mesh.visible = true; }
  for (const d of FX.decals) d.visible = false;
}
function startGame() {
  audioInit();
  resetWorld();
  Object.assign(player, { hp: 100, ammo: MAG, reloading: 0, heat: 0, fireCd: 0, dead: false, yaw: 0, pitch: 0, lastHit: -10 });
  player.pos.set(0, 0, 6);
  gunState.lastYaw = 0; gunState.lastPitch = 0;
  ptr.clear(); joyId = lookId = fireId = null; input.mx = input.my = 0; input.fire = false; joyEl.classList.remove('on'); $('fireBtn').classList.remove('on');
  wave = 0; kills = 0; score = 0; vig = 0;
  updateHP(); updateAmmo(); $('ammo').classList.remove('rl');
  state = 'play'; show(null);
  nextWave();
  if (!touchSeen && touchEl.requestPointerLock) { try { const r = touchEl.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* ignore */ } }
}
function pauseGame() {
  if (state !== 'play') return;
  state = 'paused'; input.fire = false; joyId = lookId = fireId = null; input.mx = input.my = 0; ptr.clear(); joyEl.classList.remove('on');
  if (humGain) humGain.gain.value = 0;
  show('pause');
}
function resumeGame() { state = 'play'; show(null); audioInit(); last = performance.now(); if (!touchSeen && touchEl.requestPointerLock) { try { const r = touchEl.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* ignore */ } } }
function toMenu() { state = 'menu'; resetWorld(); show('menu'); spawnDemo(); if (document.pointerLockElement) document.exitPointerLock(); }
function die() {
  player.dead = true; state = 'dead'; deadT = 0; input.fire = false;
  if (document.pointerLockElement) document.exitPointerLock();
  const rec = score > best; if (rec) { best = score; store.set('rb-best', best); }
  $('oScore').textContent = score; $('oKills').textContent = kills; $('oWave').textContent = wave;
  $('oBest').textContent = rec ? 'Новий рекорд!' : `Рекорд: ${best}`; $('oBest').classList.toggle('new', rec);
  $('mBest').textContent = best ? `Рекорд: ${best}` : '';
}
function spawnDemo() { for (let i = 0; i < 3; i++) { const d = spawnDrone(true); if (d) { d.alt = rand(5, 9); d.pref = rand(8, 18); } } }

/* ---------- оновлення кадру ---------- */
const gunState = { kick: 0, swayX: 0, swayY: 0, flashT: 0, lastYaw: 0, lastPitch: 0, rl: 0 };
const fwd = new THREE.Vector3(), right = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), ORIGIN = new THREE.Vector3();

function updatePlayer(dt) {
  let mx = input.mx, my = input.my;
  const k = input.keys;
  if (k.KeyW || k.ArrowUp) my -= 1; if (k.KeyS || k.ArrowDown) my += 1; if (k.KeyA || k.ArrowLeft) mx -= 1; if (k.KeyD || k.ArrowRight) mx += 1;
  const l = Math.hypot(mx, my); if (l > 1) { mx /= l; my /= l; }
  fwd.set(-Math.sin(player.yaw), 0, -Math.cos(player.yaw)); right.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  const speed = 5.6;
  player.pos.addScaledVector(fwd, -my * speed * dt).addScaledVector(right, mx * speed * dt);
  collide(player.pos, 0.42);
  const moving = Math.min(1, Math.hypot(mx, my));
  player.bob += dt * (6 + 5 * moving) * (moving > 0.05 ? 1 : 0.15);
  if (timeNow - player.lastHit > 4 && player.hp < 100) { player.hp = Math.min(100, player.hp + 7 * dt); updateHP(); }
  player.heat = Math.max(0, player.heat - dt * 1.8);
  player.fireCd -= dt;
  if (player.reloading > 0) {
    player.reloading -= dt;
    if (player.reloading <= 0) { player.ammo = MAG; updateAmmo(); $('ammo').classList.remove('rl'); }
  }
  if ((input.fire || k.Space) && player.fireCd <= 0) fire();
  return moving;
}
function updateDrones(dt) {
  let nearest = 999;
  const target = state === 'menu' ? ORIGIN : player.pos;
  for (const d of drones) {
    if (!d.alive) continue;
    const p = d.g.position;
    const dx = p.x - target.x, dz = p.z - target.z, dist = Math.hypot(dx, dz) || 1;
    nearest = Math.min(nearest, Math.hypot(dist, p.y - 1.6));
    const ang = Math.atan2(dz, dx) + d.orbit * d.orbitSpd * 1.2;
    const want = _v1.set(target.x + Math.cos(ang) * d.pref, d.alt + Math.sin(timeNow * 1.3 + d.ph) * 0.7, target.z + Math.sin(ang) * d.pref);
    for (const c of colliders) if (!c.dead && want.x > c.x0 - 1 && want.x < c.x1 + 1 && want.z > c.z0 - 1 && want.z < c.z1 + 1) want.y = Math.max(want.y, c.h + 1.8);
    const acc = _v2.subVectors(want, p).multiplyScalar(1.6).addScaledVector(d.vel, -1.2);
    for (const o of drones) if (o !== d && o.alive) { const s = _v3.subVectors(p, o.g.position), l2 = s.lengthSq(); if (l2 < 9 && l2 > 1e-4) acc.addScaledVector(s, 6 / l2); }
    d.vel.addScaledVector(acc, dt);
    const maxS = 6 + Math.min(wave, 10) * 0.35; if (d.vel.length() > maxS) d.vel.setLength(maxS);
    p.addScaledVector(d.vel, dt);
    // нахил і поворот у бік гравця
    const yawT = Math.atan2(target.x - p.x, target.z - p.z);
    let dy = yawT - d.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); d.yaw += dy * Math.min(1, dt * 3);
    const lv = _v2.copy(d.vel).applyAxisAngle(UP, -d.yaw);
    d.g.rotation.set(clamp(lv.z * 0.06, -0.4, 0.4), d.yaw, clamp(-lv.x * 0.06, -0.4, 0.4), 'YXZ');
    if (d.flash > 0) { d.flash -= dt * 6; d.bodyMat.emissive.setScalar(Math.max(0, d.flash) * 0.8); }
    if (state === 'play' && !d.demo) {
      d.fireT -= dt;
      if (d.fireT <= 0 && dist < 42) { droneFire(d); d.fireT = rand(1.4, 2.6) * Math.max(0.55, 1 - wave * 0.05); }
    }
  }
  droneMats.navR.visible = droneMats.navG.visible = (timeNow % 1) < 0.15;
  sprites.rotor.rotation += dt * 40;
  if (humGain && state === 'play') humGain.gain.value = clamp(1.6 / (nearest + 2), 0, 0.12);
}
function updateBolts(dt) {
  for (const b of bolts) {
    if (b.life <= 0) continue;
    b.life -= dt;
    const prev = _v1.copy(b.m.position);
    b.m.position.addScaledVector(b.v, dt);
    const p = b.m.position;
    // попадання в гравця (капсула)
    if (state === 'play') {
      const seg = _v2.copy(player.pos); const y = clamp(p.y, 0.3, 1.75); seg.y = y;
      if (seg.distanceTo(p) < 0.5 || seg.distanceTo(_v3.lerpVectors(prev, p, 0.5)) < 0.5) {
        damage(rand(8, 12), b.from); b.life = 0; b.m.visible = false; continue;
      }
    }
    if (insideSolid(p)) {
      spark(p, 8, 4, new THREE.Color(1, 0.25, 0.15), 0.35, 0.5); b.life = 0; b.m.visible = false; continue;
    }
    if (b.life <= 0) b.m.visible = false;
  }
}
const gColor = new THREE.Color();
function updateEffects(dt) {
  const pos = FX.sparks.geometry.attributes.position, col = FX.sparks.geometry.attributes.color;
  for (let i = 0; i < FX.sp.length; i++) {
    const s = FX.sp[i];
    if (s.life > 0) {
      s.life -= dt; s.v.y -= 9 * dt; s.p.addScaledVector(s.v, dt);
      if (s.p.y < 0.02 && Math.abs(s.p.x) < 56 && Math.abs(s.p.z) < 56) { s.p.y = 0.02; s.v.y *= -0.3; s.v.x *= 0.6; s.v.z *= 0.6; }
      const k = Math.max(0, s.life / s.max);
      pos.setXYZ(i, s.p.x, s.p.y, s.p.z); col.setXYZ(i, s.c.r * k * 2, s.c.g * k * 2, s.c.b * k * 2);
      if (s.life <= 0) pos.setXYZ(i, 0, -9999, 0);
    }
  }
  pos.needsUpdate = col.needsUpdate = true;
  for (const f of FX.puffs) {
    if (f.life <= 0) continue;
    f.life -= dt; const t = 1 - f.life / f.max;
    f.s.position.addScaledVector(f.v, dt); f.v.multiplyScalar(1 - dt * 0.6);
    f.s.scale.setScalar(lerp(f.s0, f.s1, 1 - Math.pow(1 - t, 2.2)));
    f.s.material.opacity = f.a * (f.fire ? (1 - t) : Math.min(1, t * 6) * (1 - t));
    if (f.life <= 0) f.s.visible = false;
  }
  for (const d of FX.debris) {
    if (d.life <= 0) continue;
    d.life -= dt; d.v.y -= 9.8 * dt; d.m.position.addScaledVector(d.v, dt);
    d.m.rotation.x += d.w.x * dt; d.m.rotation.y += d.w.y * dt; d.m.rotation.z += d.w.z * dt;
    const gh = Math.abs(d.m.position.x) < 56 && Math.abs(d.m.position.z) < 56 ? 0.03 : terrainH(d.m.position.x, d.m.position.z);
    if (d.m.position.y < gh) { d.m.position.y = gh; d.v.y *= -0.35; d.v.x *= 0.5; d.v.z *= 0.5; d.w.multiplyScalar(0.5); }
    if (d.life < 1) d.m.scale.multiplyScalar(1 - dt * 2);
    if (d.life <= 0) d.m.visible = false;
  }
  for (const s of FX.shells) {
    if (s.life <= 0) continue;
    s.life -= dt; s.v.y -= 9.8 * dt; s.m.position.addScaledVector(s.v, dt);
    s.m.rotation.x += s.w.x * dt; s.m.rotation.z += s.w.z * dt;
    if (s.m.position.y < 0.01) { s.m.position.y = 0.01; s.v.y *= -0.4; s.v.x *= 0.6; s.v.z *= 0.6; s.w.multiplyScalar(0.6); }
    if (s.life <= 0) s.m.visible = false;
  }
  for (const t of FX.tracers) { if (t.life <= 0) continue; t.life -= dt; t.m.material.opacity = Math.max(0, t.life / 0.06); if (t.life <= 0) t.m.visible = false; }
  for (const L of boomLights) if (L.intensity > 0) { L.userData.t = (L.userData.t || 0) + dt; L.intensity *= Math.pow(0.002, dt); if (L.intensity < 1) L.intensity = 0; }
  if (gunState.flashT > 0) { gunState.flashT -= dt; if (gunState.flashT <= 0) { gunParts.flash.visible = gunParts.flashSide.visible = false; muzzleLight.intensity = 0; wMuzzle.intensity = 0; } }
}
function updateCamera(dt, moving) {
  const bobY = Math.sin(player.bob * 2) * 0.035 * moving, bobX = Math.cos(player.bob) * 0.025 * moving;
  if (state === 'menu') {
    const a = timeNow * 0.06;
    camera.position.set(Math.cos(a) * 34, 8 + Math.sin(timeNow * 0.2) * 1.5, Math.sin(a) * 34);
    camera.lookAt(0, 3, 0);
  } else {
    let eyeY = 1.65;
    if (state === 'dead') { deadT += dt; eyeY = lerp(1.65, 0.35, smooth(0, 1, deadT)); camera.rotation.z = lerp(0, 0.5, smooth(0, 1, deadT)); }
    else camera.rotation.z = 0;
    camera.position.set(player.pos.x + right.x * bobX, eyeY + bobY, player.pos.z + right.z * bobX);
    camera.rotation.x = player.pitch; camera.rotation.y = player.yaw;
  }
  if (shake > 0) {
    camera.position.x += rand(-1, 1) * shake * 0.12; camera.position.y += rand(-1, 1) * shake * 0.12;
    camera.rotation.x += rand(-1, 1) * shake * 0.015; shake = Math.max(0, shake - dt * 2.2);
  }
  camera.updateMatrixWorld();
  // зброя рухається разом з камерою
  wCam.position.copy(camera.position); wCam.quaternion.copy(camera.quaternion); wCam.updateMatrixWorld();
  const dyaw = player.yaw - gunState.lastYaw, dpit = player.pitch - gunState.lastPitch;
  gunState.lastYaw = player.yaw; gunState.lastPitch = player.pitch;
  gunState.swayX = lerp(gunState.swayX, clamp(-dyaw * 3, -0.08, 0.08), Math.min(1, dt * 10));
  gunState.swayY = lerp(gunState.swayY, clamp(dpit * 3, -0.08, 0.08), Math.min(1, dt * 10));
  gunState.kick = Math.max(0, gunState.kick - dt * 14);
  const rl = player.reloading > 0 ? Math.sin(clamp(1 - player.reloading / 1.6, 0, 1) * Math.PI) : 0;
  gunState.rl = rl;
  gun.position.copy(camera.position); gun.quaternion.copy(camera.quaternion);
  const show = state === 'play' || state === 'paused';
  gun.visible = show;
  const ki = gunState.kick;
  gunParts.inner.position.set(0.18 + gunState.swayX + bobX * 0.5, -0.19 + gunState.swayY + bobY * 0.6 - rl * 0.06, -0.4 + ki * 0.04);
  gunParts.inner.rotation.set(0.03 + ki * 0.07 - rl * 0.45, 0.075 + gunState.swayX * 0.6, -0.02 - rl * 0.5 + gunState.swayX * 0.8);
  gunParts.mag.position.y = -0.08 - Math.max(0, Math.sin(clamp((1.6 - player.reloading) / 1.0, 0, 1) * Math.PI)) * (player.reloading > 0 ? 0.25 : 0);
  wSun.position.copy(camera.position).addScaledVector(sunDir, 5); wSun.target.position.copy(camera.position);
  // тінь іде за гравцем
  const c = state === 'menu' ? _v1.set(0, 0, 0) : player.pos;
  sun.target.position.set(Math.round(c.x), 0, Math.round(c.z)); sun.position.copy(sun.target.position).addScaledVector(sunDir, 150);
}
function updateHUD(dt) {
  vig = Math.max(player.hp < 35 && state === 'play' ? 0.35 : 0, vig - dt * 0.9);
  $('vig').style.opacity = vig;
  if (dmgDirT > 0) { dmgDirT -= dt; $('dmgdir').style.opacity = clamp(dmgDirT, 0, 1); }
  if (hitT > 0) { hitT -= dt; if (hitT <= 0) $('hitm').style.opacity = 0; }
  if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) $('banner').classList.remove('on'); }
  const spread = 10 + player.heat * 22 + Math.hypot(input.mx, input.my) * 8;
  $('xh').style.setProperty('--s', spread + 'px');
}

function updateGame(dt) {
  const moving = updatePlayer(dt);
  updateDrones(dt);
  updateBolts(dt);
  // хвилі
  const alive = drones.filter(d => d.alive).length;
  if (waveBreak > 0) { waveBreak -= dt; if (waveBreak <= 0) nextWave(); }
  else if (toSpawn > 0) { spawnT -= dt; if (spawnT <= 0 && alive < maxAlive) { spawnDrone(); toSpawn--; spawnT = rand(0.8, 2.2); } }
  else if (alive === 0) {
    score += wave * 250; player.hp = Math.min(100, player.hp + 30); updateHP(); updateTop();
    banner('Хвилю відбито', `+${wave * 250} очок`); waveBreak = 3.5;
  }
  return moving;
}

/* ---------- рендер і якість ---------- */
let composer, bloomPass, prCur = 1, prMax = 1;
function buildComposer() {
  const q = QUALITY[settings.quality];
  if (composer) { composer.renderTarget1.dispose(); composer.renderTarget2.dispose(); }
  const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: q.msaa });
  composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  const gp = new RenderPass(wScene, wCam); gp.clear = false; gp.clearDepth = true; composer.addPass(gp);
  composer.addPass(new ShaderPass({
    uniforms: { tDiffuse: { value: null } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ vec4 c = texture2D(tDiffuse, vUv); if (!(c.r < 1e4 && c.g < 1e4 && c.b < 1e4 && c.r >= 0.0 && c.g >= 0.0 && c.b >= 0.0)) c = vec4(0.0, 0.0, 0.0, 1.0); gl_FragColor = vec4(min(c.rgb, vec3(4.0)), 1.0); }'
  }));
  bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.28, 0.3, 2.4);
  bloomPass.enabled = q.bloom; composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
  prMax = Math.min(window.devicePixelRatio || 1, q.pr); prCur = prMax;
  if (sun.shadow.mapSize.x !== q.shadow) { sun.shadow.mapSize.set(q.shadow, q.shadow); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
  resize();
}
function resize() {
  const w = innerWidth, h = innerHeight;
  camera.aspect = wCam.aspect = w / h;
  camera.fov = w < h ? 78 : 68; wCam.fov = w < h ? 66 : 56;
  camera.updateProjectionMatrix(); wCam.updateProjectionMatrix();
  renderer.setPixelRatio(prCur); renderer.setSize(w, h);
  composer.setPixelRatio(prCur); composer.setSize(w, h);
  document.body.classList.toggle('portrait', w < h);
}
addEventListener('resize', () => { if (composer) resize(); });
let perfT = 0, perfN = 0, perfGood = 0;
function perf(dt) {
  perfT += dt; perfN++;
  if (perfT < 2) return;
  const fps = perfN / perfT; perfT = 0; perfN = 0;
  if (fps < 40 && prCur > 0.75) { prCur = Math.max(0.75, prCur - 0.25); perfGood = 0; resize(); }
  else if (fps > 57) { if (++perfGood >= 3 && prCur < prMax) { prCur = Math.min(prMax, prCur + 0.25); perfGood = 0; resize(); } }
  else perfGood = 0;
}

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
  if (state === 'loading' || state === 'paused' || document.hidden) return;
  timeNow += dt;
  let moving = 0;
  if (state === 'play') moving = updateGame(dt);
  else if (state === 'menu' || state === 'dead') { updateDrones(dt); updateBolts(dt); if (state === 'dead' && deadT > 1.4 && $('over').hidden) show('over'); }
  updateEffects(dt);
  updateCamera(dt, moving);
  updateHUD(dt);
  sky.material.uniforms.time.value = timeNow;
  composer.render(dt);
  perf(dt);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });

/* ---------- меню ---------- */
function syncSettingsUI() {
  for (const b of document.querySelectorAll('[data-q]')) b.setAttribute('aria-pressed', b.dataset.q === settings.quality);
  $('sens').value = settings.sens; $('sensV').textContent = settings.sens.toFixed(1) + '×';
  $('snd').textContent = 'Звук: ' + (settings.sound ? 'увімкнено' : 'вимкнено');
  $('mBest').textContent = best ? `Рекорд: ${best}` : '';
}
for (const b of document.querySelectorAll('[data-q]')) b.addEventListener('click', () => { settings.quality = b.dataset.q; store.set('rb-quality', settings.quality); buildComposer(); syncSettingsUI(); });
$('sens').addEventListener('input', e => { settings.sens = Number(e.target.value); store.set('rb-sens', settings.sens); syncSettingsUI(); });
$('snd').addEventListener('click', () => { settings.sound = !settings.sound; store.set('rb-sound', settings.sound); if (master) master.gain.value = settings.sound ? 0.8 : 0; syncSettingsUI(); });
$('play').addEventListener('click', startGame);
$('again').addEventListener('click', startGame);
$('toMenu').addEventListener('click', toMenu);
$('pauseBtn').addEventListener('click', pauseGame);
$('resume').addEventListener('click', resumeGame);
$('quit').addEventListener('click', toMenu);

/* ---------- запуск ---------- */
(async () => {
  const bar = $('loadbar'), txt = $('loadtxt');
  const progress = async (p, t) => { bar.style.transform = `scaleX(${p})`; if (t) txt.textContent = t; await nextFrame(); };
  try {
    await buildWorld(progress);
    await progress(0.9, 'Готую шейдери…');
    buildComposer();
    // попередня компіляція, щоб не гальмувало при першому пострілі
    const hidden = [];
    scene.traverse(o => { if ((o.isMesh || o.isSprite || o.isPoints) && !o.visible) { hidden.push(o); o.visible = true; } });
    wScene.traverse(o => { if ((o.isMesh || o.isSprite) && !o.visible) { hidden.push(o); o.visible = true; } });
    updateCamera(0, 0);
    renderer.compile(scene, camera); renderer.compile(wScene, wCam);
    composer.render(0.016);
    for (const o of hidden) o.visible = false;
    await progress(1, 'Готово');
    syncSettingsUI();
    state = 'menu'; show('menu'); spawnDemo();
    last = performance.now();
  } catch (e) {
    txt.textContent = 'Не вдалося запустити гру: ' + (e && e.message ? e.message : e);
    console.error(e);
  }
})();
requestAnimationFrame(frame);
if (location.hash === '#debug') window.__rb = { renderer, scene, sky, sun, camera, settings, get bloom() { return bloomPass; }, player, drones, explosives };
