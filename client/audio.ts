// Procedural sound effects (no asset downloads) + one inlined voice clip.
import { HEADSHOT_MP3 } from './voice-data';
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let sfxBus: GainNode | null = null;
let voiceBuf: AudioBuffer | null = null; let voiceBus: GainNode | null = null;
let vol = { master: 0.8, sfx: 1, voice: true };
/** live volume settings (master, effects, announcer voice on/off) */
export function setVolumes(m: number, fx: number, voice: boolean) {
  vol = { master: m, sfx: fx, voice };
  if (master && ctx) master.gain.setTargetAtTime(m, ctx.currentTime, 0.02);
  if (sfxBus && ctx) sfxBus.gain.setTargetAtTime(fx, ctx.currentTime, 0.02);
}
let noiseBuf: AudioBuffer | null = null;
let verb: ConvolverNode | null = null; let drive: WaveShaperNode | null = null;

export function initAudio() {
  if (ctx) { ctx.resume().catch(() => {}); return; }
  try {
    ctx = new AudioContext();
    master = ctx.createGain(); master.gain.value = vol.master;
    sfxBus = ctx.createGain(); sfxBus.gain.value = vol.sfx; sfxBus.connect(master);
    const comp = ctx.createDynamicsCompressor(); master.connect(comp).connect(ctx.destination);
    // decode the announcer clip once, up front, so playback has no delay
    const bin = atob(HEADSHOT_MP3), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    ctx.decodeAudioData(u8.buffer).then((b) => { voiceBuf = b; (window as any).__voiceDur = b.duration; }).catch(() => { voiceBuf = null; });
    voiceBus = ctx.createGain(); voiceBus.gain.value = 1.1; voiceBus.connect(master);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // shared space: a short industrial hall (synthesized impulse: dense early slaps off metal + 1.3 s darkening tail).
    // One convolver for the whole game; sounds send a little into it so heavy hits have weight and room.
    { const sr = ctx.sampleRate, n = Math.floor(sr * 1.3), ir = ctx.createBuffer(2, n, sr);
      for (let c = 0; c < 2; c++) { const ch = ir.getChannelData(c); let lp = 0;
        for (let i = 0; i < n; i++) { const tt = i / sr; lp += ((Math.random() * 2 - 1) - lp) * (0.5 - 0.42 * Math.min(1, tt / 1.1)); ch[i] = lp * Math.exp(-tt * 4.2) * (tt < 0.008 ? tt / 0.008 : 1); }
        for (const [at, g] of [[0.011, 0.5], [0.019, -0.35], [0.031, 0.3], [0.047, -0.22]]) ch[Math.floor((at + c * 0.003) * sr)] += g; }
      verb = ctx.createConvolver(); verb.buffer = ir; const vg = ctx.createGain(); vg.gain.value = 0.55; verb.connect(vg).connect(sfxBus); }
    // gentle saturation for the sub/body layers: fat, gritty low end without clipping the master
    { drive = ctx.createWaveShaper(); const c = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; c[i] = Math.tanh(2.2 * x) / Math.tanh(2.2); } drive.curve = c; drive.connect(sfxBus); }
  } catch { ctx = null; }
}

