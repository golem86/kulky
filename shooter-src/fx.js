// Небо, світло, частинки, сліди куль, гільзи, вибухи, пилинки в повітрі.
import { THREE, scene, wScene, camera, renderer, sunDir, G, clamp, lerp, rand, TAU } from './core.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { T } from './tex.js';
import { terrainH } from './world.js';
import { snd } from './audio.js';

const _a = new THREE.Vector3(), _b = new THREE.Vector3();

/* ---------- небо і світло ---------- */
const SKY = { turbidity: 4.5, rayleigh: 2.2, mieCoefficient: 0.0022, mieDirectionalG: 0.72, cloudCoverage: 0.3, cloudDensity: 0.5, cloudElevation: 0.55 };
export const sun = new THREE.DirectionalLight(0xffbe82, 4.4);
export const wSun = new THREE.DirectionalLight(0xffb878, 2.6);
export const muzzleLight = new THREE.PointLight(0xffb066, 0, 12, 2);
export const wMuzzle = new THREE.PointLight(0xffb066, 0, 1.6, 2);
const boomLights = [new THREE.PointLight(0xff8a3a, 0, 34, 2), new THREE.PointLight(0xff8a3a, 0, 34, 2)];
let skyRT = null;

export function buildSky(Q) {
  const sky = new Sky(); sky.scale.setScalar(50);
  const u = sky.material.uniforms;
  for (const k in SKY) if (u[k]) u[k].value = SKY[k];
  u.sunPosition.value.copy(sunDir); u.showSunDisc.value = 0; if (u.time) u.time.value = 37;
  const skyScene = new THREE.Scene(); skyScene.add(sky);
  // небо рендеримо один раз у кубічну текстуру: це в рази дешевше, ніж рахувати шейдер неба кожен кадр
  skyRT = new THREE.WebGLCubeRenderTarget(Q.pr > 1.5 ? 512 : 256, { type: THREE.HalfFloatType, generateMipmaps: false });
  const cc = new THREE.CubeCamera(0.1, 100, skyRT);
  cc.update(renderer, skyScene);
  scene.background = skyRT.texture; scene.backgroundIntensity = 0.72;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(skyScene, 0, 0.1, 100).texture;
  scene.environmentIntensity = 0.45;
  pmrem.dispose(); sky.geometry.dispose(); sky.material.dispose();

  const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: T.sun, color: new THREE.Color(1, 0.84, 0.6).multiplyScalar(2.1), fog: false, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true }));
  sunSprite.scale.setScalar(150); sunSprite.position.copy(sunDir).multiplyScalar(1300); sunSprite.renderOrder = -1;
  scene.add(sunSprite);
  scene.fog = new THREE.Fog(0xa87c5c, 60, 700);

  sun.castShadow = true;
  const S = 40;
  Object.assign(sun.shadow.camera, { left: -S, right: S, top: S, bottom: -S, near: 1, far: 320 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.035;
  sun.shadow.mapSize.set(Q.shadow, Q.shadow);
  scene.add(sun, sun.target, new THREE.HemisphereLight(0xc2c4d8, 0x8a6040, 0.26));
  scene.add(muzzleLight, ...boomLights);
  wScene.add(wSun, wSun.target, wMuzzle, new THREE.HemisphereLight(0xb8ccff, 0x8a6040, 0.85));
  wScene.environment = scene.environment; wScene.environmentIntensity = 0.6;
}
export function setShadowSize(n) {
  if (sun.shadow.mapSize.x === n) return;
  sun.shadow.mapSize.set(n, n); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
}
export function followSun(c) {
  sun.target.position.set(Math.round(c.x / 2) * 2, 0, Math.round(c.z / 2) * 2);
  sun.position.copy(sun.target.position).addScaledVector(sunDir, 160);
  wSun.position.copy(camera.position).addScaledVector(sunDir, 5); wSun.target.position.copy(camera.position);
}

/* ---------- пули частинок ---------- */
const sp = [], puffs = [], debris = [], decals = [], tracers = [], shells = [], scorches = [];
let sparkPts, decalIdx = 0, scorchIdx = 0, dust;
export function buildFx() {
  const N = 500, geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3).fill(-9999), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  sparkPts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.09, map: T.spark, vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
  sparkPts.frustumCulled = false; scene.add(sparkPts);
  for (let i = 0; i < N; i++) sp.push({ p: new THREE.Vector3(0, -9999, 0), v: new THREE.Vector3(), life: 0, max: 1, c: new THREE.Color(), g: 9 });
  for (let i = 0; i < 90; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: T.smoke, transparent: true, depthWrite: false }));
    s.visible = false; scene.add(s);
    puffs.push({ s, v: new THREE.Vector3(), life: 0, max: 1, s0: 1, s1: 2, a: 1, fire: false });
  }
  const debGeo = new THREE.BoxGeometry(1, 1, 1);
  const debMats = [new THREE.MeshStandardMaterial({ color: 0x1c1d1e, metalness: 0.5, roughness: 0.6 }), new THREE.MeshStandardMaterial({ color: 0x5a5e57, metalness: 0.5, roughness: 0.5 }), new THREE.MeshStandardMaterial({ color: 0x3a3226, roughness: 0.9 })];
  for (let i = 0; i < 50; i++) {
    const m = new THREE.Mesh(debGeo, debMats[i % 3]);
    m.castShadow = true; m.visible = false; scene.add(m);
    debris.push({ m, v: new THREE.Vector3(), w: new THREE.Vector3(), life: 0 });
  }
  const decMat = new THREE.MeshStandardMaterial({ map: T.hole, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const decGeo = new THREE.PlaneGeometry(0.14, 0.14);
  for (let i = 0; i < 90; i++) { const d = new THREE.Mesh(decGeo, decMat); d.visible = false; d.matrixAutoUpdate = false; scene.add(d); decals.push(d); }
  const scMat = new THREE.MeshBasicMaterial({ map: T.scorch, transparent: true, depthWrite: false, color: 0x000000, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
  const scGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  for (let i = 0; i < 16; i++) { const d = new THREE.Mesh(scGeo, scMat); d.visible = false; scene.add(d); scorches.push(d); }
  const trGeo = new THREE.BoxGeometry(0.014, 0.014, 1).translate(0, 0, -0.5);
  for (let i = 0; i < 24; i++) {
    const t = new THREE.Mesh(trGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.75, 0.4).multiplyScalar(6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    t.visible = false; t.frustumCulled = false; scene.add(t); tracers.push({ m: t, life: 0, max: 0.06 });
  }
  const brass = new THREE.MeshStandardMaterial({ color: 0xd4a648, metalness: 1, roughness: 0.28 });
  const red = new THREE.MeshStandardMaterial({ color: 0x9a1a14, roughness: 0.5 });
  const shellGeo = new THREE.CylinderGeometry(0.0055, 0.0055, 0.045, 10), sgGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.06, 12), srGeo = new THREE.CylinderGeometry(0.0075, 0.0075, 0.07, 10);
  for (let i = 0; i < 24; i++) { const m = new THREE.Mesh(shellGeo, brass); m.visible = false; scene.add(m); shells.push({ m, v: new THREE.Vector3(), w: new THREE.Vector3(), life: 0 }); }
  shells.geos = { ar: [shellGeo, brass], sg: [sgGeo, red], sr: [srGeo, brass] };

  // пилинки, що світяться в контровому світлі
  const DN = 260, dg = new THREE.BufferGeometry(), dp = new Float32Array(DN * 3);
  for (let i = 0; i < DN; i++) { dp[i * 3] = rand(-12, 12); dp[i * 3 + 1] = rand(0, 6); dp[i * 3 + 2] = rand(-12, 12); }
  dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
  dust = new THREE.Points(dg, new THREE.PointsMaterial({ size: 0.035, map: T.spark, color: new THREE.Color(1.4, 1.1, 0.8), transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
  dust.frustumCulled = false; scene.add(dust);
}

export function spark(p, n, speed, col, life = 0.5, up = 0, g = 9) {
  let k = 0;
  for (const s of sp) {
    if (s.life > 0) continue;
    s.p.copy(p); s.v.set(rand(-1, 1), rand(-1, 1) + up, rand(-1, 1)).normalize().multiplyScalar(speed * rand(0.3, 1));
    s.life = s.max = life * rand(0.5, 1); s.c.copy(col); s.g = g;
    if (++k >= n) return;
  }
}
const _puffC = new THREE.Color();
export function puff(p, o) {
  const f = puffs.find(q => q.life <= 0); if (!f) return;
  f.s.position.copy(p); if (o.v) f.v.copy(o.v); else f.v.set(0, 0.5, 0);
  f.life = f.max = o.life; f.s0 = o.s0; f.s1 = o.s1; f.a = o.a ?? 0.8; f.fire = !!o.fire;
  const m = f.s.material;
  const blend = f.fire ? THREE.AdditiveBlending : THREE.NormalBlending, map = f.fire ? T.fire : T.smoke;
  if (m.blending !== blend || m.map !== map) { m.blending = blend; m.map = map; m.needsUpdate = true; }
  m.color.copy(o.color || _puffC.setRGB(0.5, 0.47, 0.42));
  m.rotation = Math.random() * TAU;
  f.s.scale.setScalar(f.s0); f.s.visible = true;
}
export function decal(p, n, s = 1) {
  const d = decals[decalIdx++ % decals.length];
  d.position.copy(p).addScaledVector(n, 0.012); d.lookAt(_a.copy(p).add(n)); d.rotateZ(Math.random() * TAU);
  d.scale.setScalar(rand(0.8, 1.2) * s); d.updateMatrix(); d.visible = true;
}
export function scorch(p, s) {
  const d = scorches[scorchIdx++ % scorches.length];
  d.position.set(p.x, (Math.abs(p.x) < 84 && Math.abs(p.z) < 84 ? 0 : terrainH(p.x, p.z)) + 0.035, p.z);
  d.rotation.y = Math.random() * TAU; d.scale.setScalar(s); d.visible = true;
}
export function tracer(a, b, col, life = 0.06, w = 1) {
  const t = tracers.find(q => q.life <= 0); if (!t) return;
  const len = a.distanceTo(b);
  t.m.position.copy(a); t.m.lookAt(b); t.m.rotateY(Math.PI); t.m.scale.set(w, w, Math.min(len, 120));
  t.life = t.max = life; t.m.material.opacity = 1; t.m.visible = true;
  if (col) t.m.material.color.copy(col); else t.m.material.color.setRGB(6, 4.5, 2.4);
}
export function ejectShell(kind, pos, dir) {
  const s = shells.find(q => q.life <= 0) || shells[0];
  const [g, m] = shells.geos[kind] || shells.geos.ar;
  s.m.geometry = g; s.m.material = m;
  s.m.position.copy(pos); s.v.copy(dir); s.w.set(rand(-20, 20), rand(-20, 20), rand(-20, 20)); s.life = 2.5; s.m.visible = true;
}
export function debrisBurst(p, n, speed, mat) {
  for (let i = 0; i < n; i++) {
    const d = debris.find(q => q.life <= 0); if (!d) break;
    d.m.position.copy(p); d.m.scale.set(rand(0.05, 0.18), rand(0.03, 0.08), rand(0.05, 0.2));
    if (mat !== undefined) d.m.material = d.m.material; // матеріал з пулу
    d.v.set(rand(-1, 1), rand(0.2, 1.4), rand(-1, 1)).normalize().multiplyScalar(rand(speed * 0.4, speed)); d.w.set(rand(-10, 10), rand(-10, 10), rand(-10, 10));
    d.life = rand(3, 5); d.m.visible = true;
  }
}
const FIRE = new THREE.Color(2.2, 1.5, 0.9), SMOKE = new THREE.Color(0.17, 0.16, 0.15), SPK = new THREE.Color(1, 0.6, 0.25);
export function explosion(p, size = 1) {
  const L = boomLights.find(l => l.intensity < 1) || boomLights[0];
  L.position.copy(p); L.position.y += 0.8; L.intensity = 1400 * size;
  const big = size > 1.2;
  for (let i = 0; i < Math.round(6 * size); i++) puff(_a.copy(p).add(_b.set(rand(-0.6, 0.6), rand(-0.3, 0.6), rand(-0.6, 0.6)).multiplyScalar(size)), { fire: true, life: rand(0.25, 0.5), s0: 0.6, s1: rand(2.5, 3.6) * size, color: FIRE, v: _b.set(rand(-1, 1), rand(0.5, 2), rand(-1, 1)) });
  for (let i = 0; i < Math.round(7 * size); i++) puff(_a.copy(p).add(_b.set(rand(-0.8, 0.8), rand(-0.2, 0.8), rand(-0.8, 0.8)).multiplyScalar(size)), { life: rand(2, 3.6), s0: 1, s1: rand(4, 6) * size, a: 0.75, color: SMOKE, v: _b.set(rand(-0.6, 0.6), rand(0.8, 1.8), rand(-0.6, 0.6)) });
  spark(p, Math.round(40 * size), 12 * Math.sqrt(size), SPK, 0.9, 0.3);
  debrisBurst(p, Math.round(8 * size), 11);
  if (p.y < 2.5) scorch(p, 3.2 * size);
  const dist = p.distanceTo(camera.position);
  G.shake = Math.max(G.shake, clamp((big ? 18 : 10) * size / (dist + 1), 0, 1.3));
  snd.explosion(dist, big);
}
export function muzzleFlash(p, k = 1) { muzzleLight.position.copy(p); muzzleLight.intensity = 60 * k; wMuzzle.intensity = 2.5 * k; }

export function clearFx() {
  for (const d of decals) d.visible = false;
  for (const d of scorches) d.visible = false;
  for (const d of debris) { d.life = 0; d.m.visible = false; }
  for (const s of shells) { s.life = 0; s.m.visible = false; }
  for (const f of puffs) { f.life = 0; f.s.visible = false; }
}

const ground = (x, z) => Math.abs(x) < 84 && Math.abs(z) < 84 ? 0 : terrainH(x, z);
export function updateFx(dt) {
  const pos = sparkPts.geometry.attributes.position, col = sparkPts.geometry.attributes.color;
  let any = false;
  for (let i = 0; i < sp.length; i++) {
    const s = sp[i];
    if (s.life <= 0) continue;
    any = true;
    s.life -= dt; s.v.y -= s.g * dt; s.p.addScaledVector(s.v, dt);
    if (s.p.y < 0.02 && Math.abs(s.p.x) < 84 && Math.abs(s.p.z) < 84) { s.p.y = 0.02; s.v.y *= -0.3; s.v.x *= 0.6; s.v.z *= 0.6; }
    const k = Math.max(0, s.life / s.max);
    pos.setXYZ(i, s.p.x, s.p.y, s.p.z); col.setXYZ(i, s.c.r * k * 2, s.c.g * k * 2, s.c.b * k * 2);
    if (s.life <= 0) pos.setXYZ(i, 0, -9999, 0);
  }
  if (any || sparkPts.userData.dirty) { pos.needsUpdate = col.needsUpdate = true; sparkPts.userData.dirty = any; }
  for (const f of puffs) {
    if (f.life <= 0) continue;
    f.life -= dt; const t = 1 - f.life / f.max;
    f.s.position.addScaledVector(f.v, dt); f.v.multiplyScalar(1 - dt * 0.6);
    f.s.scale.setScalar(lerp(f.s0, f.s1, 1 - Math.pow(1 - t, 2.2)));
    f.s.material.opacity = f.a * (f.fire ? (1 - t) : Math.min(1, t * 6) * (1 - t));
    if (f.life <= 0) f.s.visible = false;
  }
  for (const d of debris) {
    if (d.life <= 0) continue;
    d.life -= dt; d.v.y -= 9.8 * dt; d.m.position.addScaledVector(d.v, dt);
    d.m.rotation.x += d.w.x * dt; d.m.rotation.y += d.w.y * dt; d.m.rotation.z += d.w.z * dt;
    const gh = ground(d.m.position.x, d.m.position.z) + 0.03;
    if (d.m.position.y < gh) { d.m.position.y = gh; d.v.y *= -0.35; d.v.x *= 0.5; d.v.z *= 0.5; d.w.multiplyScalar(0.5); }
    if (d.life < 1) d.m.scale.multiplyScalar(1 - dt * 2);
    if (d.life <= 0) d.m.visible = false;
  }
  for (const s of shells) {
    if (s.life <= 0) continue;
    s.life -= dt; s.v.y -= 9.8 * dt; s.m.position.addScaledVector(s.v, dt);
    s.m.rotation.x += s.w.x * dt; s.m.rotation.z += s.w.z * dt;
    if (s.m.position.y < 0.01) { s.m.position.y = 0.01; s.v.y *= -0.4; s.v.x *= 0.6; s.v.z *= 0.6; s.w.multiplyScalar(0.6); }
    if (s.life <= 0) s.m.visible = false;
  }
  for (const t of tracers) { if (t.life <= 0) continue; t.life -= dt; t.m.material.opacity = Math.max(0, t.life / t.max); if (t.life <= 0) t.m.visible = false; }
  for (const L of boomLights) if (L.intensity > 0) { L.intensity *= Math.pow(0.002, dt); if (L.intensity < 1) L.intensity = 0; }
  if (muzzleLight.intensity > 0) { muzzleLight.intensity *= Math.pow(1e-6, dt); wMuzzle.intensity *= Math.pow(1e-6, dt); if (muzzleLight.intensity < 1) muzzleLight.intensity = wMuzzle.intensity = 0; }
  // пилинки кружляють навколо камери
  const dp = dust.geometry.attributes.position, c = camera.position, t = G.time;
  for (let i = 0; i < dp.count; i++) {
    let x = dp.getX(i) + Math.sin(t * 0.3 + i) * 0.12 * dt + 0.25 * dt, y = dp.getY(i) + Math.cos(t * 0.4 + i * 1.7) * 0.08 * dt, z = dp.getZ(i) + Math.cos(t * 0.25 + i * 0.3) * 0.12 * dt;
    if (x - c.x > 12) x -= 24; else if (x - c.x < -12) x += 24;
    if (z - c.z > 12) z -= 24; else if (z - c.z < -12) z += 24;
    if (y - c.y > 4) y -= 6; else if (y - c.y < -2) y += 6;
    dp.setXYZ(i, x, y, z);
  }
  dp.needsUpdate = true;
}
