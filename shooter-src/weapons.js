// Зброя: автомат, дробовик, снайперська гвинтівка з оптикою; руки в рукавичках; приціл, віддача, перезарядка, гранати.
import { THREE, wScene, scene, camera, wCam, G, input, clamp, lerp, rand, TAU, UP } from './core.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { T } from './tex.js';
import { rayWorld, GROUND, insideBox, terrainH } from './world.js';
import { spark, puff, decal, tracer, ejectShell, muzzleFlash } from './fx.js';
import { snd } from './audio.js';
import { P } from './player.js';
import { rayEnemies, hurtEnemy, blast, blowExplosive } from './enemies.js';
import { hud } from './ui.js';

const DEFS = [
  { id: 'ar', name: 'Автомат', mag: 30, reserve: 120, maxRes: 300, cd: 0.1, auto: true, pellets: 1, dmg: 34, range: 300, spread: 0.0045, adsSpread: 0.2, heat: 0.12, heatSpread: 0.024, moveSpread: 0.012, recoil: 0.0095, reload: 1.7, zoom: 1.45, wzoom: 1.25, hip: [0.18, -0.19, -0.42], ads: [0, -0.092, -0.3], flash: 0.22 },
  { id: 'sg', name: 'Дробовик', mag: 8, reserve: 24, maxRes: 64, cd: 0.82, auto: false, pellets: 9, dmg: 17, range: 75, spread: 0.06, adsSpread: 0.75, heat: 0, heatSpread: 0, moveSpread: 0.01, recoil: 0.05, reload: 0.5, zoom: 1.15, wzoom: 1.1, hip: [0.19, -0.2, -0.42], ads: [0, -0.034, -0.3], flash: 0.36 },
  { id: 'sr', name: 'Снайперка', mag: 5, reserve: 15, maxRes: 40, cd: 1.2, auto: false, pellets: 1, dmg: 165, range: 700, spread: 0.035, adsSpread: 0, heat: 0, heatSpread: 0, moveSpread: 0.03, recoil: 0.06, reload: 2.4, zoom: 4.5, wzoom: 1, scope: true, hip: [0.18, -0.2, -0.44], ads: [0, -0.067, -0.22], flash: 0.3 }
];
export const W = {
  list: [], cur: 0, next: 0, swapK: 1, adsK: 0, kick: 0, heat: 0, cd: 0, reloadT: 0, reloadDur: 1, reloading: false,
  pumpT: 0, boltT: 0, throwT: 0, nadeCd: 0, sprintK: 0, swayX: 0, swayY: 0, lastYaw: 0, lastPitch: 0, flashT: 0, fireHeld: false
};
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();
const HIT = {}, WHITE = new THREE.Color(1, 0.75, 0.4), DIRT = new THREE.Color(0.72, 0.6, 0.45), DUST = new THREE.Color(0.62, 0.58, 0.52), METAL = new THREE.Color(1, 0.8, 0.45);

