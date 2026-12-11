// Персонаж: рух (біг, стрибок, присідання), здоров'я, броня, аптечки, витривалість, посилення, підбирання речей.
import { THREE, scene, camera, G, input, clamp, lerp, rand, pick, TAU, UP } from './core.js';
import { pushOut, floorAt, ceilingAt, ARENA, pickupSpots } from './world.js';
import { T } from './tex.js';
import { snd } from './audio.js';
import { hud } from './ui.js';
import { W, refillAmmo, ammoFull, onPerkMag } from './weapons.js';

export const P = {
  pos: new THREE.Vector3(0, 0, 6), vel: new THREE.Vector3(), yaw: 0, pitch: 0,
  hp: 100, maxHp: 100, armor: 0, maxArmor: 100, stamina: 1, tired: false,
  onGround: true, crouch: false, crouchK: 0, sprinting: false, moving: 0, eyeY: 1.62,
  lastHit: -10, bob: 0, dead: false, grenades: 2, medkits: 1, healT: 0, healLeft: 0, stepD: 0, landK: 0, lastSprint: -10,
  mods: null, perks: []
};
const baseMods = () => ({ reload: 1, dmg: 1, head: 1, mag: 1, spread: 1, stamina: 1, speed: 1, nadeR: 1, vamp: 0, medk: 1, armorAbs: 0.6, regenCap: 40, regen: 4 });
P.mods = baseMods();
const R = 0.38, STAND = 1.75, CROUCH = 1.15, EYE = 1.62, EYE_C = 1.02;
const fwd = new THREE.Vector3(), right = new THREE.Vector3();

export function resetPlayer() {
  Object.assign(P, { yaw: 0, pitch: 0, hp: 100, maxHp: 100, armor: 25, maxArmor: 100, stamina: 1, tired: false, onGround: true, crouch: false, crouchK: 0, sprinting: false, moving: 0, lastHit: -10, bob: 0, dead: false, grenades: 2, medkits: 1, healT: 0, healLeft: 0, stepD: 0, landK: 0, perks: [] });
  P.mods = baseMods();
  P.pos.set(0, 0, 6); P.vel.set(0, 0, 0); P.eyeY = EYE;
}

export function damagePlayer(n, from) {
  if (P.dead || G.mode !== 'play') return;
  if (P.armor > 0) { const a = Math.min(P.armor, n * P.mods.armorAbs); P.armor -= a; n -= a; snd.armor(); }
  P.hp -= n; P.lastHit = G.time; snd.hurt();
  hud.hurt(n, from);
  G.shake = Math.max(G.shake, Math.min(0.6, 0.15 + n / 60));
  if (P.hp <= 0) { P.hp = 0; P.dead = true; }
  hud.vitals();
}
export function useMedkit() {
  if (G.mode !== 'play' || P.medkits <= 0 || P.healT > 0 || P.hp >= P.maxHp) return;
  P.medkits--; P.healT = 1.8; P.healLeft = 60 * P.mods.medk; snd.heal(); hud.counts(); hud.toast('Аптечка: +' + Math.round(P.healLeft));
}
export function onKill() { if (P.mods.vamp) { P.hp = Math.min(P.maxHp, P.hp + P.mods.vamp); hud.vitals(); } }

export function toggleCrouch(v) {
  const want = v === undefined ? !P.crouch : v;
  if (!want && P.crouch && ceilingAt(P.pos.x, P.pos.z, R, P.pos.y, P.pos.y + STAND) < P.pos.y + STAND) return; // нема куди встати
  P.crouch = want; hud.flags();
}

