// Спільні речі: рендерер, сцени, камери, налаштування, стан гри, утиліти.
import * as THREE from 'three';
export { THREE };

export const $ = id => document.getElementById(id);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const rand = (a, b) => a + Math.random() * (b - a);
export const pick = arr => arr[Math.random() * arr.length | 0];
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const TAU = Math.PI * 2;
export const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

export const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* немає сховища */ } }
};

// post: повний ланцюжок ефектів; shadowEvery: тіні оновлюються раз на N кадрів
export const QUALITY = {
  high: { pr: 1.75, prMin: 1, shadow: 2048, post: true, bloom: true, msaa: 4, grass: 1, shadowEvery: 1 },
  medium: { pr: 1.3, prMin: 0.75, shadow: 1024, post: true, bloom: true, msaa: 2, grass: 0.6, shadowEvery: 2 },
  low: { pr: 1.1, prMin: 0.7, shadow: 1024, post: false, bloom: false, msaa: 0, grass: 0.3, shadowEvery: 3 }
};
export const settings = {
  quality: QUALITY[store.get('rb-quality', 'medium')] ? store.get('rb-quality', 'medium') : 'medium',
  sens: clamp(Number(store.get('rb-sens', 1)) || 1, 0.4, 2.5),
  sound: store.get('rb-sound', true) !== false,
  fps: store.get('rb-fps', false) === true
};

export const canvas = $('cv');
export let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.82;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
} catch (e) { renderer = null; }

export const scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(70, 1, 0.06, 1500);
camera.rotation.order = 'YXZ';
export const wScene = new THREE.Scene();
export const wCam = new THREE.PerspectiveCamera(56, 1, 0.01, 20);
wCam.rotation.order = 'YXZ';

export const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 9), THREE.MathUtils.degToRad(212));

// стан гри, доступний усім модулям
export const G = {
  mode: 'loading',          // loading | menu | play | paused | perk | dead
  time: 0, wave: 0, kills: 0, score: 0,
  best: Number(store.get('rb-best', 0)) || 0,
  shake: 0, touch: false, baseFov: 70, wFov: 56, zoom: 1
};
export const UP = new THREE.Vector3(0, 1, 0);

// стан керування: заповнює ui.js, читають гравець і зброя
export const input = {
  mx: 0, my: 0,             // джойстик / WASD
  fire: false, aim: false, sprint: false, crouch: false,
  jump: false,              // одноразове натискання
  keys: Object.create(null)
};