/* ---------- моделі ---------- */
let MAT;
function mats() {
  MAT = {
    black: new THREE.MeshStandardMaterial({ ...T.metal, color: 0x303336, metalness: 0.7, roughness: 0.75, side: THREE.DoubleSide }),
    tan: new THREE.MeshStandardMaterial({ ...T.metal, color: 0x8e7d60, metalness: 0.08, roughness: 1 }),
    steel: new THREE.MeshStandardMaterial({ ...T.metal, color: 0x46494d, metalness: 0.95, roughness: 0.55 }),
    wood: new THREE.MeshStandardMaterial({ ...T.wood, color: 0xb08a68, roughness: 0.9 }),
    glove: new THREE.MeshStandardMaterial({ ...T.canvas, color: 0x9a8466, roughness: 1 }),
    knuckle: new THREE.MeshStandardMaterial({ ...T.rubber, color: 0x3a342c, roughness: 1 }),
    sleeve: new THREE.MeshStandardMaterial({ ...withRep(T.camo, 2), roughness: 1 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x3a6878, metalness: 0.4, roughness: 0.04, transparent: true, opacity: 0.55 }),
    dot: new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.05, 0.05).multiplyScalar(14) })
  };
}
function withRep(m, r) { const o = {}; for (const k in m) { o[k] = m[k].clone(); o[k].repeat.set(r, r); o[k].needsUpdate = true; } return o; }
class Kit {
  constructor() { this.p = {}; }
  push(k, g) { (this.p[k] ||= []).push(g.index ? g.toNonIndexed() : g); return g; }
  box(k, w, h, d, x, y, z, rx = 0, ry = 0) {
    const g = Math.min(w, h, d) > 0.02 ? new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.22) : new THREE.BoxGeometry(w, h, d);
    return this.push(k, g.rotateX(rx).rotateY(ry).translate(x, y, z));
  }
  cyl(k, r1, r2, h, x, y, z, seg = 16, open = false) { return this.push(k, new THREE.CylinderGeometry(r1, r2, h, seg, 1, open).rotateX(Math.PI / 2).translate(x, y, z)); }
  // циліндр між двома точками
  limb(k, a, b, r1, r2, seg = 14) {
    const d = _v1.subVectors(b, a), len = d.length();
    const g = new THREE.CylinderGeometry(r2, r1, len, seg, 1, false).translate(0, len / 2, 0);
    _q.setFromUnitVectors(UP, d.normalize());
    g.applyMatrix4(_m.compose(a, _q, _v2.set(1, 1, 1)));
    return this.push(k, g);
  }
  build(group) {
    for (const k in this.p) { const m = new THREE.Mesh(mergeGeometries(this.p[k]), MAT[k]); m.frustumCulled = false; group.add(m); }
    this.p = {};
  }
}
// права рука охоплює пістолетне руків'я (вісь руків'я — локальна Y, нахил tilt)
function rightHand(kit, gx, gy, gz, tilt, sleeveDir) {
  const tmp = new Kit();
  tmp.box('glove', 0.03, 0.09, 0.085, 0.034, -0.005, 0.012);                       // тильна сторона долоні
  tmp.box('knuckle', 0.012, 0.07, 0.05, 0.05, 0.0, 0.0);                           // накладка на кісточки
  for (let i = 0; i < 4; i++) {                                                     // пальці навколо руків'я
    const g = new THREE.TorusGeometry(0.03, 0.0115, 8, 12, Math.PI * 1.05).rotateX(Math.PI / 2).rotateY(Math.PI * 0.5).translate(0.004, 0.022 - i * 0.024, -0.004);
    tmp.push('glove', g);
  }
  tmp.push('glove', new THREE.CapsuleGeometry(0.011, 0.045, 4, 8).rotateX(Math.PI / 2).rotateY(-0.25).translate(-0.028, 0.03, -0.012)); // великий палець
  tmp.push('glove', new THREE.CapsuleGeometry(0.0105, 0.05, 4, 8).rotateX(Math.PI / 2).translate(0.026, 0.055, -0.05)); // вказівний уздовж скоби
  tmp.limb('glove', new THREE.Vector3(0.025, -0.01, 0.045), new THREE.Vector3(0.04, -0.04, 0.1), 0.037, 0.04);
  _m.compose(_v3.set(gx, gy, gz), _q.setFromAxisAngle(_v2.set(1, 0, 0), tilt), _v2.set(1, 1, 1));
  for (const k in tmp.p) for (const g of tmp.p[k]) kit.push(k, g.applyMatrix4(_m));
  const wrist = new THREE.Vector3(0.04, -0.04, 0.1).applyMatrix4(_m);
  const elbow = wrist.clone().addScaledVector(sleeveDir.clone().normalize(), 0.5);
  kit.limb('sleeve', wrist.clone().addScaledVector(sleeveDir, 0.015), elbow, 0.043, 0.058, 16);
  kit.limb('knuckle', wrist.clone().addScaledVector(sleeveDir, -0.005), wrist.clone().addScaledVector(sleeveDir, 0.03), 0.044, 0.045, 16);
}
// ліва рука під цівкою (вісь цівки — локальна Z); r — напівширина цівки
function leftHand(kit, gx, gy, gz, r, sleeveDir) {
  const tmp = new Kit();
  tmp.box('glove', 0.08, 0.028, 0.09, -0.006, -r - 0.012, 0);                       // долоня знизу
  for (let i = 0; i < 4; i++) {                                                       // пальці загинаються праворуч угору
    const g = new THREE.TorusGeometry(r + 0.008, 0.0105, 8, 10, Math.PI * 0.62).rotateZ(-Math.PI * 0.55).translate(0, 0, -0.03 + i * 0.022);
    tmp.push('glove', g);
  }
  tmp.push('glove', new THREE.CapsuleGeometry(0.0115, 0.06, 4, 8).rotateX(Math.PI / 2).rotateY(0.15).translate(-r - 0.006, -0.004, -0.012)); // великий палець зліва
  tmp.box('knuckle', 0.07, 0.012, 0.05, -0.006, -r - 0.028, 0.0);
  tmp.limb('glove', new THREE.Vector3(-0.015, -r - 0.02, 0.04), new THREE.Vector3(-0.04, -r - 0.05, 0.09), 0.036, 0.04);
  _m.makeTranslation(gx, gy, gz);
  for (const k in tmp.p) for (const g of tmp.p[k]) kit.push(k, g.applyMatrix4(_m));
  const wrist = new THREE.Vector3(-0.04, -r - 0.05, 0.09).add(_v3.set(gx, gy, gz));
  const elbow = wrist.clone().addScaledVector(sleeveDir.clone().normalize(), 0.5);
  kit.limb('sleeve', wrist.clone().addScaledVector(sleeveDir, 0.015), elbow, 0.043, 0.058, 16);
  kit.limb('knuckle', wrist.clone().addScaledVector(sleeveDir, -0.005), wrist.clone().addScaledVector(sleeveDir, 0.03), 0.044, 0.045, 16);
}
const RS = new THREE.Vector3(0.28, -0.6, 0.75).normalize(), LS = new THREE.Vector3(-0.5, -0.45, 0.74).normalize();