/** panned output; rev = how much goes into the hall reverb (0 = dry) */
function out(pan: number, rev = 0) {
  const p = ctx!.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); p.connect(sfxBus!);
  if (rev > 0 && verb) { const g = ctx!.createGain(); g.gain.value = rev; p.connect(g).connect(verb); }
  return p;
}
/** panned output through the saturator (sub thumps, body impacts) */
function heavy(pan: number, rev = 0) {
  const p = ctx!.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); p.connect(drive ?? sfxBus!);
  if (rev > 0 && verb) { const g = ctx!.createGain(); g.gain.value = rev; p.connect(g).connect(verb); }
  return p;
}
/** struck armour plate: inharmonic partials of a thick steel panel, each dying faster than the last */
function clang(dest: AudioNode, t: number, f: number, dur: number, vol: number) {
  const R = [1, 2.41, 3.93, 5.87]; for (let i = 0; i < 4; i++) tone(dest, t, f * R[i], f * R[i] * 0.992, dur / (1 + i * 0.7), vol / (1 + i * 0.9), 'sine');
}
/** servo motor: two detuned saws through a resonant band, pitch gliding f0 -> f1, soft attack */
function servo(dest: AudioNode, t: number, f0: number, f1: number, dur: number, vol: number) {
  const c = ctx!, bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.setValueAtTime(f0 * 3, t); bp.frequency.linearRampToValueAtTime(f1 * 3, t + dur); bp.Q.value = 2.5;
  const g = c.createGain(); g.gain.setValueAtTime(0.0008, t); g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.04, dur * 0.3)); g.gain.setValueAtTime(vol, t + dur * 0.7); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  bp.connect(g).connect(dest);
  for (const k of [1, 1.007]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(f0 * k, t); o.frequency.linearRampToValueAtTime(f1 * k, t + dur); o.connect(bp); o.start(t); o.stop(t + dur + 0.02); }
}
/** mechanical relay / latch: a dry clack with a short metallic body (the 'confirm' sound of this world: no musical notes) */
function relay(dest: AudioNode, t: number, vol: number, f = 1800) {
  vol *= 2.2; noise(dest, t, 0.018, vol, 'bandpass', f, 3); noise(dest, t + 0.004, 0.05, vol * 0.4, 'bandpass', f * 0.45, 2); clang(dest, t, f * 0.5, 0.05, vol * 0.12);
}
/** cinematic low horn (two detuned saws a fifth apart + sub, opened by a sweeping low-pass): round start/end stings */
function horn(dest: AudioNode, t: number, f: number, dur: number, vol: number, fall = false) {
  const c = ctx!, lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 3; lp.frequency.setValueAtTime(fall ? 1400 : 200, t); lp.frequency.exponentialRampToValueAtTime(fall ? 150 : 1300, t + dur * 0.8);
  const g = c.createGain(); g.gain.setValueAtTime(0.0008, t); g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.25, dur * 0.3)); g.gain.setValueAtTime(vol, t + dur * 0.6); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  lp.connect(g).connect(dest);
  for (const [k, ty] of [[1, 'sawtooth'], [1.006, 'sawtooth'], [1.5, 'sawtooth'], [0.5, 'sine']] as [number, OscillatorType][]) { const o = c.createOscillator(); o.type = ty; o.frequency.setValueAtTime(f * k, t); if (fall) o.frequency.exponentialRampToValueAtTime(f * k * 0.7, t + dur); o.connect(lp); o.start(t); o.stop(t + dur + 0.02); }
}
/** assembly clamp: hydraulic press seats a part (short damped thud, no ringing), metal lock, torque-wrench ratchet, air bleed */
function clamp(dest: AudioNode, t: number, v: number, pan = 0) {
  gearWhine(dest, t - 0.02 > 0 ? t - 0.02 : t, 0.05 * v); plateClack(dest, t + 0.08, 0.7 * v, pan, 0.8 + Math.random() * 0.3); t += 0.12;
  noise(dest, t, 0.05, 0.5 * v, 'lowpass', 900); tone(heavy(pan), t, 75, 42, 0.09, 0.5 * v);          // press thud
  noise(dest, t + 0.004, 0.03, 0.35 * v, 'bandpass', 1700, 2);                                         // metal lock bite
  const n = 5 + Math.floor(Math.random() * 3); for (let i = 0; i < n; i++) noise(dest, t + 0.07 + i * (0.022 + i * 0.002), 0.01, (0.12 + 0.03 * i) * v, 'bandpass', 2800 + Math.random() * 600, 6); // ratchet
  noise(dest, t + 0.07 + n * 0.03, 0.04, 0.3 * v, 'lowpass', 1200);                                    // final torque thunk
  hiss(dest, t + 0.1, 0.16, 0.05 * v, 3500);
}
/** geared servo whine ("eeing / jiing"): a tonal motor note that sweeps up then settles, with its gear-mesh overtone */
function gearWhine(dest: AudioNode, t: number, vol: number) {
  const c = ctx!, f0 = 300 + Math.random() * 60, up = 0.12, dn = 0.1, bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 4;
  bp.frequency.setValueAtTime(f0 * 4, t); bp.frequency.linearRampToValueAtTime(f0 * 6, t + up); bp.frequency.linearRampToValueAtTime(f0 * 4.5, t + up + dn);
  const g = c.createGain(); g.gain.setValueAtTime(0.0008, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.03); g.gain.setValueAtTime(vol, t + up); g.gain.exponentialRampToValueAtTime(0.0008, t + up + dn);
  bp.connect(g).connect(dest);
  for (const [k, ty] of [[1, 'sawtooth'], [2.003, 'square']] as [number, OscillatorType][]) { const o = c.createOscillator(); o.type = ty;
    o.frequency.setValueAtTime(f0 * k, t); o.frequency.linearRampToValueAtTime(f0 * 1.5 * k, t + up); o.frequency.linearRampToValueAtTime(f0 * 1.15 * k, t + up + dn);
    o.connect(bp); o.start(t); o.stop(t + up + dn + 0.02); }
}
/** armour plate locking ("cheol-keok"): a hard plate slap with real low-end weight, then the latch catching a beat later.
 *  The second hit ("deol-keok") is lighter and lower. f shifts the plate size (lower = bigger plate). */
