// Інтерфейс: сенсорне і клавіатурне керування, HUD, радар, екрани меню, вибір посилень і редактор кнопок.
import { $, G, input, settings, store, clamp } from './core.js';
import { P, toggleCrouch, useMedkit, pickupList } from './player.js';
import { W, cur, switchTo, cycleWeapon, startReload, throwGrenade, magSize } from './weapons.js';
import { enemies } from './enemies.js';

let H = {};
export function setHandlers(h) { H = h; }

/* ---------- розкладка кнопок ---------- */
const BASE = { joy: 124, fire: 92, fire2: 66, aim: 64, jump: 60, crouch: 56, reload: 56, nade: 56, heal: 52, wbar: 1 };
const DEF = {
  joy: { x: 0.15, y: 0.72, s: 1, o: 0.75, on: true },
  fire: { x: 0.885, y: 0.7, s: 1, o: 0.9, on: true },
  fire2: { x: 0.24, y: 0.4, s: 1, o: 0.75, on: true },
  aim: { x: 0.765, y: 0.84, s: 1, o: 0.85, on: true },
  jump: { x: 0.945, y: 0.43, s: 1, o: 0.85, on: true },
  crouch: { x: 0.82, y: 0.4, s: 1, o: 0.85, on: true },
  reload: { x: 0.735, y: 0.58, s: 1, o: 0.85, on: true },
  nade: { x: 0.945, y: 0.25, s: 1, o: 0.85, on: true },
  heal: { x: 0.82, y: 0.2, s: 1, o: 0.85, on: true },
  wbar: { x: 0.5, y: 0.925, s: 1, o: 0.9, on: true }
};
const NAMES = { joy: 'Джойстик руху', fire: 'Вогонь', fire2: 'Вогонь зліва', aim: 'Приціл', jump: 'Стрибок', crouch: 'Присісти', reload: 'Перезарядка', nade: 'Граната', heal: 'Аптечка', wbar: 'Панель зброї' };
const NOHIDE = new Set(['fire', 'joy']);
const clone = o => JSON.parse(JSON.stringify(o));
let L = loadLayout();
function loadLayout() {
  const s = store.get('rb-layout', null), out = {};
  for (const k in DEF) { out[k] = { ...DEF[k] }; if (s && s[k]) for (const f of ['x', 'y', 's', 'o', 'on']) if (s[k][f] !== undefined) out[k][f] = s[k][f]; }
  return out;
}
const ctl = $('ctl'), joyEl = $('joy'), knob = $('knob'), wbar = $('wbar'), touchEl = $('touch');
const elOf = k => k === 'joy' ? joyEl : k === 'wbar' ? wbar : ctl.querySelector(`.cb[data-k="${k}"]`);
function placeEl(k) {
  const e = elOf(k), c = L[k];
  e.style.left = c.x * 100 + '%'; e.style.top = c.y * 100 + '%'; e.style.opacity = c.o;
  if (k === 'wbar') e.style.transform = `translate(-50%,-50%) scale(${c.s})`;
  else { const px = Math.round(BASE[k] * c.s); e.style.width = e.style.height = px + 'px'; }
  e.classList.toggle('hid', !c.on);
}
export function applyLayout() { for (const k in L) placeEl(k); }