function flashes(inner, z) {
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: T.flash, color: new THREE.Color(2.5, 2.1, 1.6), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  flash.scale.setScalar(0.2); flash.position.set(0, 0.004, z - 0.04); flash.visible = false; inner.add(flash);
  const side = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.09), new THREE.MeshBasicMaterial({ map: T.flash, color: new THREE.Color(2.5, 2.0, 1.4), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, side: THREE.DoubleSide }));
  side.rotation.y = Math.PI / 2; side.position.set(0, 0.004, z - 0.12); side.visible = false; inner.add(side);
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0.004, z); inner.add(muzzle);
  return { flash, side, muzzle };
}
function buildAR() {
  const root = new THREE.Group(), inner = new THREE.Group(); root.add(inner);
  const k = new Kit();
  k.box('black', 0.06, 0.085, 0.36, 0, 0, 0);
  for (let i = 0; i < 13; i++) k.box('black', 0.05, 0.012, 0.016, 0, 0.049, -0.17 + i * 0.026);
  k.box('tan', 0.068, 0.072, 0.3, 0, -0.004, -0.33);
  for (let i = 0; i < 5; i++) k.box('black', 0.07, 0.014, 0.034, 0, 0.006, -0.23 - i * 0.05);
  for (let i = 0; i < 9; i++) k.box('black', 0.05, 0.012, 0.016, 0, 0.038, -0.24 - i * 0.026);
  k.cyl('steel', 0.011, 0.011, 0.24, 0, 0.004, -0.58);
  k.cyl('black', 0.018, 0.018, 0.065, 0, 0.004, -0.71, 12);
  for (const z of [-0.695, -0.715, -0.735]) k.box('black', 0.04, 0.008, 0.006, 0, 0.004, z);
  k.box('black', 0.052, 0.05, 0.09, 0, -0.065, -0.05);
  k.box('black', 0.034, 0.11, 0.046, 0, -0.095, 0.11, -0.35);
  k.box('black', 0.012, 0.008, 0.07, 0, -0.06, 0.045);
  k.cyl('black', 0.017, 0.017, 0.17, 0, 0.002, 0.26);
  k.box('tan', 0.046, 0.075, 0.15, 0, -0.016, 0.335);
  k.box('black', 0.05, 0.1, 0.02, 0, -0.022, 0.415);
  k.box('black', 0.042, 0.01, 0.03, 0, 0.042, 0.17);
  k.box('black', 0.008, 0.03, 0.05, 0.032, 0.01, 0.06);
  k.box('black', 0.036, 0.022, 0.055, 0, 0.066, -0.03);
  k.push('black', new THREE.CylinderGeometry(0.018, 0.018, 0.07, 24, 1, true).rotateX(Math.PI / 2).translate(0, 0.092, -0.03));
  k.push('black', new THREE.CylinderGeometry(0.017, 0.02, 0.09, 12).translate(0, -0.08, -0.37));
  rightHand(k, 0, -0.095, 0.11, -0.35, RS);
  leftHand(k, 0, -0.004, -0.36, 0.036, LS);
  k.build(inner);
  const mag = new THREE.Mesh(new RoundedBoxGeometry(0.032, 0.17, 0.072, 2, 0.006).translate(0, -0.085, 0), MAT.tan);
  mag.rotation.x = 0.2; mag.position.set(0, -0.08, -0.05); mag.frustumCulled = false; inner.add(mag);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0018, 8, 6), MAT.dot); dot.position.set(0, 0.092, -0.05); inner.add(dot);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.017, 24), new THREE.MeshStandardMaterial({ color: 0x5a8a9a, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.22, depthWrite: false }));
  lens.position.set(0, 0.092, -0.062); inner.add(lens);
  const eject = new THREE.Object3D(); eject.position.set(0.04, 0.02, 0.02); inner.add(eject);
  return { root, inner, mag, eject, ...flashes(inner, -0.75) };
}
function buildSG() {
  const root = new THREE.Group(), inner = new THREE.Group(); root.add(inner);
  const k = new Kit();
  k.box('black', 0.056, 0.074, 0.26, 0, 0, 0.0);
  k.box('black', 0.04, 0.012, 0.22, 0, 0.042, 0.0);
  k.cyl('steel', 0.0135, 0.0135, 0.6, 0, 0.016, -0.43, 18);
  k.cyl('black', 0.012, 0.012, 0.5, 0, -0.019, -0.38, 14);
  k.cyl('black', 0.0135, 0.0135, 0.03, 0, -0.019, -0.64, 14);
  k.push('steel', new THREE.SphereGeometry(0.004, 8, 6).translate(0, 0.033, -0.72));
  k.box('black', 0.03, 0.014, 0.012, 0, 0.048, -0.08);
  k.box('black', 0.012, 0.008, 0.07, 0, -0.054, 0.05);
  k.box('wood', 0.036, 0.11, 0.05, 0, -0.088, 0.115, -0.35);
  k.box('wood', 0.046, 0.08, 0.28, 0, -0.035, 0.27, 0.12);
  k.box('black', 0.05, 0.1, 0.022, 0, -0.054, 0.415, 0.12);
  k.box('steel', 0.002, 0.026, 0.06, 0.029, 0.01, 0.0);
  rightHand(k, 0, -0.088, 0.115, -0.35, RS);
  k.build(inner);
  const pump = new THREE.Group(); pump.position.set(0, -0.012, -0.36); inner.add(pump);
  const pk = new Kit();
  pk.cyl('wood', 0.025, 0.025, 0.17, 0, 0, 0, 18);
  for (let i = 0; i < 6; i++) pk.push('wood', new THREE.TorusGeometry(0.025, 0.003, 4, 18).translate(0, 0, -0.06 + i * 0.024));
  leftHand(pk, 0, 0, 0, 0.026, LS);
  pk.build(pump);
  const eject = new THREE.Object3D(); eject.position.set(0.04, 0.02, 0.0); inner.add(eject);
  return { root, inner, pump, eject, ...flashes(inner, -0.74) };
}
function buildSR() {
  const root = new THREE.Group(), inner = new THREE.Group(); root.add(inner);
  const k = new Kit();
  k.box('steel', 0.048, 0.056, 0.3, 0, 0, 0);
  k.push('steel', new THREE.CylinderGeometry(0.011, 0.015, 0.64, 18).rotateX(Math.PI / 2).translate(0, 0.006, -0.47));
  k.box('black', 0.036, 0.034, 0.07, 0, 0.006, -0.8);
  for (const z of [-0.78, -0.81]) k.box('black', 0.04, 0.008, 0.01, 0, 0.006, z);
  k.box('tan', 0.06, 0.062, 0.36, 0, -0.024, -0.27);
  k.box('tan', 0.052, 0.1, 0.32, 0, -0.04, 0.28, 0.06);
  k.box('tan', 0.046, 0.035, 0.16, 0, 0.03, 0.27);
  k.box('tan', 0.036, 0.11, 0.05, 0, -0.085, 0.12, -0.5);
  k.box('black', 0.054, 0.11, 0.024, 0, -0.05, 0.44, 0.06);
  k.box('black', 0.034, 0.07, 0.07, 0, -0.055, -0.02);
  k.box('black', 0.012, 0.008, 0.06, 0, -0.06, 0.06);
  // оптика
  k.cyl('black', 0.019, 0.019, 0.26, 0, 0.067, -0.03, 20);
  k.cyl('black', 0.028, 0.019, 0.08, 0, 0.067, -0.2, 22);
  k.cyl('black', 0.024, 0.019, 0.055, 0, 0.067, 0.115, 22);
  k.push('black', new THREE.CylinderGeometry(0.011, 0.011, 0.022, 12).translate(0, 0.093, -0.03));
  k.push('black', new THREE.CylinderGeometry(0.01, 0.01, 0.02, 12).rotateZ(Math.PI / 2).translate(0.026, 0.067, -0.03));
  for (const z of [-0.1, 0.05]) k.box('black', 0.03, 0.04, 0.016, 0, 0.04, z);
  for (const s of [-1, 1]) k.push('black', new THREE.CylinderGeometry(0.005, 0.005, 0.2, 8).rotateX(Math.PI / 2).translate(s * 0.012, -0.06, -0.33));
  rightHand(k, 0, -0.085, 0.12, -0.5, RS);
  leftHand(k, 0, -0.024, -0.3, 0.033, LS);
  k.build(inner);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.026, 24), MAT.glass); lens.position.set(0, 0.067, -0.242); lens.rotation.y = Math.PI; inner.add(lens);
  const bolt = new THREE.Group(); bolt.position.set(0.026, 0.012, 0.07); inner.add(bolt);
  const bk = new Kit();
  bk.push('steel', new THREE.CylinderGeometry(0.004, 0.004, 0.05, 8).rotateZ(Math.PI / 2).translate(0.025, 0, 0));
  bk.push('black', new THREE.SphereGeometry(0.009, 12, 8).translate(0.05, 0, 0));
  bk.build(bolt);
  const eject = new THREE.Object3D(); eject.position.set(0.035, 0.02, 0.02); inner.add(eject);
  return { root, inner, bolt, eject, ...flashes(inner, -0.84) };
}