function plateClack(dest: AudioNode, t: number, vol: number, pan = 0, f = 1) {
  const h = heavy(pan);
  noise(dest, t, 0.03, 0.55 * vol, 'bandpass', 1500 * f, 1.6); tone(h, t, 120 * f, 52 * f, 0.09, 0.55 * vol);           // cheol-
  noise(dest, t + 0.002, 0.012, 0.35 * vol, 'highpass', 3500);                                                       //   edge
  const t2 = t + 0.055 + Math.random() * 0.02;
  noise(dest, t2, 0.035, 0.4 * vol, 'bandpass', 900 * f, 1.4); tone(h, t2, 95 * f, 45 * f, 0.1, 0.45 * vol);            // -keok (latch seats)
}
/** hydraulic hiss: pressurised air bleeding off (soft attack, airy) */
function hiss(dest: AudioNode, t: number, dur: number, vol: number, f = 4200) {
  const c = ctx!, s = c.createBufferSource(); s.buffer = noiseBuf; const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = f;
  const g = c.createGain(); g.gain.setValueAtTime(0.0008, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  s.connect(hp).connect(g).connect(dest); s.start(t, Math.random() * 0.2); s.stop(t + dur + 0.02);
}
function noise(dest: AudioNode, t: number, dur: number, vol: number, type: BiquadFilterType, freq: number, q = 0.7) {
  const s = ctx!.createBufferSource(); s.buffer = noiseBuf; s.playbackRate.value = 0.8 + Math.random() * 0.4;
  const f = ctx!.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx!.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  s.connect(f).connect(g).connect(dest); s.start(t, Math.random() * 0.3); s.stop(t + dur + 0.02);
}
function tone(dest: AudioNode, t: number, f0: number, f1: number, dur: number, vol: number, type: OscillatorType = 'sine') {
  const o = ctx!.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx!.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  o.connect(g).connect(dest); o.start(t); o.stop(t + dur + 0.02);
}

/** Foam launcher shot: pneumatic punch + gas hiss (no gunpowder crack). dist in meters (0 = own gun), pan -1..1 */
/** Foam launcher shot: heavy pneumatic cannon. A saturated sub kick and chest thump, the valve slam, gas blast,
 *  then the mechanical cycle (bolt clack + short servo) and the shot ringing off the arena. dist m (0 = own), pan -1..1 */
export function sfxShot(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime;
  const near = Math.max(0, 1 - dist / 60), vol = dist === 0 ? 1.25 : 0.15 + 0.5 * near, rev = dist === 0 ? 0.12 : 0.12 + 0.25 * (1 - near);
  const o = out(pan * 0.8, rev);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900 + 8000 * near * near; lp.connect(o);
  const h = heavy(pan * 0.6); const hl = ctx.createBiquadFilter(); hl.type = 'lowpass'; hl.frequency.value = 400 + 1400 * near; hl.connect(h);
  tone(hl, t, 120, 36, 0.2, 0.95 * vol);                     // sub kick (saturated)
  tone(lp, t, 210, 70, 0.11, 0.7 * vol);                     // chest thump
  noise(lp, t, 0.03, 0.8 * vol, 'bandpass', 2300, 1.1);      // valve slam
  noise(lp, t + 0.006, 0.18, 0.4 * vol, 'highpass', 3600);   // gas blast
  noise(lp, t + 0.02, 0.32, 0.1 * vol, 'lowpass', 700);      // tail
  if (dist === 0) { clang(o, t + 0.055, 1250, 0.05, 0.07); noise(o, t + 0.055, 0.02, 0.22, 'bandpass', 3800, 4); servo(o, t + 0.07, 520, 760, 0.07, 0.02); } // cycling action
}
/** foam round smacking into a robot: wet heavy slap on armour. More stacks = denser, heavier hit (felt, not a note).
 *  Headshot: the round cracks against the helmet plate. */
export function sfxFoamHit(stacks: number, head: boolean, pan = 0, vol = 1) {
  if (!ctx) return; const t = ctx.currentTime; const o = out(pan, 0.12), h = heavy(pan); const k = Math.max(1, Math.min(5, stacks));
  noise(o, t, 0.07, 0.5 * vol, 'bandpass', 800, 1.2); tone(h, t, 150, 55, 0.1, (0.3 + 0.06 * k) * vol); // wet slap + body
  clang(o, t + 0.003, 230 + 20 * k, 0.12, 0.05 * vol);                                                   // armour under the foam
  noise(o, t + 0.02, 0.05 + 0.02 * k, (0.08 + 0.03 * k) * vol, 'lowpass', 500 + 120 * k);               // foam expanding (grows with stacks)
  if (head) { noise(o, t, 0.03, 0.6 * vol, 'highpass', 3000); clang(o, t, 1050, 0.22, 0.16 * vol); tone(h, t, 110, 45, 0.14, 0.4 * vol); }
}
/** foam setting: crackle and a rising creak over ~1s (positioned) */
export function sfxHarden(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime, o = out(pan); const v = dist === 0 ? 1 : Math.max(0.12, 1 - dist / 40);
  tone(o, t, 140, 420, 0.95, 0.16 * v, 'sawtooth');
  for (let i = 0; i < 14; i++) noise(o, t + i * 0.065 + Math.random() * 0.03, 0.03, (0.18 + i * 0.02) * v, 'highpass', 2500 + Math.random() * 3000);
  tone(o, t + 0.98, 90, 60, 0.18, 0.5 * v); noise(o, t + 0.98, 0.12, 0.4 * v, 'lowpass', 600); // set: heavy clunk
}
/** I can break out now: restraint latch releases (clack + pressure bleed) */
export function sfxBreakReady() { if (!ctx) return; const t = ctx.currentTime, o = out(0, 0.1); relay(o, t, 0.5, 2200); hiss(o, t + 0.03, 0.3, 0.12, 3500); servo(o, t + 0.05, 300, 480, 0.18, 0.03); }
/** breaking out of set foam: crunchy shatter (positioned) */
export function sfxBreak(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime, o = out(pan); const v = dist === 0 ? 1 : Math.max(0.1, 1 - dist / 40);
  noise(o, t, 0.08, 0.8 * v, 'highpass', 2000); noise(o, t, 0.3, 0.5 * v, 'bandpass', 900, 0.8);
  for (let i = 0; i < 6; i++) noise(o, t + 0.05 + i * 0.04 + Math.random() * 0.03, 0.04, 0.3 * v, 'bandpass', 1500 + Math.random() * 3000, 3);
  tone(o, t, 160, 70, 0.15, 0.5 * v);
}
/** hardened robot detonates (positioned). confirm = I did it: add a bright confirm chime */
/** hardened robot detonates (positioned): saturated sub boom, crack, roar, then armour plates raining down. confirm = I did it */
export function sfxExplode(dist = 0, pan = 0, confirm = false) {
  if (!ctx) return; const t = ctx.currentTime + Math.min(0.15, dist / 340), v = dist === 0 ? 1 : Math.max(0.15, 1 - dist / 70);
  const o = out(pan * 0.7, 0.35 + 0.3 * (1 - v)), h = heavy(pan * 0.5, 0.2);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 600 + 5000 * v * v; lp.connect(o);
  noise(lp, t, 0.06, 1.0 * v, 'highpass', 1800);      // crack
  tone(h, t, 80, 22, 0.9, 1.0 * v);                    // sub boom
  tone(lp, t, 140, 45, 0.35, 0.6 * v);                 // body
  noise(lp, t, 1.0, 0.8 * v, 'lowpass', 450);          // roar
  clang(lp, t + 0.01, 95, 0.6, 0.2 * v);               // the chassis tears
  for (let i = 0; i < 4; i++) clang(lp, t + 0.18 + i * 0.12 + Math.random() * 0.08, 500 + Math.random() * 1300, 0.18, 0.07 * v); // plates landing
  noise(lp, t + 0.12, 0.7, 0.22 * v, 'bandpass', 2500, 2); // debris rattle
  if (confirm) { const c = out(0); relay(c, t + 0.06, 0.45, 1500); tone(heavy(0), t + 0.06, 90, 50, 0.12, 0.35); } // kill confirm: a dry relay thunk, no chime
}
/** immobilized: low warning throb (danger: one more hit detonates you), a muffled alarm, not a beep */
export function sfxLockedPulse() { if (!ctx) return; const t = ctx.currentTime, o = out(0), h = heavy(0); tone(h, t, 70, 55, 0.25, 0.45); const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700; lp.connect(o); tone(lp, t, 310, 290, 0.16, 0.05, 'sawtooth'); }
/** my robot destroyed: explosion, then the remote link drops (radio static bursts + carrier noise collapsing) */
export function sfxSignalLost() {
  if (!ctx) return; sfxExplode(0, 0); const t = ctx.currentTime + 0.25, o = out(0);
  for (let i = 0; i < 5; i++) noise(o, t + i * 0.11, 0.07 + Math.random() * 0.05, 0.25, 'bandpass', 1800 + Math.random() * 2500, 0.6);
  noise(o, t + 0.6, 1.0, 0.18, 'highpass', 3000);
  const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 4; f.frequency.setValueAtTime(1600, t); f.frequency.exponentialRampToValueAtTime(150, t + 1.2);
  const g = ctx.createGain(); g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.0008, t + 1.3); s.connect(f).connect(g).connect(o); s.start(t); s.stop(t + 1.35);
}
export function sfxHit(head: boolean) {
  if (!ctx) return; const t = ctx.currentTime; const o = out(0, 0.08);
  tone(heavy(0), t, 180, 65, 0.09, 0.4); noise(o, t, 0.05, 0.35, 'bandpass', 1500, 1.4); // impact
  if (head) clang(o, t, 1050, 0.2, 0.15); else relay(o, t + 0.01, 0.3, 2000);           // helmet crack / hit-confirm tick
}
export function sfxKill() {
  if (!ctx) return; const t = ctx.currentTime; const o = out(0, 0.1);
  relay(o, t, 0.45, 1400); tone(heavy(0), t, 100, 45, 0.18, 0.4); relay(o, t + 0.09, 0.35, 2100); // double relay: target down
}
export function sfxHurt() {
  if (!ctx) return; const t = ctx.currentTime; const o = out(0, 0.1), h = heavy(0);
  tone(h, t, 120, 55, 0.2, 0.55); noise(o, t, 0.1, 0.3, 'lowpass', 500); clang(o, t, 260, 0.25, 0.1);
}
/** one heavy robot footfall: saturated sub stomp, foot contact, armour clank and a servo settling. side alternates */
function stomp(t: number, pan: number, k: number, far: number) {
  // Solid machine footfall, no drum: a very short damped thud (no long sub, no low ringing plate), a hard metal contact
  // tick, then the leg's actuators articulating (servo glide, gear train, hydraulic push).
  const o = out(pan, 0.04 + 0.15 * far);
  const lp = ctx!.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 7000 - 5500 * far; lp.connect(o);
  noise(lp, t, 0.035, 0.45 * k, 'lowpass', 1300);                                   // foot plate meets the floor (tight)
  tone(heavy(pan), t, 95, 60, 0.05, 0.22 * k);                                      // short weight, damped fast
  noise(lp, t + 0.002, 0.018, 0.3 * k, 'bandpass', 3200 + Math.random() * 1500, 4);   // hard metal contact tick
  gearWhine(lp, t + 0.03, 0.06 * k);
  plateClack(lp, t + 0.01, 0.55 * k, pan, 0.9 + Math.random() * 0.2);                     // leg armour clacks home with the weight
  if (Math.random() < 0.6) plateClack(lp, t + 0.2, 0.3 * k, pan, 0.75);                    // torso plates shift mid-stride (deol-keok)                                                    // "jiing": the knee/hip gear drive lifts the leg
  if (Math.random() < 0.3) hiss(lp, t + 0.06, 0.1, 0.02 * k, 4200);                    // now and then a hydraulic bleed
}
let stepSide = 1;
export function sfxStep(k = 1) {
  if (!ctx) return; stepSide = -stepSide; stomp(ctx.currentTime, stepSide * 0.12, 0.45 * k, 0); // under the shots: heard and felt, never masking
}
/** reload: canister unlocks (servo + clack), slides out, new one slams in and the breech locks with a pressurised hiss */
export function sfxReload() {
  if (!ctx) return; const t = ctx.currentTime; const o = out(0.2, 0.06), h = heavy(0.2);
  servo(o, t, 400, 620, 0.16, 0.025); noise(o, t, 0.04, 0.3, 'bandpass', 2500, 3); clang(o, t + 0.02, 900, 0.08, 0.06);
  noise(o, t + 0.5, 0.12, 0.2, 'bandpass', 1200, 1.5); clang(o, t + 0.55, 420, 0.14, 0.08);
  servo(o, t + 1.15, 620, 380, 0.18, 0.025); tone(h, t + 1.35, 140, 60, 0.12, 0.18); clang(o, t + 1.35, 640, 0.18, 0.06); noise(o, t + 1.35, 0.06, 0.3, 'bandpass', 3000, 3); hiss(o, t + 1.4, 0.25, 0.05);
}
export function sfxEmpty() {
  if (!ctx) return; noise(out(0.2), ctx.currentTime, 0.03, 0.3, 'bandpass', 3500, 4);
}