/* ---------- введення ---------- */
const ptr = new Map();
let joyId = null, joyC = { x: 0, y: 0 }, joyR = 50, lockWanted = false, fireIds = new Set();
const TOUCH_SENS = 0.0058, MOUSE_SENS = 0.0022;
function look(dx, dy, s) {
  const z = Math.pow(G.zoom || 1, 0.9);
  P.yaw -= dx * s * settings.sens / z;
  P.pitch = clamp(P.pitch - dy * s * settings.sens / z, -1.45, 1.45);
}
export function requestLock() {
  if (G.touch || !touchEl.requestPointerLock) return;
  lockWanted = true;
  try { const r = touchEl.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* ignore */ }
}
export function releaseLock() { lockWanted = false; if (document.pointerLockElement) document.exitPointerLock(); }
function joyHome() { const r = ctl.getBoundingClientRect(); return { x: r.left + L.joy.x * r.width, y: r.top + L.joy.y * r.height }; }
function joyPlace(x, y) { const r = ctl.getBoundingClientRect(); joyEl.style.left = (x - r.left) + 'px'; joyEl.style.top = (y - r.top) + 'px'; }
function joyMove(x, y) {
  let dx = x - joyC.x, dy = y - joyC.y; const l = Math.hypot(dx, dy);
  if (l > joyR) { dx *= joyR / l; dy *= joyR / l; }
  input.mx = dx / joyR; input.my = dy / joyR;
  input.sprint = input.my < -0.82 && l > joyR * 0.95;
  joyEl.classList.toggle('sprint', input.sprint);
  knob.style.transform = `translate(${dx}px,${dy}px)`;
}
function joyEnd() {
  joyId = null; input.mx = input.my = 0; input.sprint = false;
  joyEl.classList.remove('sprint'); knob.style.transform = '';
  joyEl.style.left = L.joy.x * 100 + '%'; joyEl.style.top = L.joy.y * 100 + '%';
}
export function resetInput() {
  ptr.clear(); fireIds.clear(); if (joyId !== null) joyEnd();
  input.fire = false; input.aim = false; input.jump = false; input.sprint = false; input.mx = input.my = 0;
  for (const k in input.keys) input.keys[k] = false;
  for (const b of ctl.querySelectorAll('.cb.on')) b.classList.remove('on');
}
touchEl.addEventListener('pointerdown', e => {
  if (G.mode !== 'play') return;
  e.preventDefault();
  if (e.pointerType === 'mouse') {
    if (!document.pointerLockElement) requestLock();
    if (e.button === 0) input.fire = true;
    if (e.button === 2) input.aim = true;
    return;
  }
  const r = ctl.getBoundingClientRect();
  if (e.clientX < r.left + r.width * 0.45 && joyId === null) {
    joyId = e.pointerId;
    joyR = BASE.joy * L.joy.s * 0.42;
    const h = joyHome();
    joyC = Math.hypot(e.clientX - h.x, e.clientY - h.y) < joyR * 1.7 ? h : { x: e.clientX, y: e.clientY };
    joyPlace(joyC.x, joyC.y);
    ptr.set(e.pointerId, { x: e.clientX, y: e.clientY, role: 'joy' });
    joyMove(e.clientX, e.clientY);
  } else ptr.set(e.pointerId, { x: e.clientX, y: e.clientY, role: 'look' });
});
const ACT = {
  aim: () => { input.aim = !input.aim; hud.flags(); },
  jump: () => { input.jump = true; },
  crouch: () => toggleCrouch(),
  reload: () => startReload(),
  nade: () => throwGrenade(),
  heal: () => useMedkit()
};
for (const b of ctl.querySelectorAll('.cb')) {
  const k = b.dataset.k;
  b.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation();
    if (editing) { editDown(e, k); return; }
    if (G.mode !== 'play') return;
    if (k === 'fire' || k === 'fire2') {
      fireIds.add(e.pointerId); input.fire = true; b.classList.add('on');
      ptr.set(e.pointerId, { x: e.clientX, y: e.clientY, role: 'fire', el: b });
      return;
    }
    ACT[k] && ACT[k]();
    if (k === 'jump' || k === 'reload' || k === 'nade' || k === 'heal') { b.classList.add('on'); setTimeout(() => b.classList.remove('on'), 140); }
  });
}
joyEl.addEventListener('pointerdown', e => { if (editing) { e.preventDefault(); e.stopPropagation(); editDown(e, 'joy'); } });
wbar.addEventListener('pointerdown', e => {
  e.preventDefault(); e.stopPropagation();
  if (editing) { editDown(e, 'wbar'); return; }
  const b = e.target.closest('button'); if (b) switchTo(Number(b.dataset.i));
});
addEventListener('pointermove', e => {
  if (editing) { editMove(e); return; }
  if (e.pointerType === 'mouse') { if (document.pointerLockElement && G.mode === 'play') look(e.movementX, e.movementY, MOUSE_SENS); return; }
  const p = ptr.get(e.pointerId); if (!p) return;
  if (p.role === 'joy') joyMove(e.clientX, e.clientY);
  else if (G.mode === 'play') look(e.clientX - p.x, e.clientY - p.y, TOUCH_SENS);
  p.x = e.clientX; p.y = e.clientY;
}, { passive: true });
function endPtr(e) {
  if (editing) { editUp(e); return; }
  if (e.pointerType === 'mouse') { if (e.button === 0) input.fire = false; if (e.button === 2) input.aim = false; return; }
  const p = ptr.get(e.pointerId);
  ptr.delete(e.pointerId);
  if (e.pointerId === joyId) joyEnd();
  if (fireIds.delete(e.pointerId)) { if (p && p.el) p.el.classList.remove('on'); if (!fireIds.size) input.fire = false; }
}
addEventListener('pointerup', endPtr); addEventListener('pointercancel', endPtr);
addEventListener('contextmenu', e => e.preventDefault());
let wheelT = 0;
addEventListener('wheel', e => { if (G.mode !== 'play' || performance.now() - wheelT < 150) return; wheelT = performance.now(); cycleWeapon(e.deltaY > 0 ? 1 : -1); }, { passive: true });
addEventListener('keydown', e => {
  input.keys[e.code] = true;
  if (e.repeat) return;
  if (G.mode !== 'play') { if (e.code === 'Escape' && G.mode === 'paused' && !editing) H.resume && H.resume(); return; }
  switch (e.code) {
    case 'KeyR': startReload(); break;
    case 'KeyG': throwGrenade(); break;
    case 'KeyH': case 'KeyE': useMedkit(); break;
    case 'Space': input.jump = true; e.preventDefault(); break;
    case 'KeyC': toggleCrouch(); break;
    case 'ControlLeft': toggleCrouch(true); break;
    case 'Digit1': switchTo(0); break;
    case 'Digit2': switchTo(1); break;
    case 'Digit3': switchTo(2); break;
    case 'KeyQ': cycleWeapon(1); break;
    case 'Escape': H.pause && H.pause(); break;
  }
});
addEventListener('keyup', e => { input.keys[e.code] = false; if (e.code === 'ControlLeft' && G.mode === 'play') toggleCrouch(false); });
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && G.mode === 'play' && !G.touch && lockWanted) H.pause && H.pause(); });
function setTouch() { G.touch = true; document.body.classList.add('touch'); }
if (matchMedia('(pointer: coarse)').matches) setTouch();
addEventListener('touchstart', setTouch, { passive: true, once: true });
document.addEventListener('touchmove', e => { if (G.mode === 'play' || editing) e.preventDefault(); }, { passive: false });
document.addEventListener('gesturestart', e => e.preventDefault());