export function buildWeapons() {
  mats();
  const models = [buildAR(), buildSG(), buildSR()];
  DEFS.forEach((d, i) => {
    const m = models[i]; m.root.visible = false; wScene.add(m.root);
    W.list.push({ d, m, mag: d.mag, reserve: d.reserve });
  });
  // граната
  const nadeGeo = new THREE.SphereGeometry(0.06, 14, 10).scale(1, 1.2, 1);
  const nadeMat = new THREE.MeshStandardMaterial({ color: 0x3f4a2a, roughness: 0.55, metalness: 0.3 });
  for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(nadeGeo, nadeMat); m.castShadow = true; m.visible = false; scene.add(m); nades.push({ m, v: new THREE.Vector3(), t: 0, alive: false, bounceCd: 0 }); }
}
export function resetWeapons() {
  for (const w of W.list) { w.mag = magSize(w); w.reserve = w.d.reserve; }
  Object.assign(W, { cur: 0, next: 0, swapK: 1, adsK: 0, kick: 0, heat: 0, cd: 0, reloadT: 0, reloading: false, pumpT: 0, boltT: 0, throwT: 0, nadeCd: 0, sprintK: 0 });
  for (const n of nades) { n.alive = false; n.m.visible = false; }
  W.list.forEach((w, i) => { w.m.root.visible = i === 0; });
}
export const cur = () => W.list[W.cur];
export const magSize = w => Math.round(w.d.mag * P.mods.mag);
export function onPerkMag() { /* новий розмір магазину діє з наступної перезарядки */ }
export function refillAmmo(frac) { for (const w of W.list) w.reserve = Math.min(w.d.maxRes, w.reserve + Math.ceil(w.d.mag * 3 * frac) + 1); }
export const ammoFull = () => W.list.every(w => w.reserve >= w.d.maxRes);

