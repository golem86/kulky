// Синтезовані звуки через WebAudio: без файлів, працює офлайн.
import { settings, clamp, rand } from './core.js';

let ac = null, master, noiseBuf, humGain, beepT = 0;
export function audioInit() {
  if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    master = ac.createGain(); master.gain.value = settings.sound ? 0.8 : 0;
    const comp = ac.createDynamicsCompressor(); comp.threshold.value = -12; comp.ratio.value = 6;
    master.connect(comp); comp.connect(ac.destination);
    noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const wind = ac.createBufferSource(); wind.buffer = noiseBuf; wind.loop = true;
    const wf = ac.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 380;
    const wg = ac.createGain(); wg.gain.value = 0.05; wind.connect(wf); wf.connect(wg); wg.connect(master); wind.start();
    humGain = ac.createGain(); humGain.gain.value = 0;
    const hf = ac.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 900; hf.connect(humGain); humGain.connect(master);
    const o1 = ac.createOscillator(), o2 = ac.createOscillator();
    o1.type = o2.type = 'sawtooth'; o1.frequency.value = 118; o2.frequency.value = 123.5;
    o1.connect(hf); o2.connect(hf); o1.start(); o2.start();
  } catch (e) { ac = null; }
}
export function setSound(on) { if (master) master.gain.value = on ? 0.8 : 0; }
export function setHum(v) { if (humGain) humGain.gain.value = v; }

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
const click = (t, f = 3000, g = 0.35) => noise(t, 0.045, f, f * 0.5, g, 'bandpass', 2);
const S = fn => (...a) => { if (!ac || !settings.sound) return; try { fn(ac.currentTime, ...a); } catch (e) { /* ignore */ } };
const fall = (d, k = 14, lo = 0.03, hi = 1) => clamp(k / (d + 4), lo, hi);

export const snd = {
  ar: S(t => { noise(t, 0.12, 8000, 900, 0.5); tone(t, 0.11, 150, 45, 0.65); noise(t + 0.02, 0.5, 900, 200, 0.1); }),
  sg: S(t => { noise(t, 0.3, 5000, 300, 0.9); tone(t, 0.25, 110, 30, 1); noise(t + 0.03, 0.9, 700, 120, 0.22); }),
  sr: S(t => { noise(t, 0.2, 9000, 500, 0.9); tone(t, 0.3, 120, 25, 1.1); noise(t + 0.05, 1.6, 600, 90, 0.25); tone(t + 0.02, 0.9, 900, 700, 0.04, 'triangle'); }),
  pump: S(t => { click(t + 0.05, 1800, 0.4); click(t + 0.22, 2600, 0.45); }),
  bolt: S(t => { click(t + 0.1, 2400, 0.35); click(t + 0.32, 1700, 0.4); click(t + 0.55, 3200, 0.4); }),
  reload: S((t, dur) => { click(t + 0.15, 3000); click(t + dur * 0.55, 2500, 0.4); click(t + dur * 0.85, 4000, 0.45); }),
  shell: S(t => { click(t + 0.05, 2600, 0.35); click(t + 0.2, 3800, 0.2); }),
  dry: S(t => { noise(t, 0.03, 4000, 3000, 0.25, 'highpass'); }),
  swap: S(t => { click(t, 2000, 0.25); click(t + 0.18, 3000, 0.3); }),
  explosion: S((t, dist, big) => { const g = fall(dist) * (big ? 1.25 : 1); noise(t, 1.4, 1600, 60, 0.9 * g); tone(t, 0.9, 70, 25, 1.1 * g); noise(t + 0.05, 2.2, 400, 80, 0.25 * g); }),
  laser: S((t, dist) => { const g = fall(dist, 10, 0.03, 0.35); tone(t, 0.16, 1500, 260, g, 'square'); tone(t, 0.2, 700, 120, g * 0.6, 'sawtooth'); }),
  burst: S((t, dist) => { const g = fall(dist, 10, 0.03, 0.4); for (let i = 0; i < 3; i++) { noise(t + i * 0.09, 0.08, 6000, 700, g); tone(t + i * 0.09, 0.08, 220, 60, g * 0.8, 'square'); } }),
  rocket: S((t, dist) => { const g = fall(dist, 14, 0.05, 0.6); noise(t, 0.9, 1200, 300, g); tone(t, 0.5, 200, 90, g * 0.5, 'sawtooth'); }),
  hurt: S(t => { noise(t, 0.25, 500, 80, 0.7); tone(t, 0.2, 90, 40, 0.6); }),
  armor: S(t => { noise(t, 0.12, 3000, 1500, 0.4, 'bandpass', 3); tone(t, 0.12, 600, 300, 0.25, 'triangle'); }),
  hit: S(t => { tone(t, 0.06, 2200, 1400, 0.12, 'triangle'); }),
  head: S(t => { tone(t, 0.08, 3200, 2600, 0.18, 'triangle'); tone(t + 0.05, 0.1, 4200, 3600, 0.12, 'triangle'); }),
  kill: S(t => { tone(t, 0.12, 900, 500, 0.12, 'triangle'); }),
  step: S((t, k) => { noise(t, 0.09, 900 + k * 500, 300, 0.08 + k * 0.06, 'lowpass'); }),
  jump: S(t => { noise(t, 0.12, 700, 300, 0.12); }),
  land: S((t, k) => { noise(t, 0.18, 600, 120, 0.2 + k * 0.3); tone(t, 0.12, 90, 50, 0.15 + k * 0.2); }),
  throw: S(t => { noise(t, 0.2, 1500, 600, 0.2, 'bandpass', 1); }),
  bounce: S((t, d) => { tone(t, 0.06, 900, 600, fall(d, 4, 0.01, 0.2), 'triangle'); }),
  beep: S((t, dist) => { tone(t, 0.07, 2100, 2100, fall(dist, 8, 0.05, 0.35), 'square'); }),
  pickup: S(t => { tone(t, 0.08, 700, 700, 0.18, 'triangle'); tone(t + 0.08, 0.12, 1050, 1050, 0.18, 'triangle'); }),
  heal: S(t => { tone(t, 0.3, 500, 900, 0.12, 'sine'); tone(t + 0.15, 0.3, 700, 1200, 0.1, 'sine'); }),
  perk: S(t => { [523, 659, 784, 1046].forEach((f, i) => tone(t + i * 0.08, 0.25, f, f, 0.14, 'triangle')); }),
  wave: S(t => { tone(t, 0.6, 220, 220, 0.12, 'sawtooth'); tone(t + 0.3, 0.9, 165, 165, 0.12, 'sawtooth'); }),
  boss: S(t => { tone(t, 1.6, 70, 50, 0.4, 'sawtooth'); noise(t, 1.6, 400, 100, 0.2); }),
  metal: S((t, dist) => { const g = fall(dist, 6, 0.02, 0.3); tone(t, 0.05, rand(2500, 3500), 1800, g, 'triangle'); }),
  servo: S((t, dist) => { const g = fall(dist, 6, 0.01, 0.12); noise(t, 0.12, 300, 120, g); })
};
export function beepTick(dt, dist) {
  beepT -= dt;
  if (beepT <= 0) { snd.beep(dist); beepT = clamp(dist / 30, 0.1, 0.8); }
}