/* ---------- HUD ---------- */
const $$ = {};
const E = id => $$[id] || ($$[id] = $(id));
let vig = 0, dmgT = 0, hitT = 0, bannerT = 0, toastT = 0, fired = 0, lastSt = -1, slotsBuilt = false, scoped = false;
export const hud = {
  vitals() {
    E('hpfill').style.transform = `scaleX(${clamp(P.hp / P.maxHp, 0, 1)})`; E('hptxt').textContent = Math.ceil(P.hp);
    E('hpb').classList.toggle('low', P.hp < P.maxHp * 0.35);
    E('arfill').style.transform = `scaleX(${clamp(P.armor / P.maxArmor, 0, 1)})`; E('artxt').textContent = Math.ceil(P.armor);
  },
  stamina() {
    if (Math.abs(P.stamina - lastSt) < 0.01) return; lastSt = P.stamina;
    E('stfill').style.transform = `scaleX(${P.stamina})`; E('stb').classList.toggle('tired', P.tired);
  },
  ammo() {
    const w = cur();
    E('ammoN').textContent = w.mag; E('ammoR').textContent = '/ ' + w.reserve; E('wName').textContent = W.reloading ? 'перезарядка…' : w.d.name;
    E('ammoBox').classList.toggle('low', w.mag <= Math.ceil(magSize(w) * 0.25)); E('ammoBox').classList.toggle('rl', W.reloading);
    hud.weapons();
  },
  weapons() {
    if (!slotsBuilt) {
      wbar.innerHTML = W.list.map((w, i) => `<button data-i="${i}" aria-label="${w.d.name}"><span>${i + 1} · ${w.d.name}</span><b>30</b></button>`).join('');
      slotsBuilt = true;
    }
    W.list.forEach((w, i) => {
      const b = wbar.children[i]; b.classList.toggle('cur', i === W.next);
      b.lastChild.textContent = (i === W.cur && W.reloading ? '…' : w.mag) + ' / ' + w.reserve;
    });
  },
  counts() {
    E('nadeC').textContent = P.grenades; E('medC').textContent = P.medkits; E('nadeD').textContent = P.grenades; E('medD').textContent = P.medkits;
    elOf('nade').classList.toggle('empty', P.grenades <= 0); elOf('heal').classList.toggle('empty', P.medkits <= 0);
  },
  flags() { elOf('crouch').classList.toggle('on', P.crouch); elOf('aim').classList.toggle('on', input.aim && G.touch); },
  top() { E('wave').textContent = `Хвиля ${G.wave}`; E('kills').textContent = G.kills; E('score').textContent = G.score; },
  hit(head, kill) { const h = E('hitm'); h.classList.toggle('kill', kill); h.classList.toggle('head', head && !kill); h.style.opacity = 1; hitT = kill ? 0.35 : 0.16; },
  hurt(n, from) {
    vig = Math.min(1, vig + n / 40);
    if (from) {
      const ang = Math.atan2(from.x - P.pos.x, from.z - P.pos.z), rel = ang - (P.yaw + Math.PI);
      E('dmgdir').style.transform = `translate(-50%,-50%) rotate(${-rel}rad)`; E('dmgdir').style.opacity = 1; dmgT = 1.2;
    }
  },
  banner(t, s, dur = 2.6) { E('bannerT').textContent = t; E('bannerS').textContent = s || ''; E('banner').classList.add('on'); bannerT = dur; },
  toast(t) { E('toast').textContent = t; E('toast').classList.add('on'); toastT = 1.4; },
  boss(e) {
    const show = !!(e && e.alive && !e.dying);
    E('bossbar').hidden = !show;
    if (show) E('bossfill').style.transform = `scaleX(${clamp(e.hp / e.maxHp, 0, 1)})`;
  },
  scope(on) { if (on === scoped) return; scoped = on; E('scope').classList.toggle('on', on); },
  fired() { fired = 1; },
  fps(v) { E('fps').textContent = v + ' FPS'; },
  reset() { vig = 0; dmgT = hitT = bannerT = toastT = 0; lastSt = -1; E('banner').classList.remove('on'); E('toast').classList.remove('on'); E('dmgdir').style.opacity = 0; E('hitm').style.opacity = 0; hud.boss(null); hud.scope(false); },
  all() { hud.vitals(); hud.stamina(); hud.ammo(); hud.counts(); hud.flags(); hud.top(); }
};
let frameN = 0;
export function updateHUD(dt) {
  vig = Math.max(P.hp < P.maxHp * 0.35 && G.mode === 'play' ? 0.35 : 0, vig - dt * 0.9);
  E('vig').style.opacity = vig.toFixed(3);
  if (dmgT > 0) { dmgT -= dt; E('dmgdir').style.opacity = clamp(dmgT, 0, 1).toFixed(3); }
  if (hitT > 0) { hitT -= dt; if (hitT <= 0) E('hitm').style.opacity = 0; }
  if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) E('banner').classList.remove('on'); }
  if (toastT > 0) { toastT -= dt; if (toastT <= 0) E('toast').classList.remove('on'); }
  fired = Math.max(0, fired - dt * 8);
  const d = cur().d;
  const spread = 8 + d.spread * 500 + W.heat * 22 + P.moving * 8 + fired * 6 + (P.onGround ? 0 : 10) - (P.crouch ? 3 : 0);
  E('xh').style.setProperty('--s', spread.toFixed(1) + 'px');
  E('xh').style.opacity = W.adsK > 0.5 || P.sprinting ? 0 : 1;
  if ((++frameN % 3) === 0) drawRadar();
}