/* ---------- дії ---------- */
export function switchTo(i) {
  if (G.mode !== 'play' || i === W.next || i < 0 || i >= W.list.length) return;
  W.next = i; cancelReload(); snd.swap(); hud.weapons();
}
export function cycleWeapon(dir = 1) { switchTo((W.next + dir + W.list.length) % W.list.length); }
export function startReload() {
  const w = cur();
  if (G.mode !== 'play' || W.reloading || W.swapK > 0.05 || w.mag >= magSize(w) || w.reserve <= 0) return;
  W.reloading = true; W.pumpT = W.boltT = 0;
  W.reloadDur = w.d.reload * P.mods.reload; W.reloadT = W.reloadDur;
  if (w.d.id === 'sg') snd.shell(); else snd.reload(W.reloadDur);
  hud.ammo();
}
function cancelReload() { if (W.reloading) { W.reloading = false; W.reloadT = 0; hud.ammo(); } }
export function throwGrenade() {
  if (G.mode !== 'play' || P.grenades <= 0 || W.nadeCd > 0 || P.dead) return;
  const n = nades.find(q => !q.alive); if (!n) return;
  P.grenades--; W.nadeCd = 0.9; W.throwT = 0.5; cancelReload();
  camera.getWorldDirection(_v1);
  n.m.position.copy(camera.position).addScaledVector(_v1, 0.5).add(_v2.set(0, -0.15, 0));
  n.v.copy(_v1).multiplyScalar(17).add(_v2.set(0, 3.5, 0)).addScaledVector(P.vel, 0.6);
  n.t = 2.2; n.alive = true; n.m.visible = true; n.bounceCd = 0;
  snd.throw(); hud.counts();
}