/** Headshot kill: heavy punch + crack + bell, and a short, punchy male announcer "헤드샷!".
 * Uses the browser's speech voices: a Korean male voice if the device has one, otherwise an English male
 * voice ("Headshot!"), otherwise the Korean voice pitched down. Chosen once, when voices are loaded. */
const KO_MALE = /injoon|hyunsu|minsu|jinho|bong|gookmin|male|남성|남자/i;
const EN_MALE = /uk english male|david|guy|mark|daniel|alex|fred|ryan|eric|christopher|andrew|brian|roger|thomas|aaron|arthur|gordon|male/i;
let voicePick: { v: SpeechSynthesisVoice | null; text: string; lang: string; pitch: number; rate: number } | null = null;
export function pickVoice() {
  const ss = window.speechSynthesis; if (!ss) return null; const vs = ss.getVoices(); if (!vs.length) return { v: null, text: '헤드샷!', lang: 'ko-KR', pitch: 0.2, rate: 1.3 }; // voices not loaded yet
  const notFemale = (v: SpeechSynthesisVoice) => !/female|여성|heami|sunhi|yuna|sora|seoyeon|jiyoung|zira|susan|samantha|victoria|karen|hazel|libby|sonia|aria|jenny/i.test(v.name);
  const ko = vs.filter(v => /^ko/i.test(v.lang));
  const koM = ko.find(v => KO_MALE.test(v.name) && notFemale(v));
  if (koM) return { v: koM, text: '헤드샷!', lang: koM.lang, pitch: 0.75, rate: 1.35 };
  const en = vs.filter(v => /^en/i.test(v.lang));
  // best-sounding male voices first (natural/online ones), then any male English voice
  let enM: SpeechSynthesisVoice | undefined;
  for (const n of ['guy', 'andrew', 'christopher', 'brian', 'eric', 'uk english male', 'daniel', 'david', 'mark', 'alex', 'aaron', 'arthur', 'fred']) { enM = en.find(v => v.name.toLowerCase().includes(n) && notFemale(v)); if (enM) break; }
  enM ??= en.find(v => EN_MALE.test(v.name) && notFemale(v));
  if (enM) return { v: enM, text: 'Headshot!', lang: enM.lang, pitch: 0.55, rate: 1.25 };
  return { v: ko[0] ?? null, text: '헤드샷!', lang: 'ko-KR', pitch: 0.2, rate: 1.3 }; // female/unknown voice pitched way down
}
try { window.speechSynthesis?.addEventListener?.('voiceschanged', () => { voicePick = pickVoice(); }); } catch { /* ignore */ }
export function headshotVoiceName() { voicePick ??= pickVoice(); return voicePick ? `${voicePick.v?.name ?? 'default'} (${voicePick.text})` : 'none'; }
export function sfxHeadshotKill() {
  if (ctx) {
    const t = ctx.currentTime; const o = out(0);
    tone(o, t, 110, 38, 0.32, 0.9); noise(o, t, 0.05, 0.7, 'highpass', 2500); noise(o, t, 0.14, 0.6, 'lowpass', 700); // punch + crack
    clang(o, t + 0.01, 980, 0.45, 0.14); relay(o, t + 0.12, 0.35, 1600); // helmet plate rings, confirm thunk
  }
  if (!vol.voice) return;
  if (ctx && voiceBuf && voiceBus) { const src = ctx.createBufferSource(); src.buffer = voiceBuf; src.connect(voiceBus); src.start(); return; } // now: the voice is part of the hit, not after it
  try {
    const ss = window.speechSynthesis; if (!ss || vol.master <= 0) return;
    voicePick ??= pickVoice(); if (!voicePick) return;
    ss.cancel();
    const u = new SpeechSynthesisUtterance(voicePick.text); u.lang = voicePick.lang; if (voicePick.v) u.voice = voicePick.v;
    u.rate = voicePick.rate; u.pitch = voicePick.pitch; u.volume = Math.min(1, vol.master * 1.25); ss.speak(u);
  } catch { /* no speech support: sound effect only */ }
}