/* ---------- радар ---------- */
const rc = $('radar'), rx = rc.getContext('2d');
function drawRadar() {
  const S = 208, C = S / 2, R = 100, scale = R / 50;
  rx.clearRect(0, 0, S, S);
  rx.save(); rx.translate(C, C);
  rx.beginPath(); rx.arc(0, 0, R, 0, Math.PI * 2); rx.fillStyle = 'rgba(12,10,8,.42)'; rx.fill();
  rx.lineWidth = 2; rx.strokeStyle = 'rgba(255,255,255,.35)'; rx.stroke();
  rx.beginPath(); rx.arc(0, 0, R / 2, 0, Math.PI * 2); rx.strokeStyle = 'rgba(255,255,255,.12)'; rx.stroke();
  // сектор огляду
  rx.beginPath(); rx.moveTo(0, 0); rx.arc(0, 0, R, -Math.PI / 2 - 0.6, -Math.PI / 2 + 0.6); rx.closePath(); rx.fillStyle = 'rgba(255,255,255,.06)'; rx.fill();
  const c = Math.cos(P.yaw), s = Math.sin(P.yaw);
  const proj = (x, z, clampEdge) => {
    const dx = x - P.pos.x, dz = z - P.pos.z;
    let sx = (dx * c - dz * s) * scale, sy = (dx * s + dz * c) * scale;
    const l = Math.hypot(sx, sy);
    if (l > R - 6) { if (!clampEdge) return null; sx *= (R - 6) / l; sy *= (R - 6) / l; }
    return [sx, sy];
  };
  rx.fillStyle = '#8dffa0';
  for (const p of pickupList) { if (!p.alive) continue; const q = proj(p.g.position.x, p.g.position.z, false); if (q) rx.fillRect(q[0] - 3, q[1] - 3, 6, 6); }
  for (const e of enemies) {
    if (!e.alive || e.demo || e.dying) continue;
    const q = proj(e.g.position.x, e.g.position.z, e.kind === 'boss'); if (!q) continue;
    if (e.kind === 'walker') { rx.fillStyle = '#ff9a3a'; rx.fillRect(q[0] - 6, q[1] - 6, 12, 12); }
    else if (e.kind === 'boss') { rx.fillStyle = '#ff2a1a'; rx.beginPath(); rx.arc(q[0], q[1], 11, 0, Math.PI * 2); rx.fill(); }
    else { rx.fillStyle = e.kind === 'kami' ? '#ffd23a' : '#ff4a3a'; rx.beginPath(); rx.arc(q[0], q[1], e.kind === 'kami' ? 5 : 6, 0, Math.PI * 2); rx.fill(); }
  }
  rx.fillStyle = '#fff'; rx.beginPath(); rx.moveTo(0, -11); rx.lineTo(8, 9); rx.lineTo(0, 4); rx.lineTo(-8, 9); rx.closePath(); rx.fill();
  rx.restore();
}