/* ---------- постріл ---------- */
const _o = new THREE.Vector3(), _d = new THREE.Vector3(), _end = new THREE.Vector3(), _mz = new THREE.Vector3(), _n = new THREE.Vector3();
function hitscan(w, dir, mz, showTracer) {
  const o = camera.position;
  const range = w.d.range;
  const wh = rayWorld(o, dir, range, HIT);
  const tw = wh ? HIT.t : range;
  const eh = rayEnemies(o, dir, tw);
  if (eh) {
    _end.copy(o).addScaledVector(dir, eh.t);
    const head = eh.mult > 1;
    const dmg = w.d.dmg * P.mods.dmg * (head ? eh.mult * P.mods.head : eh.mult);
    hurtEnemy(eh.e, dmg, _end, dir, head);
    spark(_end, head ? 14 : 8, 7, METAL, 0.35);
  } else if (wh) {
    _end.copy(o).addScaledVector(dir, HIT.t);
    _n.set(HIT.nx, HIT.ny, HIT.nz);
    if (wh.ex) blowExplosive(wh.ex);
    else if (wh === GROUND || (Math.abs(_end.x) > 84 || Math.abs(_end.z) > 84)) {
      puff(_end, { life: 1, s0: 0.25, s1: 1.2, a: 0.7, color: DIRT, v: _v3.set(0, 0.7, 0) });
      spark(_end, 3, 3, DIRT, 0.25, 1);
      if (wh === GROUND) decal(_end, _n, 0.8);
    } else {
      if (!wh.nd) decal(_end, _n);
      spark(_end, 6, 4, WHITE, 0.3, 0.6);
      if (Math.random() < 0.7) puff(_end, { life: 0.7, s0: 0.15, s1: 0.8, a: 0.6, color: DUST, v: _v3.copy(_n).multiplyScalar(0.6) });
    }
  } else _end.copy(o).addScaledVector(dir, Math.min(range, 300));
  if (showTracer) tracer(mz, _end, null, w.d.id === 'sr' ? 0.12 : 0.06, w.d.id === 'sr' ? 1.6 : 1);
}
function fire() {
  const w = cur(), d = w.d;
  if (W.reloading) { if (d.id === 'sg' && w.mag > 0) cancelReload(); else return; }
  if (w.mag <= 0) { snd.dry(); W.cd = 0.3; startReload(); return; }
  w.mag--; W.cd = d.cd; W.heat = Math.min(1, W.heat + d.heat);
  const ads = W.adsK, m = P.mods;
  let spread = (d.spread * lerp(1, d.adsSpread, ads) + W.heat * d.heatSpread * (1 - ads * 0.5) + P.moving * d.moveSpread + (P.onGround ? 0 : 0.03)) * m.spread;
  if (P.crouch) spread *= 0.75;
  camera.getWorldDirection(_d);
  gunToWorld(w.m.muzzle, _mz);
  for (let i = 0; i < d.pellets; i++) {
    _v1.copy(_d);
    const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * spread;
    _v2.set(1, 0, 0).applyQuaternion(camera.quaternion); _v3.set(0, 1, 0).applyQuaternion(camera.quaternion);
    _v1.addScaledVector(_v2, Math.cos(a) * r).addScaledVector(_v3, Math.sin(a) * r).normalize();
    hitscan(w, _v1, _mz, d.pellets === 1 || i % 3 === 0);
  }
  // віддача
  const rk = (ads > 0.5 ? 0.65 : 1) * m.spread * (P.crouch ? 0.8 : 1);
  P.pitch = Math.min(1.45, P.pitch + d.recoil * rk * (1 + W.heat * 0.4)); P.yaw += rand(-1, 1) * d.recoil * 0.4 * rk;
  W.kick = 1; G.shake = Math.max(G.shake, d.id === 'ar' ? 0.04 : 0.16);
  w.m.flash.visible = w.m.side.visible = !(d.scope && ads > 0.9);
  w.m.flash.material.rotation = Math.random() * TAU; w.m.flash.scale.setScalar(rand(0.8, 1.2) * d.flash); W.flashT = 0.045;
  muzzleFlash(_mz, d.id === 'ar' ? 1 : 1.6);
  if (d.id === 'ar') shell(w);
  else if (d.id === 'sg') { W.pumpT = 0.6; snd.pump(); }
  else { W.boltT = 0.95; snd.bolt(); }
  snd[d.id]();
  hud.ammo(); hud.fired();
  if (w.mag <= 0 && w.reserve > 0) setTimeout(() => { if (G.mode === 'play' && cur() === w) startReload(); }, d.id === 'ar' ? 250 : 700);
}
// точка на моделі зброї (своя камера з іншим кутом огляду) -> світова точка, що видно в тому ж місці екрана
function gunToWorld(obj, out) {
  obj.getWorldPosition(out);
  out.applyMatrix4(wCam.matrixWorldInverse);
  const k = Math.tan(camera.fov * Math.PI / 360) / Math.tan(wCam.fov * Math.PI / 360);
  out.x *= k; out.y *= k;
  return out.applyMatrix4(camera.matrixWorld);
}
function shell(w) {
  gunToWorld(w.m.eject, _v1);
  _v2.set(1, 0, 0).applyQuaternion(camera.quaternion).multiplyScalar(rand(1.8, 2.6)); _v2.y += rand(1.4, 2.2); _v2.addScaledVector(P.vel, 0.8);
  ejectShell(w.d.id, _v1, _v2);
}

