// Вороги: дрони, дрони-камікадзе, крокуючі бойові роботи, бос «Голіаф». Снаряди, вибухи, хвилі.
import { THREE, scene, camera, G, clamp, lerp, rand, pick, TAU, UP } from './core.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { T } from './tex.js';
import { nearBoxes, pushOut, insideBox, lineOfSight, updateFlow, flowDir, navDist, explosives, terrainH } from './world.js';
import { explosion, spark, puff, debrisBurst } from './fx.js';
import { snd, setHum } from './audio.js';
import { P, damagePlayer, onKill, dropLoot, spawnPickup } from './player.js';
import { hud } from './ui.js';

export const enemies = [];
const bolts = [], rockets = [], timers = [];
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3(), _c = new THREE.Color();
const ORIGIN = new THREE.Vector3(0, 0, 2);
const NAME = { drone: 'дрон', kami: 'камікадзе', walker: 'робот', boss: 'Голіаф' };

/* ---------- геометрія ---------- */
function paint(geo, col) {
  geo = geo.index ? geo.toNonIndexed() : geo;
  for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(k)) geo.deleteAttribute(k);
  const n = geo.attributes.position.count, a = new Float32Array(n * 3), c = _c.set(col);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}
const RB = (w, h, d, r = 0.03) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, Math.min(w, h, d) * 0.45));
function droneGeo(bodyCol, kami) {
  const b = [], eye = [], navR = [], navG = [], rotor = [];
  const DARK = 0x18191a, MET = 0xa4a8ad, GL = 0x050505;
  b.push(paint(new THREE.SphereGeometry(0.42, 24, 14).scale(1, 0.42, 1.28), bodyCol));
  b.push(paint(new THREE.SphereGeometry(0.28, 20, 10, 0, TAU, 0, Math.PI / 2).scale(1, 0.62, 1.35).translate(0, 0.12, -0.04), bodyCol));
  for (const a of [Math.PI / 4, -Math.PI / 4]) b.push(paint(new THREE.BoxGeometry(1.45, 0.05, 0.08).rotateY(a).translate(0, 0.03, 0), DARK));
  for (const [x, z] of [[0.51, 0.51], [-0.51, 0.51], [0.51, -0.51], [-0.51, -0.51]]) {
    b.push(paint(new THREE.CylinderGeometry(0.075, 0.085, 0.13, 14).translate(x, 0.1, z), MET));
    b.push(paint(new THREE.CylinderGeometry(0.02, 0.02, 0.05, 8).translate(x, 0.18, z), DARK));
    rotor.push(new THREE.CircleGeometry(0.34, 28).rotateX(-Math.PI / 2).translate(x, 0.2, z));
    (x > 0 ? navG : navR).push(new THREE.SphereGeometry(0.025, 8, 6).translate(x * 1.14, 0.03, z * 1.14));
  }
  for (const s of [-1, 1]) {
    b.push(paint(new THREE.CylinderGeometry(0.018, 0.018, 0.9, 8).rotateX(Math.PI / 2).translate(s * 0.28, -0.32, 0), DARK));
    for (const zz of [-0.25, 0.25]) b.push(paint(new THREE.CylinderGeometry(0.014, 0.014, 0.2, 6).rotateZ(s * 0.35).translate(s * 0.25, -0.22, zz), DARK));
  }
  if (kami) {
    b.push(paint(new THREE.CylinderGeometry(0.11, 0.11, 0.5, 16).rotateX(Math.PI / 2).translate(0, -0.3, 0.02), 0x3b4026));
    b.push(paint(new THREE.ConeGeometry(0.11, 0.18, 16).rotateX(Math.PI / 2).translate(0, -0.3, 0.36), 0x3b4026));
    b.push(paint(new THREE.CylinderGeometry(0.112, 0.112, 0.06, 16).rotateX(Math.PI / 2).translate(0, -0.3, 0.12), 0xd0a020));
    for (const a of [0, Math.PI / 2]) b.push(paint(new THREE.BoxGeometry(0.34, 0.012, 0.12).rotateZ(a).translate(0, -0.3, -0.26), DARK));
  } else {
    b.push(paint(new THREE.CylinderGeometry(0.028, 0.03, 0.42, 10).rotateX(Math.PI / 2).translate(0, -0.17, 0.3), DARK));
    b.push(paint(new THREE.BoxGeometry(0.16, 0.08, 0.2).translate(0, -0.15, 0.12), DARK));
  }
  b.push(paint(new THREE.SphereGeometry(0.13, 18, 12).translate(0, -0.02, 0.5), GL));
  eye.push(new THREE.SphereGeometry(0.065, 12, 8).translate(0, -0.02, 0.585));
  return { body: mergeGeometries(b), eye: mergeGeometries(eye), navR: mergeGeometries(navR), navG: mergeGeometries(navG), rotor: mergeGeometries(rotor) };
}
// робот: окремі частини для анімації ходи
function walkerGeo(boss) {
  const A = boss ? 0x4a3b36 : 0x6b6e5a, B = boss ? 0x2a2624 : 0x34362f, J = 0x8a8d90, R = boss ? 0x8a2a1a : 0xb89a3a;
  const torso = [], visor = [], thigh = [], shin = [];
  torso.push(paint(RB(0.5, 0.2, 0.32, 0.05).translate(0, 0, 0), B));                       // таз
  torso.push(paint(new THREE.CylinderGeometry(0.15, 0.18, 0.28, 14).translate(0, 0.18, 0), J)); // живіт
  torso.push(paint(RB(0.72, 0.52, 0.46, 0.08).translate(0, 0.52, 0), A));                    // груди
  torso.push(paint(RB(0.58, 0.36, 0.08, 0.03).translate(0, 0.52, 0.24), B));                 // нагрудна плита
  torso.push(paint(RB(0.5, 0.06, 0.1, 0.02).translate(0, 0.42, 0.29), R));                   // смуга
  torso.push(paint(RB(0.5, 0.44, 0.26, 0.05).translate(0, 0.55, -0.32), B));                 // рюкзак
  for (let i = 0; i < 4; i++) torso.push(paint(new THREE.BoxGeometry(0.42, 0.025, 0.02).translate(0, 0.42 + i * 0.07, -0.455), 0x111111));
  torso.push(paint(new THREE.CylinderGeometry(0.07, 0.08, 0.14, 10).translate(0, 0.84, 0), J)); // шия
  torso.push(paint(RB(0.32, 0.24, 0.32, 0.05).translate(0, 0.98, 0.02), A));                 // голова
  torso.push(paint(RB(0.28, 0.08, 0.06, 0.02).translate(0, 0.98, 0.17), 0x101010));
  torso.push(paint(new THREE.CylinderGeometry(0.008, 0.008, 0.3, 6).translate(0.1, 1.22, -0.08), 0x222222));
  visor.push(new THREE.BoxGeometry(0.22, 0.035, 0.02).translate(0, 0.985, 0.2));
  for (const s of [-1, 1]) {
    torso.push(paint(new THREE.SphereGeometry(0.13, 12, 10).translate(s * 0.46, 0.66, 0), J));     // плече
    torso.push(paint(RB(0.26, 0.1, 0.32, 0.03).translate(s * 0.48, 0.79, 0), A));               // наплічник
    torso.push(paint(RB(0.13, 0.34, 0.13, 0.03).translate(s * 0.5, 0.48, 0.02), B));             // плече
    torso.push(paint(RB(0.15, 0.15, 0.46, 0.03).translate(s * 0.5, 0.3, 0.2), A));               // передпліччя
    torso.push(paint(new THREE.CylinderGeometry(0.045, 0.05, 0.36, 12).rotateX(Math.PI / 2).translate(s * 0.5, 0.3, 0.58), 0x1c1c1c)); // ствол
    torso.push(paint(new THREE.CylinderGeometry(0.06, 0.06, 0.06, 12).rotateX(Math.PI / 2).translate(s * 0.5, 0.3, 0.75), 0x1c1c1c));
    if (boss) {
      torso.push(paint(RB(0.36, 0.3, 0.46, 0.04).translate(s * 0.55, 1.02, -0.05), B));          // ракетні блоки
      for (let i = 0; i < 4; i++) torso.push(paint(new THREE.CylinderGeometry(0.045, 0.045, 0.02, 10).rotateX(Math.PI / 2).translate(s * 0.55 + (i % 2 ? 0.08 : -0.08), 1.02 + (i < 2 ? 0.07 : -0.07), 0.19), 0x080808));
    }
  }
  thigh.push(paint(RB(0.2, 0.52, 0.24, 0.05).translate(0, -0.26, 0), A));
  thigh.push(paint(new THREE.CylinderGeometry(0.09, 0.09, 0.22, 12).rotateZ(Math.PI / 2).translate(0, -0.5, 0), J));
  thigh.push(paint(new THREE.CylinderGeometry(0.1, 0.1, 0.24, 12).rotateZ(Math.PI / 2), J));
  shin.push(paint(RB(0.17, 0.46, 0.2, 0.04).translate(0, -0.24, 0.0), B));
  shin.push(paint(RB(0.14, 0.32, 0.05, 0.02).translate(0, -0.2, 0.11), A));
  shin.push(paint(RB(0.24, 0.08, 0.4, 0.03).translate(0, -0.47, 0.06), B));
  return { torso: mergeGeometries(torso), visor: mergeGeometries(visor), thigh: mergeGeometries(thigh), shin: mergeGeometries(shin) };
}