/* ---------- посилення ---------- */
export function showPerks(list, onPick) {
  const box = $('cards');
  box.innerHTML = list.map((p, i) => `<button class="card" data-i="${i}"><i aria-hidden="true">${p.ico}</i><b>${p.t}</b><span>${p.d}</span></button>`).join('');
  $('perk').hidden = false; E('banner').classList.remove('on'); bannerT = 0;
  let done = false;
  for (const b of box.children) b.addEventListener('click', () => { if (done) return; done = true; $('perk').hidden = true; onPick(list[Number(b.dataset.i)]); });
}

/* ---------- редактор кнопок ---------- */
let editing = false, edSel = 'fire', drag = null, edFrom = null;
export const isEditing = () => editing;
export function openEditor(from) {
  editing = true; edFrom = from;
  resetInput();
  document.body.classList.add('editing');
  ctl.hidden = false; $('editor').hidden = false;
  hud.weapons(); hud.counts();
  applyLayout(); select(edSel);
}
function closeEditor() {
  editing = false; drag = null;
  document.body.classList.remove('editing');
  $('editor').hidden = true;
  for (const k in L) elOf(k).classList.remove('sel');
  store.set('rb-layout', L);
  H.editorClosed && H.editorClosed(edFrom);
}
function select(k) {
  edSel = k;
  for (const q in L) elOf(q).classList.toggle('sel', q === k);
  $('edName').textContent = NAMES[k];
  $('edSize').value = L[k].s; $('edOp').value = L[k].o;
  $('edHide').disabled = NOHIDE.has(k);
  $('edHide').textContent = L[k].on ? 'Сховати' : 'Показати';
}
function editDown(e, k) {
  select(k);
  const el = elOf(k), r = el.getBoundingClientRect();
  drag = { id: e.pointerId, k, ox: e.clientX - (r.left + r.width / 2), oy: e.clientY - (r.top + r.height / 2) };
}
function editMove(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const r = ctl.getBoundingClientRect();
  L[drag.k].x = clamp((e.clientX - drag.ox - r.left) / r.width, 0.03, 0.97);
  L[drag.k].y = clamp((e.clientY - drag.oy - r.top) / r.height, 0.04, 0.96);
  placeEl(drag.k);
}
function editUp(e) { if (drag && e.pointerId === drag.id) { drag = null; store.set('rb-layout', L); } }
$('edSize').addEventListener('input', e => { L[edSel].s = Number(e.target.value); placeEl(edSel); });
$('edOp').addEventListener('input', e => { L[edSel].o = Number(e.target.value); placeEl(edSel); });
$('edSize').addEventListener('change', () => store.set('rb-layout', L));
$('edOp').addEventListener('change', () => store.set('rb-layout', L));
$('edHide').addEventListener('click', () => { if (NOHIDE.has(edSel)) return; L[edSel].on = !L[edSel].on; placeEl(edSel); select(edSel); store.set('rb-layout', L); });
$('edReset').addEventListener('click', () => { L = clone(DEF); applyLayout(); select(edSel); store.set('rb-layout', L); });
$('edDone').addEventListener('click', closeEditor);
$('edMove').addEventListener('click', () => $('editor').classList.toggle('bottom'));
// панель редактора не повинна запускати перетягування
$('editor').addEventListener('pointerdown', e => e.stopPropagation());