/* ---------- гранати ---------- */
const nades = [];
function updateNades(dt) {
  for (const n of nades) {
    if (!n.alive) continue;
    n.t -= dt; n.bounceCd -= dt;
    n.v.y -= 15 * dt;
    const p = n.m.position;
    let bounced = false;
    p.x += n.v.x * dt; if (insideBox(p)) { p.x -= n.v.x * dt; n.v.x *= -0.4; bounced = true; }
    p.z += n.v.z * dt; if (insideBox(p)) { p.z -= n.v.z * dt; n.v.z *= -0.4; bounced = true; }
    p.y += n.v.y * dt; if (insideBox(p)) { p.y -= n.v.y * dt; if (n.v.y < 0) { n.v.x *= 0.7; n.v.z *= 0.7; } n.v.y *= -0.35; bounced = true; }
    const gh = Math.abs(p.x) < 84 && Math.abs(p.z) < 84 ? 0.07 : terrainH(p.x, p.z) + 0.07;
    if (p.y < gh) { p.y = gh; n.v.y = Math.abs(n.v.y) * 0.35; n.v.x *= 0.7; n.v.z *= 0.7; bounced = true; }
    if (bounced && n.bounceCd <= 0 && n.v.lengthSq() > 2) { snd.bounce(p.distanceTo(camera.position)); n.bounceCd = 0.1; }
    n.m.rotation.x += n.v.z * dt * 4; n.m.rotation.z -= n.v.x * dt * 4;
    if (n.t <= 0) {
      n.alive = false; n.m.visible = false;
      blast(_v1.copy(p).setY(p.y + 0.2), 7.5 * P.mods.nadeR, 170, 1.4, 'player');
    }
  }
}

/* ---------- кадр ---------- */
export function updateWeapons(dt) {
  const w = cur();
  W.cd -= dt; W.nadeCd -= dt; W.heat = Math.max(0, W.heat - dt * 1.8);
  // зміна зброї: опустити, поміняти, підняти
  if (W.next !== W.cur) {
    W.swapK += dt / (0.22 * P.mods.reload);
    if (W.swapK >= 1) { W.swapK = 1; w.m.root.visible = false; W.cur = W.next; cur().m.root.visible = true; W.pumpT = W.boltT = 0; hud.weapons(); hud.ammo(); }
  } else if (W.swapK > 0) W.swapK = Math.max(0, W.swapK - dt / (0.26 * P.mods.reload));
  // перезарядка
  if (W.reloading) {
    W.reloadT -= dt;
    if (W.reloadT <= 0) {
      const c = cur(), need = magSize(c) - c.mag;
      if (c.d.id === 'sg') {
        c.mag++; c.reserve--;
        if (c.mag < magSize(c) && c.reserve > 0) { W.reloadT = W.reloadDur; snd.shell(); } else { W.reloading = false; W.pumpT = 0.5; snd.pump(); }
      } else { const t = Math.min(need, c.reserve); c.mag += t; c.reserve -= t; W.reloading = false; }
      hud.ammo();
    }
  }
  // приціл
  const canAim = G.mode === 'play' && !P.sprinting && W.swapK < 0.3 && !(W.reloading && cur().d.scope) && W.throwT <= 0;
  const want = input.aim && canAim ? 1 : 0;
  W.adsK = clamp(W.adsK + (want ? 1 : -1) * dt * (cur().d.scope ? 5 : 7), 0, 1);
  W.sprintK = lerp(W.sprintK, P.sprinting ? 1 : 0, Math.min(1, dt * 8));
  if (W.throwT > 0) W.throwT -= dt;
  // стрільба
  const firing = input.fire || input.keys.MouseL;
  if (G.mode === 'play' && firing && W.cd <= 0 && W.swapK < 0.15 && W.throwT <= 0 && !P.dead && W.sprintK < 0.5) {
    if (cur().d.auto || !W.fireHeld) fire();
  }
  if (P.sprinting && firing) { P.sprinting = false; }
  W.fireHeld = firing;
  if (W.pumpT > 0) { const t0 = W.pumpT; W.pumpT -= dt; if (t0 > 0.3 && W.pumpT <= 0.3) shell(cur()); }
  if (W.boltT > 0) { const t0 = W.boltT; W.boltT -= dt; if (t0 > 0.5 && W.boltT <= 0.5) shell(cur()); }
  if (W.flashT > 0) { W.flashT -= dt; if (W.flashT <= 0) for (const x of W.list) x.m.flash.visible = x.m.side.visible = false; }
  updateNades(dt);
}