let GEO, MAT;
export function buildEnemies() {
  GEO = { drone: droneGeo(0x585e57, false), kami: droneGeo(0x8a4a2a, true), walker: walkerGeo(false), boss: walkerGeo(true) };
  MAT = {
    body: new THREE.MeshStandardMaterial({ ...T.metal, vertexColors: true, metalness: 0.5, roughness: 0.9 }),
    eye: new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.06, 0.03).multiplyScalar(9) }),
    eyeK: new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.25, 0.02).multiplyScalar(9) }),
    navR: new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.05, 0.05).multiplyScalar(6) }),
    navG: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.1, 1, 0.2).multiplyScalar(5) }),
    rotor: new THREE.MeshBasicMaterial({ map: T.rotor, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
    visor: new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.12, 0.05).multiplyScalar(8) }),
    visorB: new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.4, 0.05).multiplyScalar(10) }),
    bolt: new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.1, 0.05).multiplyScalar(10) }),
    boltW: new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.55, 0.1).multiplyScalar(9) }),
    rocket: new THREE.MeshStandardMaterial({ color: 0x5a5d55, metalness: 0.6, roughness: 0.5 }),
    flame: new THREE.SpriteMaterial({ map: T.flash, color: new THREE.Color(3, 2, 1.2), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })
  };
  const mk = (geo, mat, cast = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; return m; };
  for (const [kind, n] of [['drone', 10], ['kami', 8]]) for (let i = 0; i < n; i++) {
    const g = new THREE.Group(), G2 = GEO[kind], bodyMat = MAT.body.clone();
    g.add(mk(G2.body, bodyMat), mk(G2.eye, kind === 'kami' ? MAT.eyeK : MAT.eye, false), mk(G2.navR, MAT.navR, false), mk(G2.navG, MAT.navG, false), mk(G2.rotor, MAT.rotor, false));
    const s = kind === 'kami' ? 1.15 : 1.45; g.scale.setScalar(s); g.visible = false; scene.add(g);
    enemies.push({ kind, g, bodyMat, alive: false, hp: 0, maxHp: 1, vel: new THREE.Vector3(), yaw: 0, flash: 0, scale: s, bound: 0.75 * s, parts: [[0, 0, 0.05, 0.72, 1]], ph: rand(0, 10), alt: 6, pref: 15, orbit: 1, orbitSpd: 0.3, fireT: 2, demo: false, beepT: 0 });
  }
  for (const [kind, n] of [['walker', 8], ['boss', 1]]) for (let i = 0; i < n; i++) {
    const g = new THREE.Group(), G2 = GEO[kind], bodyMat = MAT.body.clone();
    const hip = new THREE.Group(); hip.position.y = 1.05; g.add(hip);
    const torso = new THREE.Group(); hip.add(torso);
    torso.add(mk(G2.torso, bodyMat), mk(G2.visor, kind === 'boss' ? MAT.visorB : MAT.visor, false));
    const legs = [];
    for (const s of [-1, 1]) {
      const th = new THREE.Group(); th.position.set(s * 0.17, 0, 0); hip.add(th); th.add(mk(G2.thigh, bodyMat));
      const sh = new THREE.Group(); sh.position.y = -0.5; th.add(sh); sh.add(mk(G2.shin, bodyMat));
      legs.push({ th, sh });
    }
    const s = kind === 'boss' ? 2.2 : 1.15; g.scale.setScalar(s); g.visible = false; g.rotation.order = 'YXZ'; scene.add(g);
    const parts = [[0, 2.03, 0.02, 0.2, 2.5], [0, 1.57, 0, 0.42, 1], [0, 1.08, 0, 0.3, 0.8], [-0.17, 0.55, 0, 0.17, 0.7], [0.17, 0.55, 0, 0.17, 0.7], [-0.17, 0.2, 0, 0.15, 0.6], [0.17, 0.2, 0, 0.15, 0.6], [-0.5, 1.4, 0.15, 0.17, 0.8], [0.5, 1.4, 0.15, 0.17, 0.8]];
    if (kind === 'boss') parts[0][4] = 1.8;
    enemies.push({ kind, g, hip, torso, legs, bodyMat, alive: false, hp: 0, maxHp: 1, vel: new THREE.Vector3(), yaw: 0, flash: 0, scale: s, bound: 1.3 * s, parts, ph: 0, fireT: 2, burst: 0, burstT: 0, rocketT: 4, salvo: 0, losT: 0, los: false, dying: 0, stuckT: 0, flankT: 0, flank: new THREE.Vector3(), demo: false, side: 1, lastPos: new THREE.Vector3(), aimPitch: 0 });
  }
  const boltGeo = new THREE.SphereGeometry(0.08, 10, 8).scale(1, 1, 4.5);
  for (let i = 0; i < 60; i++) { const m = new THREE.Mesh(boltGeo, MAT.bolt); m.visible = false; scene.add(m); bolts.push({ m, v: new THREE.Vector3(), life: 0, from: new THREE.Vector3(), dmg: 10 }); }
  const rg = [paint(new THREE.CylinderGeometry(0.07, 0.07, 0.7, 12).rotateX(Math.PI / 2), 0x5a5d55), paint(new THREE.ConeGeometry(0.07, 0.2, 12).rotateX(Math.PI / 2).translate(0, 0, 0.45), 0x8a2a1a)];
  for (const a of [0, Math.PI / 2]) rg.push(paint(new THREE.BoxGeometry(0.3, 0.01, 0.12).rotateZ(a).translate(0, 0, -0.3), 0x222222));
  const rocketGeo = mergeGeometries(rg);
  const rMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.5, roughness: 0.5 });
  for (let i = 0; i < 12; i++) {
    const m = new THREE.Mesh(rocketGeo, rMat); m.castShadow = true; m.visible = false;
    const f = new THREE.Sprite(MAT.flame); f.scale.setScalar(0.6); f.position.z = -0.45; m.add(f);
    scene.add(m); rockets.push({ m, v: new THREE.Vector3(), life: 0, trail: 0 });
  }
}