export function updatePlayer(dt) {
  let mx = input.mx, my = input.my;
  const k = input.keys;
  if (k.KeyW || k.ArrowUp) my -= 1; if (k.KeyS || k.ArrowDown) my += 1; if (k.KeyA || k.ArrowLeft) mx -= 1; if (k.KeyD || k.ArrowRight) mx += 1;
  const l = Math.hypot(mx, my); if (l > 1) { mx /= l; my /= l; }
  fwd.set(-Math.sin(P.yaw), 0, -Math.cos(P.yaw)); right.set(Math.cos(P.yaw), 0, -Math.sin(P.yaw));
  const m = P.mods, aiming = W.adsK > 0.5;
  // біг і витривалість
  const wantSprint = (input.sprint || k.ShiftLeft || k.ShiftRight) && my < -0.5 && !P.crouch && !aiming && !W.reloading;
  if (P.tired && P.stamina > 0.3) P.tired = false;
  P.sprinting = wantSprint && !P.tired && P.stamina > 0;
  if (P.sprinting) { P.stamina -= dt * 0.24 / m.stamina; P.lastSprint = G.time; if (P.stamina <= 0) { P.stamina = 0; P.tired = true; } }
  else if (G.time - P.lastSprint > 0.7) P.stamina = Math.min(1, P.stamina + dt * 0.32 * m.stamina);
  if (P.sprinting && P.crouch) toggleCrouch(false);
  const speed = (P.crouch ? 2.5 : P.sprinting ? 8.0 : 5.0) * m.speed * (aiming ? 0.6 : 1) * (P.healT > 0 ? 0.75 : 1);
  const tx = (fwd.x * -my + right.x * mx) * speed, tz = (fwd.z * -my + right.z * mx) * speed;
  const acc = P.onGround ? 14 : 2.5;
  P.vel.x = lerp(P.vel.x, tx, Math.min(1, acc * dt)); P.vel.z = lerp(P.vel.z, tz, Math.min(1, acc * dt));
  // стрибок
  if (input.jump) {
    input.jump = false;
    if (P.crouch) toggleCrouch(false);
    else if (P.onGround && P.stamina > 0.08) { P.vel.y = 5.6; P.onGround = false; P.stamina = Math.max(0, P.stamina - 0.08); P.lastSprint = G.time; snd.jump(); }
  }
  const H = P.crouch ? CROUCH : STAND;
  // горизонтальний рух і зіткнення
  const p = P.pos;
  p.x += P.vel.x * dt; p.z += P.vel.z * dt;
  pushOut(p, R, p.y, H, P.onGround ? 0.45 : 0.12);
  p.x = clamp(p.x, -ARENA, ARENA); p.z = clamp(p.z, -ARENA, ARENA);
  // вертикаль: сходинки, падіння, стеля
  if (P.onGround) {
    const f = floorAt(p.x, p.z, R, p.y, 0.45);
    if (f >= p.y - 0.45) p.y = f; else P.onGround = false;
  }
  if (!P.onGround) {
    P.vel.y -= 17 * dt;
    const ny = p.y + P.vel.y * dt;
    if (P.vel.y > 0) {
      const c = ceilingAt(p.x, p.z, R, p.y, ny + H);
      if (ny + H > c) { P.vel.y = 0; p.y = Math.min(p.y, c - H); } else p.y = ny;
    } else {
      const f = floorAt(p.x, p.z, R, p.y, 0.05);
      if (ny <= f) {
        const impact = -P.vel.y;
        p.y = f; P.vel.y = 0; P.onGround = true;
        if (impact > 3.5) { snd.land(clamp((impact - 3.5) / 8, 0, 1)); P.landK = clamp(impact / 14, 0.15, 0.6); }
        if (impact > 12) damagePlayer((impact - 12) * 7);
      } else p.y = ny;
    }
  }
  // кроки
  const hs = Math.hypot(P.vel.x, P.vel.z);
  P.moving = Math.min(1, hs / 5);
  if (P.onGround && hs > 0.6) {
    P.stepD += hs * dt;
    const stride = P.sprinting ? 2.6 : P.crouch ? 1.4 : 2.1;
    if (P.stepD > stride) { P.stepD = 0; if (!P.crouch) snd.step(P.sprinting ? 1 : 0.4); }
  }
  P.bob += dt * (P.sprinting ? 13 : P.crouch ? 7 : 10) * (hs > 0.4 && P.onGround ? 1 : 0.12);
  P.crouchK = lerp(P.crouchK, P.crouch ? 1 : 0, Math.min(1, dt * 10));
  const eyeT = p.y + lerp(EYE, EYE_C, P.crouchK);
  P.eyeY = P.onGround && eyeT > P.eyeY ? lerp(P.eyeY, eyeT, Math.min(1, dt * 16)) : eyeT;
  P.landK = Math.max(0, P.landK - dt * 2.5);
  // лікування і регенерація
  if (P.healT > 0) {
    const h = Math.min(P.healLeft, P.healLeft * dt / P.healT);
    P.hp = Math.min(P.maxHp, P.hp + h); P.healLeft -= h; P.healT -= dt;
    if (P.healT <= 0) { P.healT = 0; P.healLeft = 0; }
    hud.vitals();
  } else if (G.time - P.lastHit > 5 && P.hp < m.regenCap) { P.hp = Math.min(m.regenCap, P.hp + m.regen * dt); hud.vitals(); }
  hud.stamina();
}