/* ---------- меню і налаштування ---------- */
export function syncSettingsUI() {
  for (const b of document.querySelectorAll('[data-q]')) b.setAttribute('aria-pressed', b.dataset.q === settings.quality);
  $('sens').value = settings.sens; $('sensV').textContent = settings.sens.toFixed(1) + '×';
  $('snd').textContent = 'Звук: ' + (settings.sound ? 'увімкнено' : 'вимкнено');
  $('fpsBtn').textContent = 'FPS: ' + (settings.fps ? 'показано' : 'сховано');
  $('fps').hidden = !settings.fps;
  $('mBest').textContent = G.best ? `Рекорд: ${G.best}` : '';
}
for (const b of document.querySelectorAll('[data-q]')) b.addEventListener('click', () => { settings.quality = b.dataset.q; store.set('rb-quality', settings.quality); H.quality && H.quality(); syncSettingsUI(); });
$('sens').addEventListener('input', e => { settings.sens = Number(e.target.value); store.set('rb-sens', settings.sens); syncSettingsUI(); });
$('snd').addEventListener('click', () => { settings.sound = !settings.sound; store.set('rb-sound', settings.sound); H.sound && H.sound(); syncSettingsUI(); });
$('fpsBtn').addEventListener('click', () => { settings.fps = !settings.fps; store.set('rb-fps', settings.fps); syncSettingsUI(); });
const on = (id, f) => $(id).addEventListener('click', () => H[f] && H[f]());
on('play', 'start'); on('again', 'start'); on('toMenu', 'menu'); on('pauseBtn', 'pause'); on('resume', 'resume'); on('quit', 'menu');
$('editBtn').addEventListener('click', () => openEditor('menu'));
$('editBtn2').addEventListener('click', () => openEditor('pause'));
applyLayout();