/* ---------- службове ---------- */
export function later(t, fn) { timers.push({ t, fn }); }
const alive = () => enemies.filter(e => e.alive && !e.demo);
export const aliveCount = () => { let n = 0; for (const e of enemies) if (e.alive && !e.demo) n++; return n; };
export function getBoss() { return enemies.find(e => e.kind === 'boss' && e.alive); }
function center(e, out) { return out.set(0, e.kind === 'walker' || e.kind === 'boss' ? 1.2 * e.scale : 0, 0).add(e.g.position); }
function partWorld(e, p, out) {
  const s = e.scale, c = Math.cos(e.yaw), sn = Math.sin(e.yaw);
  const lx = p[0] * s, lz = p[2] * s;
  return out.set(e.g.position.x + lx * c + lz * sn, e.g.position.y + p[1] * s, e.g.position.z - lx * sn + lz * c);
}
export function resetEnemies() {
  for (const e of enemies) { e.alive = false; e.g.visible = false; e.dying = 0; }
  for (const b of bolts) { b.life = 0; b.m.visible = false; }
  for (const r of rockets) { r.life = 0; r.m.visible = false; }
  timers.length = 0;
  for (const x of explosives) { x.alive = true; x.box.dead = false; for (const m of x.meshes) m.visible = true; }
  WV.queue.length = 0; WV.n = 0;
}