/** own death: heavy hit, then the frame powers down (reactor whine falling, servos going slack, electrical crackle) */
export function sfxDeath() {
  if (!ctx) return; const t = ctx.currentTime; const o = out(0, 0.25), h = heavy(0, 0.2);
  noise(o, t, 0.25, 0.6, 'lowpass', 400); tone(h, t, 70, 28, 0.7, 0.8); clang(o, t, 120, 0.6, 0.18);
  tone(o, t + 0.05, 220, 45, 1.6, 0.22, 'sawtooth'); servo(o, t + 0.2, 500, 90, 1.2, 0.05);
  for (let i = 0; i < 6; i++) noise(o, t + 0.4 + i * 0.17 + Math.random() * 0.08, 0.03, 0.15, 'highpass', 3500 + Math.random() * 3000);
}
// ---- interaction sounds ----
// ---- interaction sounds ----
/** jump: hydraulic legs fire (servo surge + pressure release) */
export function sfxJump() { if (!ctx) return; const t = ctx.currentTime, o = out(0, 0.08), h = heavy(0); servo(o, t, 180, 520, 0.16, 0.03); hiss(o, t + 0.02, 0.18, 0.07, 3000); tone(h, t, 110, 60, 0.1, 0.2); noise(o, t, 0.05, 0.15, 'bandpass', 700, 1.4); }
/** landing: tons of robot coming down. hard 0..1 */
export function sfxLand(hard: number) {
  if (!ctx) return; const t = ctx.currentTime, k = 0.55 + 0.75 * Math.min(1, hard), o = out(0, 0.15 + 0.2 * hard), h = heavy(0, 0.1);
  tone(h, t, 70, 26, 0.32, 0.75 * k); noise(o, t, 0.14, 0.5 * k, 'lowpass', 600);
  clang(o, t + 0.005, 110, 0.35, 0.16 * k); clang(o, t + 0.02, 190, 0.22, 0.08 * k);
  hiss(o, t + 0.06, 0.32, 0.08 * k, 2800); servo(o, t + 0.08, 340, 200, 0.22, 0.035 * k);
}
export function sfxScope(on: boolean) { if (!ctx) return; const t = ctx.currentTime, o = out(0.15); servo(o, t, on ? 700 : 900, on ? 1000 : 600, 0.08, 0.02); relay(o, t + 0.06, 0.18, on ? 3200 : 2400); }
/** menu / button sounds: armoured switch gear (toggle clacks, a hatch servo for menus), no tones */
export function sfxUi(kind: 'click' | 'hover' | 'open' | 'close' = 'click') {
  if (!ctx) return; const t = ctx.currentTime, o = out(0);
  if (kind === 'hover') noise(o, t, 0.012, 0.08, 'bandpass', 4200, 4);
  else if (kind === 'open') { servo(o, t, 260, 420, 0.14, 0.03); relay(o, t + 0.12, 0.3, 1700); hiss(o, t + 0.13, 0.15, 0.05); }
  else if (kind === 'close') { servo(o, t, 420, 260, 0.12, 0.03); relay(o, t + 0.1, 0.3, 1400); }
  else relay(o, t, 0.32, 2300);
}
export function sfxRespawn() { if (!ctx) return; const t = ctx.currentTime, o = out(0, 0.15); tone(heavy(0), t, 40, 70, 0.5, 0.2); servo(o, t, 120, 380, 0.45, 0.04); hiss(o, t + 0.3, 0.3, 0.08, 3000); relay(o, t + 0.42, 0.35, 1600); }
export function sfxReloadDone() { if (!ctx) return; const t = ctx.currentTime, o = out(0.2, 0.05); relay(o, t, 0.45, 2600); clang(o, t + 0.01, 700, 0.1, 0.05); }
/** bullet hitting a surface (own shots) */
/** shot hitting a surface (own shots): a dull slap, or a ringing ping off steel */
export function sfxImpact(dist: number, metal = false) {
  if (!ctx) return; const t = ctx.currentTime + Math.min(0.2, dist / 340), o = out(0, 0.25); const v = 0.25 * Math.max(0.15, 1 - dist / 60);
  noise(o, t, 0.06, v, 'bandpass', metal ? 3500 : 1100, metal ? 6 : 1.3);
  if (metal) clang(o, t, 1500 + Math.random() * 900, 0.2, v * 0.35); else tone(o, t, 160, 70, 0.07, v * 0.6);
}
/** enemy bullet passing close by */
export function sfxWhiz(pan: number) {
  if (!ctx) return; const t = ctx.currentTime, o = out(pan);
  const s = ctx.createBufferSource(); s.buffer = noiseBuf; const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 6;
  f.frequency.setValueAtTime(5000, t); f.frequency.exponentialRampToValueAtTime(1400, t + 0.16);
  const g = ctx.createGain(); g.gain.setValueAtTime(0.0008, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.17);
  s.connect(f).connect(g).connect(o); s.start(t); s.stop(t + 0.2);
}
/** low-integrity warning: a slow hydraulic pressure throb (robots have no heartbeat) */
export function sfxHeartbeat() { if (!ctx) return; const t = ctx.currentTime, h = heavy(0); tone(h, t, 62, 44, 0.14, 0.32); tone(h, t + 0.19, 58, 42, 0.12, 0.22); hiss(out(0), t + 0.05, 0.12, 0.03, 2500); }
/** kill streak: one heavy relay thunk per kill in the streak (max 5), no melody */
export function sfxStreak(n: number) { if (!ctx) return; const t = ctx.currentTime, o = out(0, 0.15); for (let i = 0; i < Math.min(5, n); i++) { relay(o, t + i * 0.085, 0.38, 1300 + i * 120); tone(heavy(0), t + i * 0.085, 95, 50, 0.1, 0.25); } }
/** round won: a rising low horn swell over a heavy impact */
export function sfxWin() { if (!ctx) return; const t = ctx.currentTime, o = out(0, 0.4); tone(heavy(0, 0.3), t, 70, 30, 0.8, 0.7); clang(o, t, 90, 1.0, 0.15); horn(o, t + 0.05, 73.4, 2.4, 0.18); }
/** round lost: the horn falls away and the power drains */
export function sfxLose() { if (!ctx) return; const t = ctx.currentTime, o = out(0, 0.4); horn(o, t, 65.4, 2.4, 0.17, true); servo(o, t + 0.2, 380, 70, 1.6, 0.04); }
export function sfxWhoosh() { if (!ctx) return; const t = ctx.currentTime, o = out(0); const s = ctx.createBufferSource(); s.buffer = noiseBuf; const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2; f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(3000, t + 0.4); const g = ctx.createGain(); g.gain.setValueAtTime(0.001, t); g.gain.exponentialRampToValueAtTime(0.45, t + 0.25); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5); s.connect(f).connect(g).connect(o); s.start(t); s.stop(t + 0.55); }
/** someone else's footstep, positioned */
/** someone else's footstep, positioned: the same heavy stomp, darker and quieter with distance (heard to 30 m) */
export function sfxStepAt(dist: number, pan: number) { if (!ctx || dist > 30) return; const f = dist / 30; stomp(ctx.currentTime, pan, (1 - f) * 0.5, f); }
export function sfxCountdown(final: boolean) { if (!ctx) return; const t = ctx.currentTime, o = out(0, 0.25); if (final) { tone(heavy(0, 0.3), t, 80, 35, 0.5, 0.7); clang(o, t, 110, 0.6, 0.15); horn(o, t, 98, 0.9, 0.14); } else { relay(o, t, 0.4, 1200); tone(heavy(0), t, 90, 60, 0.08, 0.3); } }
/** recovered a wreck: parts clatter in, clamp lock thunk, pressure seal (positioned for others) */
export function sfxPickup(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime, o = out(pan, 0.15); const v = dist === 0 ? 1 : Math.max(0.1, 1 - dist / 35);
  for (let i = 0; i < 4; i++) noise(o, t + i * 0.045 + Math.random() * 0.02, 0.02, 0.3 * v, 'bandpass', 1500 + Math.random() * 2500, 4);
  relay(o, t + 0.2, 0.4 * v, 1500); tone(heavy(pan), t + 0.2, 120, 55, 0.14, 0.4 * v); hiss(o, t + 0.24, 0.2, 0.06 * v);
}
/** grenade throw: pin and spoon clack + whoosh */
export function sfxThrow() { if (!ctx) return; const t = ctx.currentTime, o = out(0.1); relay(o, t, 0.25, 3000); clang(o, t + 0.02, 1700, 0.06, 0.04); noise(o, t + 0.05, 0.22, 0.3, 'bandpass', 900, 1.2); }
/** grenade burst: wet foam blast (a fat whump + hiss), not a fireball */
export function sfxNadeBurst(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime + Math.min(0.15, dist / 340), o = out(pan * 0.7); const v = dist === 0 ? 1 : Math.max(0.12, 1 - dist / 60);
  tone(heavy(pan * 0.5, 0.25), t, 120, 35, 0.45, 0.9 * v); noise(o, t, 0.5, 0.6 * v, 'lowpass', 900); noise(o, t + 0.05, 0.8, 0.3 * v, 'bandpass', 3200, 0.8); hiss(o, t + 0.08, 0.6, 0.12 * v, 2500);
}
/** drone slams into a robot: impact clang + short blast */
export function sfxRam(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime, o = out(pan * 0.7); const v = dist === 0 ? 1 : Math.max(0.15, 1 - dist / 60);
  clang(o, t, 200, 0.4, 0.25 * v); noise(o, t, 0.08, 0.6 * v, 'highpass', 2500); sfxExplode(dist, pan);
}
/** drone shot down: rotors wind down */
export function sfxDroneDown(dist = 0, pan = 0) { if (!ctx) return; const t = ctx.currentTime, o = out(pan * 0.7); const v = dist === 0 ? 1 : Math.max(0.15, 1 - dist / 50); tone(o, t, 420, 60, 0.9, 0.25 * v, 'sawtooth'); noise(o, t, 0.15, 0.3 * v, 'bandpass', 1800, 1.5); }
/** my drone launches */
export function sfxDroneLaunch() { if (!ctx) return; const t = ctx.currentTime, o = out(0); tone(o, t, 180, 520, 0.6, 0.2, 'sawtooth'); noise(o, t, 0.6, 0.15, 'bandpass', 1400, 2); }
/** continuous rotor buzz: level 0..1 (nearest drone / my own drone), pitch rises with speed */
let hum: { o1: OscillatorNode; o2: OscillatorNode; g: GainNode; p: StereoPannerNode } | null = null;
export function droneHum(level: number, pan: number, speed: number) {
  if (!ctx) return;
  if (!hum) {
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(), p = ctx.createStereoPanner(), f = ctx.createBiquadFilter();
    o1.type = 'sawtooth'; o2.type = 'square'; f.type = 'lowpass'; f.frequency.value = 1400; g.gain.value = 0;
    o1.connect(f); o2.connect(f); f.connect(g).connect(p).connect(sfxBus!); o1.start(); o2.start(); hum = { o1, o2, g, p };
  }
  const t = ctx.currentTime;
  hum.g.gain.setTargetAtTime(Math.max(0, Math.min(1, level)) * 0.07, t, 0.08);
  hum.p.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), t, 0.05);
  const f = 150 + Math.min(1, speed / 11) * 90; hum.o1.frequency.setTargetAtTime(f, t, 0.1); hum.o2.frequency.setTargetAtTime(f * 1.51, t, 0.1);
}