/* ---------- посилення після хвилі ---------- */
export const PERKS = [
  { id: 'hp', t: 'Залізне здоров\'я', d: '+25 до максимуму здоров\'я і повне лікування', ico: '✚', apply: () => { P.maxHp += 25; P.hp = P.maxHp; } },
  { id: 'reload', t: 'Швидкі руки', d: 'Перезарядка і зміна зброї на 30% швидші', ico: '⟳', apply: () => { P.mods.reload *= 0.7; } },
  { id: 'run', t: 'Марафонець', d: 'Витривалість +60%, швидкість +8%', ico: '»', apply: () => { P.mods.stamina *= 1.6; P.mods.speed *= 1.08; } },
  { id: 'armor', t: 'Важка броня', d: 'Броня поглинає 80% шкоди і відновлюється до 100', ico: '◈', apply: () => { P.mods.armorAbs = 0.8; P.armor = P.maxArmor; } },
  { id: 'head', t: 'Влучне око', d: 'Шкода в голову +50%', ico: '◎', apply: () => { P.mods.head *= 1.5; } },
  { id: 'mag', t: 'Великі магазини', d: 'Місткість магазинів +40%', ico: '▤', apply: () => { P.mods.mag *= 1.4; onPerkMag(); } },
  { id: 'nade', t: 'Підривник', d: '+2 гранати, радіус вибуху +30%', ico: '●', apply: () => { P.grenades += 2; P.mods.nadeR *= 1.3; } },
  { id: 'regen', t: 'Друге дихання', d: 'Здоров\'я саме відновлюється до 75, удвічі швидше', ico: '♥', apply: () => { P.mods.regenCap = Math.max(P.mods.regenCap, 75); P.mods.regen *= 2; } },
  { id: 'dmg', t: 'Бронебійні кулі', d: 'Уся шкода від зброї +20%', ico: '▲', apply: () => { P.mods.dmg *= 1.2; } },
  { id: 'vamp', t: 'Трофеї', d: '+6 здоров\'я за кожного збитого ворога', ico: '✦', apply: () => { P.mods.vamp += 6; } },
  { id: 'steady', t: 'Тверда рука', d: 'Віддача і розкид менші на 35%', ico: '✜', apply: () => { P.mods.spread *= 0.65; } },
  { id: 'medic', t: 'Санітар', d: '+2 аптечки, лікують на 50% більше', ico: '✙', apply: () => { P.medkits += 2; P.mods.medk *= 1.5; } }
];
export function rollPerks() {
  const pool = PERKS.slice();
  const out = [];
  while (out.length < 3 && pool.length) out.push(pool.splice(Math.random() * pool.length | 0, 1)[0]);
  return out;
}
export function applyPerk(p) { p.apply(); P.perks.push(p.id); snd.perk(); hud.vitals(); hud.counts(); hud.ammo(); }