/* ---------- влучання ---------- */
export function rayEnemies(o, d, maxT) {
  let best = maxT, hit = null, mult = 1;
  for (const e of enemies) {
    if (!e.alive || e.dying) continue;
    center(e, _v1).sub(o);
    const t0 = _v1.dot(d); if (t0 < -e.bound) continue;
    if (_v1.lengthSq() - t0 * t0 > e.bound * e.bound * 2.2) continue;
    for (const p of e.parts) {
      partWorld(e, p, _v2).sub(o);
      const R = p[3] * e.scale, t = _v2.dot(d); if (t < 0) continue;
      const d2 = _v2.lengthSq() - t * t; if (d2 > R * R) continue;
      const th = t - Math.sqrt(R * R - d2);
      if (th < best) { best = th; hit = e; mult = p[4]; }
    }
  }
  return hit ? { t: best, e: hit, mult } : null;
}
export function hurtEnemy(e, dmg, point, dir, head, fromPlayer = true) {
  if (!e.alive || e.dying) return;
  if (e.kind === 'boss' && !fromPlayer) dmg *= 0.5;
  e.hp -= dmg; e.flash = 1;
  if (e.kind === 'walker' || e.kind === 'boss') { snd.metal(point ? point.distanceTo(camera.position) : 10); if (dir && e.kind === 'walker') e.g.position.addScaledVector(_v4.set(dir.x, 0, dir.z), Math.min(0.15, dmg / 600)); }
  const dead = e.hp <= 0;
  if (fromPlayer) { hud.hit(head, dead); if (head) snd.head(); else snd.hit(); }
  if (e.kind === 'boss') hud.boss(e);
  if (dead) kill(e, head, fromPlayer);
}
const SCORE = { drone: 100, kami: 80, walker: 150, boss: 2500 };
function kill(e, head, fromPlayer) {
  const p = center(e, new THREE.Vector3());
  if (!e.demo) {
    G.kills++; G.score += SCORE[e.kind] + (head ? 50 : 0);
    onKill(); hud.top(); if (fromPlayer) snd.kill();
    if (e.kind !== 'boss') dropLoot(e.g.position, e.kind === 'walker' ? 1.3 : 0.8);
  }
  if (e.kind === 'walker' || e.kind === 'boss') {
    e.dying = 0.001; e.hp = 0;
    if (e.kind === 'boss') { hud.boss(null); hud.banner('Голіафа знищено', '+2500 очок'); }
    return;
  }
  e.alive = false; e.g.visible = false;
  if (e.kind === 'kami') blast(p, 5, 55, 1.1, 'enemy');
  else explosion(p, 0.9);
}
export function blowExplosive(x) {
  if (!x.alive) return;
  x.alive = false; x.box.dead = true; for (const m of x.meshes) m.visible = false;
  blast(x.pos, x.big ? 11 : 7, x.big ? 220 : 140, x.big ? 2.4 : 1.35, 'barrel');
}
export function blast(p, radius, dmg, size, src) {
  explosion(p, size);
  for (const e of enemies) {
    if (!e.alive || e.dying) continue;
    const d = center(e, _v1).distanceTo(p) - e.bound * 0.5;
    if (d < radius) hurtEnemy(e, dmg * Math.pow(1 - Math.max(0, d) / radius, 0.8), null, null, false, src !== 'enemy');
  }
  if (G.mode === 'play' && !P.dead) {
    _v2.copy(P.pos); _v2.y += 1.1;
    const d = _v2.distanceTo(p);
    if (d < radius) {
      let k = 1 - d / radius;
      if (!lineOfSight(p, _v2)) k *= 0.3;
      damagePlayer(dmg * 0.55 * k * (src === 'player' ? 0.7 : 1), p);
      P.vel.addScaledVector(_v3.subVectors(_v2, p).normalize(), 6 * k);
      if (P.vel.y > 0.5) P.onGround = false;
    }
  }
  for (const x of explosives) if (x.alive && x.pos.distanceTo(p) < radius * 0.65) later(rand(0.12, 0.3), () => blowExplosive(x));
  for (const b of rockets) if (b.life > 0 && b.m.position.distanceTo(p) < radius * 0.5) b.life = 0.0001;
}