// ---- my robot turning in place / aiming the hull: a tonal servo whine ("eeing") that rises with turn speed ----
// (no noise layer: a continuous noise whirr read as a cooling fan). Walking itself is carried by the per-step gear whine.
let drv: { s1: OscillatorNode; s2: OscillatorNode; bp: BiquadFilterNode; g: GainNode } | null = null;
/** armour shifting when the hull starts to turn (or stops): one heavy plate clack */
export function sfxArmorShift(v = 1) { if (!ctx) return; plateClack(out(0, 0.06), ctx.currentTime, 0.35 * v, 0, 0.8); }
export function driveHum(level: number, speed01: number) {
  if (!ctx) return;
  if (!drv) {
    const c = ctx, s1 = c.createOscillator(), s2 = c.createOscillator(), bp = c.createBiquadFilter(), g = c.createGain();
    s1.type = 'sawtooth'; s2.type = 'square'; bp.type = 'bandpass'; bp.Q.value = 5; bp.frequency.value = 1400; g.gain.value = 0;
    s1.connect(bp); s2.connect(bp); bp.connect(g).connect(sfxBus!); s1.start(); s2.start(); drv = { s1, s2, bp, g };
  }
  const t = ctx.currentTime, l = Math.max(0, Math.min(1, level)), sp = Math.max(0, Math.min(1, speed01));
  drv.g.gain.setTargetAtTime(l * 0.03, t, 0.05);
  const f = 240 + 260 * sp; drv.s1.frequency.setTargetAtTime(f, t, 0.08); drv.s2.frequency.setTargetAtTime(f * 2.01, t, 0.08);
  drv.bp.frequency.setTargetAtTime(1100 + 900 * sp, t, 0.08);
}

