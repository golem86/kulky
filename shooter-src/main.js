// «Рубіж»: запуск, рендер, ігровий цикл, хвилі, меню.
import { THREE, $, G, QUALITY, settings, store, renderer, scene, camera, wScene, wCam, input, clamp, lerp, rand, smooth, nextFrame } from './core.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildTextures } from './tex.js';
import { buildWorld, explosives, flowDir, navDist, updateFlow, nearBoxes, boxes } from './world.js';
import { buildSky, buildFx, updateFx, clearFx, followSun, setShadowSize, sun } from './fx.js';
import { audioInit, setSound, setHum } from './audio.js';
import { P, resetPlayer, updatePlayer, buildPickups, updatePickups, clearPickups, spawnWavePickups, rollPerks, applyPerk } from './player.js';
import { W, buildWeapons, resetWeapons, updateWeapons, weaponView } from './weapons.js';
import { enemies, buildEnemies, resetEnemies, updateEnemies, spawnDemo, startWave, updateWaves, spawn, getBoss, WV } from './enemies.js';
import { hud, updateHUD, setHandlers, syncSettingsUI, showPerks, requestLock, releaseLock, resetInput, applyLayout } from './ui.js';

const ctlEl = $('ctl');
function show(id) {
  for (const o of ['loading', 'menu', 'pause', 'over']) $(o).hidden = o !== id;
  $('hud').hidden = !(id === null || id === 'pause');
  ctlEl.hidden = id !== null;
}

/* ---------- рендер ---------- */
let composer = null, bloomPass = null, prCur = 1, prMax = 1, prMin = 0.7, Q = QUALITY[settings.quality];
function buildPipeline() {
  Q = QUALITY[settings.quality];
  if (composer) { composer.renderTarget1.dispose(); composer.renderTarget2.dispose(); composer = null; }
  if (Q.post) {
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: Q.msaa });
    composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    const gp = new RenderPass(wScene, wCam); gp.clear = false; gp.clearDepth = true; composer.addPass(gp);
    composer.addPass(new ShaderPass({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ vec4 c = texture2D(tDiffuse, vUv); if (!(c.r < 1e4 && c.g < 1e4 && c.b < 1e4 && c.r >= 0.0 && c.g >= 0.0 && c.b >= 0.0)) c = vec4(0.0, 0.0, 0.0, 1.0); gl_FragColor = vec4(min(c.rgb, vec3(4.0)), 1.0); }'
    }));
    bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.28, 0.3, 2.4);
    bloomPass.enabled = Q.bloom; composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
  }
  prMax = Math.min(window.devicePixelRatio || 1, Q.pr); prMin = Math.min(prMax, Q.prMin); prCur = prMax;
  setShadowSize(Q.shadow);
  renderer.shadowMap.autoUpdate = Q.shadowEvery === 1;
  renderer.shadowMap.needsUpdate = true;
  resize();
}
function resize() {
  const w = innerWidth, h = innerHeight, portrait = w < h;
  G.baseFov = portrait ? 80 : 70; G.wFov = portrait ? 66 : 56;
  camera.aspect = wCam.aspect = w / h;
  camera.fov = G.baseFov; wCam.fov = G.wFov;
  camera.updateProjectionMatrix(); wCam.updateProjectionMatrix();
  renderer.setPixelRatio(prCur); renderer.setSize(w, h);
  if (composer) { composer.setPixelRatio(prCur); composer.setSize(w, h); }
  document.body.classList.toggle('portrait', portrait);
}
addEventListener('resize', () => { if (renderer && G.mode !== 'loading') resize(); });
let shadowN = 0;
function render(dt) {
  if (!renderer.shadowMap.autoUpdate) { if (++shadowN >= Q.shadowEvery) { shadowN = 0; renderer.shadowMap.needsUpdate = true; } }
  if (composer) composer.render(dt);
  else {
    renderer.autoClear = true; renderer.render(scene, camera);
    renderer.autoClear = false; renderer.clearDepth(); renderer.render(wScene, wCam); renderer.autoClear = true;
  }
}
// динамічна роздільність: тримаємо плавність, жертвуючи різкістю
let perfT = 0, perfN = 0, perfGood = 0;
function perf(dt) {
  perfT += dt; perfN++;
  if (perfT < 1) return;
  const fps = perfN / perfT; perfT = 0; perfN = 0;
  if (settings.fps) hud.fps(Math.round(fps));
  if (G.mode !== 'play' && G.mode !== 'menu') return;
  if (fps < 45 && prCur > prMin) { prCur = Math.max(prMin, prCur - 0.15); perfGood = 0; resize(); }
  else if (fps > 57) { if (++perfGood >= 4 && prCur < prMax) { prCur = Math.min(prMax, prCur + 0.1); perfGood = 0; resize(); } }
  else perfGood = 0;
}