/* ---------- поява ---------- */
const WALK_SPAWNS = [[0, -80], [0, 80], [-42, -46], [25, -46.5], [46, -37.5], [-50, 34], [36, 29], [-60, -10], [52, -14], [-28, 62], [60, 2], [-8, -62], [15, 52]];
function freeSpot(x, z, r = 0.7) { for (const b of nearBoxes(x, z, r)) if (b.y0 < 2 && x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r) return false; return true; }
export function spawn(kind, demo = false) {
  const e = enemies.find(q => q.kind === kind && !q.alive); if (!e) return null;
  const hpK = 1 + Math.max(0, G.wave - 1) * 0.07;
  e.alive = true; e.demo = demo; e.flash = 0; e.dying = 0; e.vel.set(0, 0, 0);
  e.g.rotation.set(0, 0, 0); e.g.visible = true; e.bodyMat.emissive.setScalar(0);
  const tgt = demo ? ORIGIN : P.pos;
  if (kind === 'drone' || kind === 'kami') {
    const a = Math.random() * TAU, r = demo ? 22 : 85;
    e.g.position.set(tgt.x + Math.cos(a) * r, demo ? 8 : rand(14, 20), tgt.z + Math.sin(a) * r);
    e.hp = e.maxHp = (kind === 'kami' ? 40 : 100) * hpK;
    e.alt = rand(4.3, 8); e.pref = rand(11, 20); e.orbit = Math.random() < 0.5 ? -1 : 1; e.orbitSpd = rand(0.18, 0.4);
    e.fireT = rand(1.5, 3); e.ph = Math.random() * 10; e.beepT = 0;
  } else {
    let best = null, bs = -1;
    for (let i = 0; i < 8; i++) {
      const s = pick(WALK_SPAWNS), x = s[0] + rand(-2, 2), z = s[1] + rand(-2, 2);
      if (!freeSpot(x, z, kind === 'boss' ? 1.4 : 0.7)) continue;
      const d = Math.hypot(x - tgt.x, z - tgt.z);
      const score = (demo ? 40 - Math.abs(d - 25) : (d > 28 ? 50 : d)) + rand(0, 30);
      if (score > bs) { bs = score; best = [x, z]; }
    }
    if (!best) best = [0, -80];
    e.g.position.set(best[0], 0, best[1]);
    e.hp = e.maxHp = kind === 'boss' ? 1800 + G.wave * 160 : 170 * hpK;
    e.fireT = rand(1.2, 2.5); e.burst = 0; e.rocketT = 3; e.losT = rand(0, 0.3); e.los = false; e.stuckT = 0; e.flankT = 0;
    e.yaw = Math.atan2(tgt.x - e.g.position.x, tgt.z - e.g.position.z); e.side = Math.random() < 0.5 ? -1 : 1;
    e.lastPos.copy(e.g.position); e.hip.position.y = 1.05; e.torso.rotation.set(0, 0, 0);
    if (kind === 'boss') { hud.boss(e); snd.boss(); }
  }
  return e;
}
export function spawnDemo() {
  for (let i = 0; i < 3; i++) { const d = spawn('drone', true); if (d) { d.alt = rand(5, 9); d.pref = rand(8, 18); } }
  for (let i = 0; i < 2; i++) spawn('walker', true);
}

/* ---------- снаряди ---------- */
function fireBolt(from, target, speed, dmg, mat, inacc) {
  const b = bolts.find(q => q.life <= 0); if (!b) return;
  _v3.copy(target); _v3.x += rand(-inacc, inacc); _v3.y += rand(-inacc * 0.5, inacc * 0.5); _v3.z += rand(-inacc, inacc);
  b.m.material = mat; b.m.position.copy(from); b.from.copy(from); b.v.subVectors(_v3, from).normalize().multiplyScalar(speed);
  b.life = 4; b.dmg = dmg; b.m.lookAt(_v3); b.m.visible = true;
}
function fireRocket(from, dir) {
  const r = rockets.find(q => q.life <= 0); if (!r) return;
  r.m.position.copy(from); r.v.copy(dir).normalize().multiplyScalar(15); r.life = 6; r.trail = 0;
  r.m.lookAt(_v1.copy(from).add(r.v)); r.m.visible = true;
  snd.rocket(from.distanceTo(camera.position));
}
function hitsPlayer(p, prev) {
  if (G.mode !== 'play' || P.dead) return false;
  const top = P.pos.y + (P.crouch ? 1.15 : 1.75), y = clamp(p.y, P.pos.y + 0.3, top - 0.25);
  _v4.set(P.pos.x, y, P.pos.z);
  return _v4.distanceTo(p) < 0.5 || _v4.distanceTo(_v1.lerpVectors(prev, p, 0.5)) < 0.5;
}
const BOLTC = new THREE.Color(1, 0.25, 0.15), BOLTW = new THREE.Color(1, 0.6, 0.2);
function updateProjectiles(dt) {
  const prev = new THREE.Vector3();
  for (const b of bolts) {
    if (b.life <= 0) continue;
    b.life -= dt;
    prev.copy(b.m.position);
    const steps = Math.max(1, Math.ceil(b.v.length() * dt / 0.3));
    let done = false;
    for (let s = 0; s < steps && !done; s++) {
      const p0 = _v2.copy(b.m.position);
      b.m.position.addScaledVector(b.v, dt / steps);
      if (hitsPlayer(b.m.position, p0)) { damagePlayer(b.dmg, b.from); done = true; }
      else if (insideBox(b.m.position)) { spark(b.m.position, 8, 4, b.m.material === MAT.bolt ? BOLTC : BOLTW, 0.35, 0.5); done = true; }
    }
    if (done || b.life <= 0) { b.life = 0; b.m.visible = false; }
  }
  for (const r of rockets) {
    if (r.life <= 0) continue;
    r.life -= dt;
    if (r.life <= 0) { blast(r.m.position, 4.5, 45, 1.1, 'enemy'); r.m.visible = false; continue; }
    // самонаведення
    if (G.mode === 'play') {
      _v1.copy(P.pos); _v1.y += 1; _v1.sub(r.m.position).normalize();
      _v2.copy(r.v).normalize();
      const k = Math.min(1, dt * 0.9); _v2.lerp(_v1, k).normalize(); r.v.copy(_v2).multiplyScalar(15);
    }
    prev.copy(r.m.position);
    r.m.position.addScaledVector(r.v, dt);
    r.m.lookAt(_v3.copy(r.m.position).add(r.v));
    r.trail -= dt;
    if (r.trail <= 0) { r.trail = 0.035; puff(_v3.copy(r.m.position).addScaledVector(r.v, -0.04), { life: 1.4, s0: 0.25, s1: 1.4, a: 0.5, color: _c.setRGB(0.6, 0.58, 0.55), v: _v4.set(rand(-0.2, 0.2), 0.3, rand(-0.2, 0.2)) }); }
    if (hitsPlayer(r.m.position, prev) || insideBox(r.m.position)) { r.life = 0; r.m.visible = false; blast(prev, 4.5, 45, 1.1, 'enemy'); }
  }
}