// ---- drop-in deployment (carrier bay assembly, hatch, fall, touchdown) ----
// ---- drop-in deployment (carrier bay assembly, hatch, fall, touchdown) ----
export function sfxDeploy(c: 'clank' | 'power' | 'hatch' | 'drop' | 'retro' | 'spin' | 'land' | 'weld' | 'lights' | 'count' | 'check') {
  if (!ctx) return; const t = ctx.currentTime, o = out(0, 0.25);
  switch (c) {
    case 'clank': { servo(o, t, 180, 260, 0.08, 0.025); clamp(o, t + 0.05, 1); break; } // part seated by a hydraulic arm and torqued down
    case 'power': servo(o, t, 120, 520, 0.35, 0.05); hiss(o, t + 0.1, 0.25, 0.05, 4000); tone(heavy(0), t, 45, 60, 0.5, 0.35); break;
    case 'hatch': relay(o, t, 0.35, 1600); relay(o, t + 0.1, 0.3, 1200); hiss(o, t, 0.5, 0.2, 2500); servo(o, t + 0.05, 160, 110, 0.5, 0.04); noise(o, t + 0.5, 0.06, 0.4, 'lowpass', 900); tone(heavy(0), t + 0.5, 80, 45, 0.1, 0.4); break;
    case 'drop': noise(o, t, 0.95, 0.4, 'bandpass', 700, 0.6); noise(o, t + 0.1, 0.8, 0.25, 'lowpass', 300); tone(heavy(0), t, 55, 40, 0.9, 0.25); break;
    case 'retro': noise(o, t, 0.25, 0.5, 'lowpass', 900); tone(heavy(0), t, 90, 45, 0.25, 0.5, 'sawtooth'); hiss(o, t, 0.22, 0.15, 2000); break;
    case 'weld': { const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 1; bp.connect(o); tone(bp, t, 100, 98, 0.3, 0.06, 'sawtooth'); noise(o, t, 0.3, 0.18, 'highpass', 4200); for (let i = 0; i < 6; i++) noise(o, t + Math.random() * 0.28, 0.01, 0.22, 'highpass', 5000); clamp(o, t + 0.3, 0.6); break; } // arc weld buzz + spatter, then clamped
    case 'lights': { for (let i = 0; i < 4; i++) { relay(o, t + i * 0.11, 0.35, 900); tone(heavy(0), t + i * 0.11, 70, 50, 0.06, 0.25); } const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 300; lp.connect(o); tone(lp, t + 0.3, 50, 50, 0.9, 0.12, 'sawtooth'); break; } // bay breakers thrown, mains hum
    case 'count': relay(o, t, 0.4, 1300); tone(heavy(0), t, 90, 60, 0.08, 0.25); break;
    case 'check': servo(o, t, 300, 600, 0.12, 0.03); relay(o, t + 0.12, 0.3, 2400); break;
    case 'spin': servo(o, t, 140, 520, 0.4, 0.06); for (let i = 0; i < 5; i++) noise(o, t + i * 0.07, 0.025, 0.15, 'bandpass', 2400 + i * 300, 5); break;
    case 'land': { // touchdown: a massive saturated impact, the frame ringing, dust, pistons absorbing the load
      const h = heavy(0, 0.3), b = out(0, 0.45);
      tone(h, t, 64, 20, 0.75, 1.0); tone(b, t, 130, 40, 0.3, 0.55); noise(b, t, 0.5, 0.8, 'lowpass', 420);
      clang(b, t + 0.004, 82, 0.3, 0.18); noise(b, t + 0.01, 0.08, 0.5, 'bandpass', 1100, 1.5); noise(b, t + 0.02, 0.18, 0.3, 'bandpass', 1800, 2);
      for (let i = 0; i < 5; i++) noise(b, t + 0.1 + i * 0.07 + Math.random() * 0.05, 0.05, 0.12, 'bandpass', 1500 + Math.random() * 2500, 3);
      hiss(b, t + 0.15, 0.6, 0.14, 2600); servo(b, t + 0.25, 380, 190, 0.45, 0.045);
      break; }
  }
}
/** robot assembly on a wreck: servo whine rising over 2s with welding crackle */
/** robot assembly on a wreck: a transformation run of servos rising and falling, plates locking in, welding crackle (2 s) */
export function sfxBuild(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime, o = out(pan * 0.7, 0.2), v = dist === 0 ? 1 : Math.max(0.1, 1 - dist / 40);
  for (let i = 0; i < 6; i++) { const at = t + i * 0.3 + Math.random() * 0.05, up = i % 2 === 0;
    servo(o, at, up ? 140 + i * 20 : 320, up ? 300 + i * 25 : 160, 0.18, 0.045 * v); clamp(o, at + 0.16, 0.75 * v, pan); }
  for (let i = 0; i < 6; i++) noise(o, t + i * 0.3 + Math.random() * 0.1, 0.04, 0.1 * v, 'highpass', 4000 + Math.random() * 2000);
}
/** assembly done: power-up chime + clunk */
/** assembly done: last plate slams shut, pressure release, power-up chime */
export function sfxBuilt(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime, o = out(pan * 0.7, 0.25), v = dist === 0 ? 1 : Math.max(0.1, 1 - dist / 40);
  tone(heavy(pan * 0.5), t, 90, 40, 0.2, 0.65 * v); noise(o, t, 0.08, 0.5 * v, 'lowpass', 800); clamp(o, t + 0.02, 0.8 * v, pan); hiss(o, t + 0.2, 0.35, 0.1 * v, 2600);
  servo(o, t + 0.1, 150, 460, 0.35, 0.04 * v); relay(o, t + 0.42, 0.35 * v, 1600);
}
/** drone target lock: seeker servo snaps on with two dry ticks; unlock: one slack tick */
export function sfxLock(on: boolean) { if (!ctx) return; const t = ctx.currentTime, o = out(0); if (on) { servo(o, t, 600, 1100, 0.07, 0.025); relay(o, t + 0.06, 0.3, 3200); relay(o, t + 0.12, 0.3, 3600); } else relay(o, t, 0.25, 1500); }
/** my wreck recovery (+1 spare): parts clatter in, the clamps lock with a deep thump, the new frame powers up */
export function sfxSpareUp() {
  if (!ctx) return; const t = ctx.currentTime, o = out(0, 0.2);
  for (let i = 0; i < 6; i++) noise(o, t + i * 0.035, 0.02, 0.3, 'bandpass', 1500 + Math.random() * 2500, 4);
  tone(heavy(0), t + 0.22, 110, 45, 0.18, 0.7); clamp(o, t + 0.22, 1);
  servo(o, t + 0.3, 160, 520, 0.4, 0.045); hiss(o, t + 0.55, 0.3, 0.08, 3000);
}