/* ---------- камера ---------- */
const right = new THREE.Vector3(), ZERO = new THREE.Vector3();
let deadT = 0;
function updateCamera(dt) {
  if (G.mode === 'menu') {
    const a = G.time * 0.05;
    camera.position.set(Math.cos(a) * 38, 9 + Math.sin(G.time * 0.2) * 1.5, Math.sin(a) * 38);
    camera.lookAt(0, 3, 0);
    camera.fov = G.baseFov; camera.updateProjectionMatrix();
    G.zoom = 1;
    for (const w of W.list) w.m.root.visible = false;
  } else {
    right.set(Math.cos(P.yaw), 0, -Math.sin(P.yaw));
    const mv = P.onGround ? P.moving : 0, ads = 1 - W.adsK * 0.85;
    const amp = P.sprinting ? 1.5 : P.crouch ? 0.6 : 1;
    const bobY = Math.sin(P.bob * 2) * 0.035 * mv * amp * ads, bobX = Math.cos(P.bob) * 0.025 * mv * amp * ads;
    let eyeY = P.eyeY - P.landK * 0.12, roll = -input.mx * 0.012 * (1 - W.adsK);
    if (G.mode === 'dead') { deadT += dt; eyeY = lerp(P.eyeY, P.pos.y + 0.35, smooth(0, 1, deadT)); roll = lerp(0, 0.5, smooth(0, 1, deadT)); }
    camera.position.set(P.pos.x + right.x * bobX, eyeY + bobY, P.pos.z + right.z * bobX);
    camera.rotation.set(P.pitch, P.yaw, roll);
  }
  if (G.shake > 0) {
    camera.position.x += rand(-1, 1) * G.shake * 0.1; camera.position.y += rand(-1, 1) * G.shake * 0.1;
    camera.rotation.x += rand(-1, 1) * G.shake * 0.012; G.shake = Math.max(0, G.shake - dt * 2.4);
  }
  camera.updateMatrixWorld();
  if (G.mode !== 'menu') G.zoom = weaponView(dt, 0, 0);
  followSun(G.mode === 'menu' ? ZERO : P.pos);
}

/* ---------- ігровий процес ---------- */
let phase = 'fight', phaseT = 0;
function startGame() {
  audioInit();
  resetEnemies(); clearFx(); clearPickups(); resetPlayer(); resetWeapons(); resetInput(); hud.reset();
  G.wave = 0; G.kills = 0; G.score = 0; G.shake = 0; deadT = 0;
  W.lastYaw = P.yaw; W.lastPitch = P.pitch;
  G.mode = 'play'; show(null); applyLayout();
  hud.all();
  spawnWavePickups(4);
  startWave(1); phase = 'fight';
  requestLock();
  last = performance.now();
  const hint = document.querySelector('.hint'); hint.style.opacity = 1; clearTimeout(hintT); hintT = setTimeout(() => { hint.style.opacity = 0; }, 12000);
}
let hintT = 0;
function pauseGame() {
  if (G.mode !== 'play') return;
  G.mode = 'paused'; resetInput(); setHum(0); show('pause');
}
function resumeGame() {
  if (G.mode !== 'paused') return;
  G.mode = 'play'; show(null); audioInit(); resetInput(); last = performance.now(); requestLock();
}
function toMenu() {
  G.mode = 'menu'; releaseLock(); resetInput();
  resetEnemies(); clearFx(); clearPickups(); hud.reset();
  show('menu'); spawnDemo(); syncSettingsUI();
}
function die() {
  G.mode = 'dead'; deadT = 0; resetInput(); releaseLock();
  const rec = G.score > G.best; if (rec) { G.best = G.score; store.set('rb-best', G.best); }
  $('oScore').textContent = G.score; $('oKills').textContent = G.kills; $('oWave').textContent = G.wave;
  $('oBest').textContent = rec ? 'Новий рекорд!' : `Рекорд: ${G.best}`; $('oBest').classList.toggle('new', rec);
  hud.boss(null); hud.scope(false); ctlEl.hidden = true;
}
function waveFlow(dt) {
  if (phase === 'fight') {
    if (updateWaves(dt)) {
      phase = 'cleared'; phaseT = 1.6;
      const bonus = G.wave * 250; G.score += bonus; hud.top();
      hud.banner('Хвилю відбито', `+${bonus} очок`);
    }
  } else if (phase === 'cleared') {
    phaseT -= dt;
    if (phaseT <= 0) {
      G.mode = 'perk'; resetInput(); releaseLock(); setHum(0); ctlEl.hidden = true; hud.scope(false);
      showPerks(rollPerks(), p => {
        applyPerk(p);
        G.mode = 'play'; phase = 'break'; phaseT = 3; last = performance.now(); ctlEl.hidden = false;
        hud.banner(p.t, 'Наступна хвиля за 3 секунди', 2.4);
        requestLock();
      });
    }
  } else if (phase === 'break') {
    phaseT -= dt;
    if (phaseT <= 0) { phase = 'fight'; spawnWavePickups(3); startWave(G.wave + 1); }
  }
}