/* ---------- поведінка ---------- */
const flowV = { x: 0, z: 0 };
let flowT = 0, navOK = false;
function droneUpdate(e, dt, tgt) {
  const p = e.g.position;
  const dx = p.x - tgt.x, dz = p.z - tgt.z, dist = Math.hypot(dx, dz) || 1;
  let want;
  if (e.kind === 'kami' && !e.demo) {
    // пікірує на гравця
    want = _v1.set(tgt.x, tgt.y + 1.2, tgt.z);
    if (dist > 9) want.y = Math.max(want.y, 6);
    for (const b of nearBoxes(p.x + e.vel.x * 0.5, p.z + e.vel.z * 0.5, 1.5)) if (b.y1 > p.y - 1.5 && dist > 4) want.y = Math.max(want.y, b.y1 + 1.5);
    const acc = _v2.subVectors(want, p).normalize().multiplyScalar(26).addScaledVector(e.vel, -1.6);
    e.vel.addScaledVector(acc, dt);
    const maxS = 10 + Math.min(G.wave, 12) * 0.3; if (e.vel.length() > maxS) e.vel.setLength(maxS);
    p.addScaledVector(e.vel, dt);
    const d3 = p.distanceTo(_v3.set(tgt.x, tgt.y + 1.1, tgt.z));
    e.beepT -= dt; if (e.beepT <= 0) { snd.beep(p.distanceTo(camera.position)); e.beepT = clamp(d3 / 25, 0.09, 0.7); }
    MAT.eyeK.color.setRGB(1, 0.25, 0.02).multiplyScalar(e.beepT < 0.06 ? 14 : 4);
    if (d3 < 1.9 && G.mode === 'play') { e.hp = 0; kill(e, false, false); return dist; }
  } else {
    const ang = Math.atan2(dz, dx) + e.orbit * e.orbitSpd * 1.2;
    want = _v1.set(tgt.x + Math.cos(ang) * e.pref, e.alt + Math.sin(G.time * 1.3 + e.ph) * 0.7 + (tgt.y > 1 ? tgt.y : 0), tgt.z + Math.sin(ang) * e.pref);
    for (const b of nearBoxes(want.x, want.z, 1.2)) want.y = Math.max(want.y, b.y1 + 1.8);
    for (const b of nearBoxes(p.x, p.z, 1.2)) if (p.y < b.y1 + 1.2) want.y = Math.max(want.y, b.y1 + 2);
    const acc = _v2.subVectors(want, p).multiplyScalar(1.6).addScaledVector(e.vel, -1.2);
    for (const o of enemies) if (o !== e && o.alive && (o.kind === 'drone' || o.kind === 'kami')) { const s = _v3.subVectors(p, o.g.position), l2 = s.lengthSq(); if (l2 < 9 && l2 > 1e-4) acc.addScaledVector(s, 6 / l2); }
    e.vel.addScaledVector(acc, dt);
    const maxS = 6 + Math.min(G.wave, 10) * 0.35; if (e.vel.length() > maxS) e.vel.setLength(maxS);
    p.addScaledVector(e.vel, dt);
    if (G.mode === 'play' && !e.demo) {
      e.fireT -= dt;
      if (e.fireT <= 0 && dist < 45) {
        e.fireT = rand(1.4, 2.6) * Math.max(0.55, 1 - G.wave * 0.04);
        const from = _v1.set(0, -0.25, 0.8).applyQuaternion(e.g.quaternion).add(p);
        const target = _v2.copy(P.pos); target.y += P.crouch ? 0.8 : 1.2;
        if (lineOfSight(from, target)) {
          const d = from.distanceTo(target);
          target.addScaledVector(P.vel, d / 26 * rand(0, 0.9));
          fireBolt(from, target, 26, rand(6, 9) * (1 + Math.min(G.wave, 15) * 0.03), MAT.bolt, 0.6 + d * 0.035);
          snd.laser(d);
        }
      }
    }
  }
  const yawT = Math.atan2(tgt.x - p.x, tgt.z - p.z);
  let dy = yawT - e.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); e.yaw += dy * Math.min(1, dt * 3);
  const lv = _v2.copy(e.vel).applyAxisAngle(UP, -e.yaw);
  e.g.rotation.set(clamp(lv.z * 0.06, -0.45, 0.45), e.yaw, clamp(-lv.x * 0.06, -0.45, 0.45), 'YXZ');
  return Math.hypot(dist, p.y - tgt.y - 1.6);
}
function walkerUpdate(e, dt, tgt) {
  const p = e.g.position, boss = e.kind === 'boss', s = e.scale;
  if (e.dying) {
    e.dying += dt;
    const k = clamp(e.dying / 0.8, 0, 1);
    e.g.rotation.x = -k * k * 1.3; e.hip.position.y = 1.05 - k * 0.35;
    if (e.dying > 0.8) {
      e.alive = false; e.g.visible = false; e.dying = 0;
      const c = center(e, new THREE.Vector3()); c.y = 0.8 * s;
      explosion(c, boss ? 2.6 : 1);
      if (boss) { for (let i = 0; i < 4; i++) later(0.2 + i * 0.25, () => explosion(_v1.set(c.x + rand(-2, 2), rand(1, 4), c.z + rand(-2, 2)), 1.5)); for (const t of ['health', 'armor', 'ammo', 'nade']) spawnPickup(t, c.x + rand(-2.5, 2.5), c.z + rand(-2.5, 2.5), 60); }
    }
    return 999;
  }
  const dx = tgt.x - p.x, dz = tgt.z - p.z, dist = Math.hypot(dx, dz);
  // огляд
  e.losT -= dt;
  const eye = _v1.set(p.x, p.y + 2 * s, p.z), chest = _v2.set(tgt.x, tgt.y + (P.crouch ? 0.85 : 1.3), tgt.z);
  if (e.losT <= 0) { e.losT = 0.25; e.los = !e.demo && G.mode === 'play' && dist < 70 && lineOfSight(eye, chest); }
  // рух
  let mvx = 0, mvz = 0;
  const pref = boss ? 18 : 13 + (e.side > 0 ? 5 : 0);
  if (e.demo) {
    e.yaw += Math.sin(G.time * 0.4 + e.ph) * dt * 0.4;
  } else if (e.flankT > 0) {
    e.flankT -= dt; const fx = e.flank.x - p.x, fz = e.flank.z - p.z, l = Math.hypot(fx, fz);
    if (l > 0.6) { mvx = fx / l; mvz = fz / l; } else e.flankT = 0;
  } else if (!(e.los && dist < pref)) {
    if (navOK) flowDir(p.x, p.z, flowV); else { flowV.x = dx / (dist || 1); flowV.z = dz / (dist || 1); }
    mvx = flowV.x; mvz = flowV.z;
    if (!mvx && !mvz && !e.los) { e.flankT = 2.5; const a = rand(0, TAU); e.flank.set(p.x + Math.cos(a) * 9, 0, p.z + Math.sin(a) * 9); }
  } else if (!boss) {
    // кружляє навколо гравця, поки стріляє
    mvx = -dz / (dist || 1) * e.side * 0.5; mvz = dx / (dist || 1) * e.side * 0.5;
    if (Math.random() < dt * 0.3) e.side *= -1;
  }
  const spd = (boss ? 1.7 : 2.5 + Math.min(G.wave, 12) * 0.05) * (e.flash > 0.5 ? 0.5 : 1);
  e.vel.x = lerp(e.vel.x, mvx * spd, Math.min(1, dt * 5)); e.vel.z = lerp(e.vel.z, mvz * spd, Math.min(1, dt * 5));
  p.x += e.vel.x * dt; p.z += e.vel.z * dt;
  pushOut(p, boss ? 1.2 : 0.5, 0, 2 * s, 0.3);
  for (const o of enemies) {
    if (o === e || !o.alive || o.dying || (o.kind !== 'walker' && o.kind !== 'boss')) continue;
    const ox = p.x - o.g.position.x, oz = p.z - o.g.position.z, l2 = ox * ox + oz * oz, R = (boss || o.kind === 'boss') ? 2.4 : 1.1;
    if (l2 < R * R && l2 > 1e-4) { const l = Math.sqrt(l2), k = (R - l) * 0.5; p.x += ox / l * k; p.z += oz / l * k; }
  }
  if (!e.demo && G.mode === 'play') {
    // гравець не проходить крізь робота
    const px = P.pos.x - p.x, pz = P.pos.z - p.z, l2 = px * px + pz * pz, R = boss ? 1.5 : 0.85;
    if (l2 < R * R && l2 > 1e-4 && P.pos.y < 2 * s) { const l = Math.sqrt(l2); P.pos.x = p.x + px / l * R; P.pos.z = p.z + pz / l * R; }
    // застряг — обходимо
    e.stuckT += dt;
    if (e.stuckT > 1.5) { if (p.distanceTo(e.lastPos) < 0.6 && (mvx || mvz) && e.flankT <= 0) { e.flankT = 2; const a = rand(0, TAU); e.flank.set(p.x + Math.cos(a) * 6, 0, p.z + Math.sin(a) * 6); } e.stuckT = 0; e.lastPos.copy(p); }
  }
  // поворот: до гравця, якщо бачить, інакше за рухом
  const hs = Math.hypot(e.vel.x, e.vel.z);
  const yawT = e.los ? Math.atan2(dx, dz) : hs > 0.3 ? Math.atan2(e.vel.x, e.vel.z) : e.yaw;
  let dy = yawT - e.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); e.yaw += dy * Math.min(1, dt * (boss ? 2 : 4));
  e.g.rotation.set(0, e.yaw, 0);
  // хода
  const ph0 = e.ph;
  e.ph += hs * dt * (boss ? 1.9 : 3.4);
  const A = clamp(hs / spd, 0, 1);
  for (let i = 0; i < 2; i++) {
    const f = e.ph + i * Math.PI;
    e.legs[i].th.rotation.x = -Math.sin(f) * 0.55 * A;
    e.legs[i].sh.rotation.x = Math.max(0, Math.cos(f)) * 0.9 * A;
  }
  e.hip.position.y = 1.05 - 0.04 * A + Math.cos(e.ph * 2) * 0.03 * A;
  e.torso.rotation.z = Math.sin(e.ph) * 0.04 * A;
  if (Math.floor(ph0 / Math.PI) !== Math.floor(e.ph / Math.PI)) {
    const d = p.distanceTo(camera.position);
    if (d < 25) snd.servo(d);
    if (boss && d < 40) { G.shake = Math.max(G.shake, 0.2 * (1 - d / 40)); snd.land(0.4 * (1 - d / 40)); }
  }
  // руки дивляться на гравця
  const pitch = e.los ? Math.atan2(chest.y - (p.y + 1.35 * s), dist) : 0;
  e.aimPitch = lerp(e.aimPitch, pitch, Math.min(1, dt * 5));
  e.torso.rotation.x = -e.aimPitch * 0.6;
  // стрільба
  if (G.mode === 'play' && !e.demo && !P.dead) {
    e.fireT -= dt;
    if (e.los && e.fireT <= 0 && dist < (boss ? 60 : 48) && e.burst <= 0) { e.burst = boss ? 6 : 3; e.burstT = 0; e.fireT = rand(2.0, 3.2) * Math.max(0.6, 1 - G.wave * 0.03); snd.burst(dist); }
    if (e.burst > 0) {
      e.burstT -= dt;
      if (e.burstT <= 0) {
        e.burst--; e.burstT = boss ? 0.09 : 0.11;
        const sd = e.burst % 2 ? 1 : -1;
        const from = _v3.set(sd * 0.5 * s, 1.35 * s, 0.85 * s).applyAxisAngle(UP, e.yaw).add(p);
        const target = _v4.copy(chest).addScaledVector(P.vel, dist / 34 * 0.5);
        fireBolt(from, target, 34, (boss ? 8 : rand(5, 7)) * (1 + Math.min(G.wave, 15) * 0.03), MAT.boltW, 0.5 + dist * (0.04 - Math.min(G.wave, 10) * 0.0018));
        spark(from, 3, 3, BOLTW, 0.15);
      }
    }
    if (boss) {
      e.rocketT -= dt;
      if (e.rocketT <= 0 && e.los) { e.salvo = 3; e.rocketT = 5.5; }
      if (e.salvo > 0 && e.rocketT < 5.5 - (3 - e.salvo) * 0.35) {
        const sd = e.salvo % 2 ? 1 : -1; e.salvo--;
        const from = _v3.set(sd * 0.55 * s, 2.1 * s, 0.3 * s).applyAxisAngle(UP, e.yaw).add(p);
        fireRocket(from, _v4.set(Math.sin(e.yaw), 0.35, Math.cos(e.yaw)));
      }
    }
  }
  return Math.hypot(dist, 1);
}