/* ---------- речі на землі ---------- */
const pickups = [];
const PK = {
  ammo: { name: 'Набої', col: new THREE.Color(1.2, 1.0, 0.4) },
  health: { name: 'Аптечка', col: new THREE.Color(1.3, 0.35, 0.3) },
  armor: { name: 'Броня', col: new THREE.Color(0.4, 0.8, 1.4) },
  nade: { name: 'Граната', col: new THREE.Color(0.6, 1.3, 0.5) }
};
export function buildPickups() {
  const ammoMat = new THREE.MeshStandardMaterial({ map: T.ammoLabel, roughness: 0.7, metalness: 0.2 });
  const olive = new THREE.MeshStandardMaterial({ ...T.olive, roughness: 0.7, metalness: 0.3 });
  const crossMat = new THREE.MeshStandardMaterial({ map: T.cross, roughness: 0.55 });
  const white = new THREE.MeshStandardMaterial({ color: 0xe8e4dc, roughness: 0.55 });
  const camo = new THREE.MeshStandardMaterial({ ...T.camo, roughness: 0.85 });
  const plate = new THREE.MeshStandardMaterial({ color: 0x3c3f33, roughness: 0.6, metalness: 0.3 });
  const nadeMat = new THREE.MeshStandardMaterial({ color: 0x3f4a2a, roughness: 0.55, metalness: 0.3 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x9a9da0, roughness: 0.35, metalness: 1 });
  const ringMat = new THREE.MeshBasicMaterial({ map: T.ring, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const make = type => {
    const g = new THREE.Group(), inner = new THREE.Group(); g.add(inner);
    if (type === 'ammo') {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.26, 0.26), [olive, olive, olive, olive, ammoMat, ammoMat]); inner.add(b);
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 0.05), plate); h.position.y = 0.15; inner.add(h);
    } else if (type === 'health') {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.3, 0.34), [crossMat, crossMat, crossMat, white, crossMat, crossMat]); inner.add(b);
    } else if (type === 'armor') {
      const v = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.52, 0.16, 1, 1, 1), camo); inner.add(v);
      const pl = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.34, 0.04), plate); pl.position.set(0, 0.02, 0.1); inner.add(pl);
      for (const s of [-1, 1]) { const st = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, 0.14), camo); st.position.set(s * 0.15, 0.3, 0); inner.add(st); }
    } else {
      for (const s of [-1, 1]) {
        const n = new THREE.Mesh(new THREE.SphereGeometry(0.085, 16, 12).scale(1, 1.15, 1), nadeMat); n.position.set(s * 0.11, 0, 0); inner.add(n);
        const c = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.06, 10), steel); c.position.set(s * 0.11, 0.11, 0); inner.add(c);
      }
    }
    inner.traverse(o => { if (o.isMesh) o.castShadow = true; });
    const ring = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3).rotateX(-Math.PI / 2), ringMat.clone());
    ring.material.color.copy(PK[type].col); ring.position.y = 0.04; g.add(ring);
    g.visible = false; scene.add(g);
    return { type, g, inner, ring, alive: false, life: 0, ph: 0, y0: 0 };
  };
  for (const t of Object.keys(PK)) for (let i = 0; i < 6; i++) pickups.push(make(t));
}
export function spawnPickup(type, x, z, life = 40, y = 0) {
  const p = pickups.find(q => q.type === type && !q.alive); if (!p) return;
  p.alive = true; p.life = life; p.ph = Math.random() * TAU; p.y0 = y;
  p.g.position.set(x, y, z); p.g.visible = true;
}
export function clearPickups() { for (const p of pickups) { p.alive = false; p.g.visible = false; } }
export function spawnWavePickups(n) {
  const spots = pickupSpots.slice().sort(() => Math.random() - 0.5).slice(0, n);
  for (const s of spots) {
    const r = Math.random();
    spawnPickup(r < 0.4 ? 'ammo' : r < 0.65 ? 'health' : r < 0.85 ? 'armor' : 'nade', s.x, s.z, 1e9);
  }
}
export function dropLoot(pos, chance = 1) {
  if (Math.random() > 0.45 * chance) return;
  const r = Math.random();
  spawnPickup(r < 0.5 ? 'ammo' : r < 0.75 ? 'health' : r < 0.9 ? 'armor' : 'nade', pos.x, pos.z, 30, 0);
}
function take(p) {
  const t = p.type;
  if (t === 'ammo') { if (ammoFull()) return false; refillAmmo(0.5); hud.toast('Набої'); }
  else if (t === 'health') {
    if (P.hp < P.maxHp) { P.hp = Math.min(P.maxHp, P.hp + 40); hud.toast('Здоров\'я +40'); }
    else if (P.medkits < 3) { P.medkits++; hud.toast('Аптечка в запас'); }
    else return false;
  } else if (t === 'armor') { if (P.armor >= P.maxArmor) return false; P.armor = Math.min(P.maxArmor, P.armor + 50); hud.toast('Броня +50'); }
  else { if (P.grenades >= 5) return false; P.grenades++; hud.toast('Граната'); }
  snd.pickup(); hud.vitals(); hud.counts(); hud.ammo();
  return true;
}
export function updatePickups(dt) {
  for (const p of pickups) {
    if (!p.alive) continue;
    p.life -= dt; p.ph += dt;
    p.inner.position.y = 0.42 + Math.sin(p.ph * 2.2) * 0.08; p.inner.rotation.y += dt * 1.4;
    p.ring.material.opacity = 0.55 + Math.sin(p.ph * 3) * 0.25;
    if (p.life < 5) p.g.visible = (p.life * 6 | 0) % 2 === 0;
    if (p.life <= 0) { p.alive = false; p.g.visible = false; continue; }
    if (G.mode === 'play' && !P.dead) {
      const dx = p.g.position.x - P.pos.x, dz = p.g.position.z - P.pos.z;
      if (dx * dx + dz * dz < 1.5 && Math.abs(p.g.position.y - P.pos.y) < 1.5 && take(p)) { p.alive = false; p.g.visible = false; }
    }
  }
}
export const pickupList = pickups;