/* ---------- цикл ---------- */
let last = performance.now();
const prof = { upd: 0, ren: 0, n: 0 };
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
  if (G.mode === 'loading' || G.mode === 'paused' || G.mode === 'perk' || document.hidden) return;
  G.time += dt;
  const t0 = performance.now();
  if (G.mode === 'play') {
    updatePlayer(dt);
    updateWeapons(dt);
    if (P.dead) die();
    else waveFlow(dt);
  }
  updateEnemies(dt);
  updatePickups(dt);
  if (G.mode === 'dead' && deadT > 1.4 && $('over').hidden) show('over');
  updateFx(dt);
  updateCamera(dt);
  if (G.mode === 'play' || G.mode === 'dead') updateHUD(dt);
  const t1 = performance.now();
  render(dt);
  prof.upd += t1 - t0; prof.ren += performance.now() - t1; prof.n++;
  perf(dt);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });

setHandlers({
  start: startGame, pause: pauseGame, resume: resumeGame, menu: toMenu,
  quality: () => buildPipeline(),
  sound: () => setSound(settings.sound),
  editorClosed: from => { ctlEl.hidden = true; if (from === 'pause') show('pause'); else show('menu'); }
});
// редактор кнопок відкривається поверх сцени без меню
$('editBtn').addEventListener('click', () => { $('menu').hidden = true; });
$('editBtn2').addEventListener('click', () => { $('pause').hidden = true; });

/* ---------- запуск ---------- */
(async () => {
  const bar = $('loadbar'), txt = $('loadtxt');
  if (!renderer) { txt.textContent = 'Цей пристрій не підтримує 3D-графіку (WebGL).'; return; }
  const progress = async (p, t) => { bar.style.transform = `scaleX(${p})`; if (t) txt.textContent = t; await nextFrame(); };
  try {
    await buildTextures(progress);
    await progress(0.5, 'Будую базу…');
    buildWorld(Q);
    await progress(0.7, 'Небо і світло…');
    buildSky(Q);
    buildFx();
    await progress(0.78, 'Збираю роботів…');
    buildEnemies(); buildWeapons(); buildPickups();
    resetPlayer(); resetWeapons();
    await progress(0.86, 'Готую шейдери…');
    buildPipeline();
    // попередня компіляція, щоб не гальмувало при першому пострілі чи вибуху
    const hidden = [];
    scene.traverse(o => { if ((o.isMesh || o.isSprite || o.isPoints) && !o.visible) { hidden.push(o); o.visible = true; } });
    wScene.traverse(o => { if ((o.isMesh || o.isSprite) && !o.visible) { hidden.push(o); o.visible = true; } });
    G.mode = 'menu'; updateCamera(0);
    renderer.compile(scene, camera); renderer.compile(wScene, wCam);
    render(0.016);
    for (const o of hidden) o.visible = false;
    resetWeapons();
    await progress(1, 'Готово');
    syncSettingsUI(); hud.all();
    show('menu'); spawnDemo();
    last = performance.now();
  } catch (e) {
    txt.textContent = 'Не вдалося запустити гру: ' + (e && e.message ? e.message : e);
    console.error(e);
  }
})();
requestAnimationFrame(frame);
if (location.hash === '#debug') window.__rb = { THREE, renderer, scene, camera, wScene, wCam, G, P, W, enemies, explosives, settings, sun, spawn, startWave, getBoss, WV, input, hud, prof, nav: { flowDir, navDist, updateFlow, nearBoxes, boxes }, sim(n, dt = 1 / 30) { for (let i = 0; i < n; i++) { G.time += dt; if (G.mode === 'play') { updatePlayer(dt); updateWeapons(dt); if (P.dead) die(); else waveFlow(dt); } updateEnemies(dt); updatePickups(dt); updateFx(dt); updateCamera(dt); } }, get composer() { return composer; }, get pr() { return prCur; } };