export function updateEnemies(dt) {
  for (let i = timers.length - 1; i >= 0; i--) { timers[i].t -= dt; if (timers[i].t <= 0) { const f = timers[i].fn; timers.splice(i, 1); f(); } }
  const tgt = G.mode === 'menu' ? ORIGIN : P.pos;
  if (G.mode === 'play') { flowT -= dt; if (flowT <= 0) { flowT = 0.4; updateFlow(P.pos.x, P.pos.z); navOK = true; } }
  else navOK = false;
  let nearestDrone = 999;
  for (const e of enemies) {
    if (!e.alive) continue;
    let d;
    if (e.kind === 'drone' || e.kind === 'kami') { d = droneUpdate(e, dt, tgt); if (e.kind === 'drone') nearestDrone = Math.min(nearestDrone, d); }
    else d = walkerUpdate(e, dt, tgt);
    if (e.flash > 0) { e.flash -= dt * 6; e.bodyMat.emissive.setRGB(1, 0.6, 0.4).multiplyScalar(Math.max(0, e.flash) * 0.6); }
  }
  MAT.navR.visible = MAT.navG.visible = (G.time % 1) < 0.15;
  T.rotor.rotation += dt * 40;
  setHum(G.mode === 'play' || G.mode === 'menu' ? clamp(1.6 / (nearestDrone + 2), 0, G.mode === 'menu' ? 0.04 : 0.12) : 0);
  updateProjectiles(dt);
}