// положення моделі в кадрі: похитування, віддача, анімації
export function weaponView(dt, bobX, bobY) {
  const w = cur(), m = w.m, d = w.d;
  wCam.position.copy(camera.position); wCam.quaternion.copy(camera.quaternion); wCam.updateMatrixWorld();
  const dyaw = P.yaw - W.lastYaw, dpit = P.pitch - W.lastPitch;
  W.lastYaw = P.yaw; W.lastPitch = P.pitch;
  const a = W.adsK, as = a * a * (3 - 2 * a), hipK = 1 - as;
  W.swayX = lerp(W.swayX, clamp(-dyaw * 3, -0.08, 0.08) * (1 - as * 0.8), Math.min(1, dt * 10));
  W.swayY = lerp(W.swayY, clamp(dpit * 3, -0.08, 0.08) * (1 - as * 0.8), Math.min(1, dt * 10));
  W.kick = Math.max(0, W.kick - dt * (d.id === 'ar' ? 14 : 7));
  const ki = W.kick * (d.id === 'ar' ? 1 : 1.8) * (1 - as * 0.5);
  const rlP = W.reloading ? (d.id === 'sg' ? 0.5 : Math.sin(clamp(1 - W.reloadT / W.reloadDur, 0, 1) * Math.PI)) : 0;
  const sw = W.swapK, sp = W.sprintK, th = W.throwT > 0 ? Math.sin((1 - W.throwT / 0.5) * Math.PI) : 0;
  const idle = Math.sin(G.time * 1.3) * 0.003 * hipK;
  for (const x of W.list) x.m.root.visible = x === w;
  m.root.position.copy(camera.position); m.root.quaternion.copy(camera.quaternion);
  const hx = lerp(d.hip[0], d.ads[0], as), hy = lerp(d.hip[1], d.ads[1], as), hz = lerp(d.hip[2], d.ads[2], as);
  m.inner.position.set(
    hx + W.swayX + bobX * 0.5 * hipK - sp * 0.06,
    hy + W.swayY + (bobY * 0.6 + idle) * (1 - as * 0.85) - rlP * 0.05 - sw * 0.3 - sp * 0.03 - th * 0.25 - P.landK * 0.04,
    hz + ki * 0.045 + sp * 0.02);
  m.inner.rotation.set(
    0.03 * hipK + ki * 0.06 - rlP * 0.4 - sw * 0.6 - sp * 0.25,
    0.075 * hipK + W.swayX * 0.6 + sp * 0.7,
    (-0.02 - rlP * 0.45 + W.swayX * 0.8) * hipK + sp * 0.25);
  // анімації частин
  if (m.mag) m.mag.position.y = -0.08 - (W.reloading ? Math.max(0, Math.sin(clamp((W.reloadDur - W.reloadT) / (W.reloadDur * 0.62), 0, 1) * Math.PI)) * 0.25 : 0);
  if (m.pump) { const t = W.pumpT > 0 ? Math.sin(clamp(1 - W.pumpT / 0.6, 0, 1) * Math.PI) : 0; m.pump.position.z = -0.36 + t * 0.085; }
  if (m.bolt) {
    const t = W.boltT > 0 ? 1 - W.boltT / 0.95 : 0;
    const up = t < 0.2 ? t / 0.2 : t > 0.8 ? (1 - t) / 0.2 : 1, back = t > 0.25 && t < 0.75 ? Math.sin((t - 0.25) / 0.5 * Math.PI) : 0;
    m.bolt.rotation.z = up * 1.1; m.bolt.position.z = 0.07 + back * 0.08;
  }
  // оптика: у повному прицілюванні ховаємо модель і показуємо приціл
  const scoped = !!d.scope && as > 0.92;
  m.root.visible = !scoped && (G.mode === 'play' || G.mode === 'paused' || G.mode === 'perk');
  hud.scope(scoped);
  // поле зору
  const z = lerp(1, d.zoom, as);
  camera.fov = G.baseFov / z * (1 + sp * 0.06);
  wCam.fov = G.wFov / lerp(1, d.wzoom, as);
  camera.updateProjectionMatrix(); wCam.updateProjectionMatrix();
  return z;
}
export const nadeList = nades;