/* ---------- хвилі ---------- */
export const WV = { n: 0, queue: [], spawnT: 0, maxAlive: 4 };
export function startWave(n) {
  WV.n = n; G.wave = n;
  const boss = n % 5 === 0;
  const q = [];
  const drones = boss ? Math.ceil(n / 3) : 1 + Math.ceil(n * 0.8);
  const walkers = boss ? Math.floor(n / 3) : 1 + Math.floor(n * 0.6);
  const kami = n >= 2 ? Math.floor(n * 0.5) + (boss ? 0 : 1) : 0;
  for (let i = 0; i < drones; i++) q.push('drone');
  for (let i = 0; i < walkers; i++) q.push('walker');
  for (let i = 0; i < kami; i++) q.push('kami');
  q.sort(() => Math.random() - 0.5);
  if (boss) q.unshift('boss');
  WV.queue = q; WV.spawnT = 1.2; WV.maxAlive = Math.min(4 + n, 12);
  const parts = [];
  if (boss) parts.push('БОС: Голіаф');
  if (drones) parts.push(`дронів ${drones}`);
  if (walkers) parts.push(`роботів ${walkers}`);
  if (kami) parts.push(`камікадзе ${kami}`);
  hud.banner(`Хвиля ${n}`, parts.join(' · '));
  snd.wave();
  hud.top();
}
export function updateWaves(dt) {
  const a = aliveCount();
  if (WV.queue.length) {
    WV.spawnT -= dt;
    if (WV.spawnT <= 0 && a < WV.maxAlive) { spawn(WV.queue.shift()); WV.spawnT = rand(0.7, 1.8); }
    return false;
  }
  return a === 0 && !enemies.some(e => e.alive && !e.demo);
}
export const radarList = enemies;
