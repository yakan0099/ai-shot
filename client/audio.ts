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
/** foam splat on a robot. stacks 1..5: the confirm note climbs with every stack so you can hear the count */
export function sfxFoamHit(stacks: number, head: boolean, pan = 0, vol = 1) {
  if (!ctx) return; const t = ctx.currentTime; const o = out(pan);
  noise(o, t, 0.07, 0.5 * vol, 'bandpass', 900, 1.4); tone(o, t, 260, 90, 0.08, 0.4 * vol); // wet splat
  const f = [520, 620, 740, 880, 1050][Math.max(0, Math.min(4, stacks - 1))];
  tone(o, t + 0.01, f, f * 1.5, 0.1, 0.22 * vol, 'triangle');      // swelling "bloop"
  if (head) { tone(o, t, 1900, 1800, 0.14, 0.3 * vol, 'triangle'); tone(o, t + 0.05, 2700, 2600, 0.2, 0.22 * vol, 'sine'); }
}
/** foam setting: crackle and a rising creak over ~1s (positioned) */
export function sfxHarden(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime, o = out(pan); const v = dist === 0 ? 1 : Math.max(0.12, 1 - dist / 40);
  tone(o, t, 140, 420, 0.95, 0.16 * v, 'sawtooth');
  for (let i = 0; i < 14; i++) noise(o, t + i * 0.065 + Math.random() * 0.03, 0.03, (0.18 + i * 0.02) * v, 'highpass', 2500 + Math.random() * 3000);
  tone(o, t + 0.98, 90, 60, 0.18, 0.5 * v); noise(o, t + 0.98, 0.12, 0.4 * v, 'lowpass', 600); // set: heavy clunk
}
/** I can break out now: bright ping */
export function sfxBreakReady() { if (!ctx) return; const t = ctx.currentTime, o = out(0); tone(o, t, 1320, 1320, 0.18, 0.2, 'triangle'); tone(o, t + 0.1, 1760, 1760, 0.3, 0.18, 'triangle'); }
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
  if (confirm) { const c = out(0); tone(c, t + 0.05, 880, 880, 0.1, 0.18, 'triangle'); tone(c, t + 0.13, 1320, 1320, 0.25, 0.18, 'triangle'); }
}
/** immobilized: low warning drone pulse (danger: one more hit detonates you) */
export function sfxLockedPulse() { if (!ctx) return; const t = ctx.currentTime, o = out(0); tone(o, t, 70, 55, 0.25, 0.45); tone(o, t, 620, 600, 0.08, 0.05, 'square'); }
/** my robot destroyed: explosion, then the remote link drops (static + falling tone) */
export function sfxSignalLost() {
  if (!ctx) return; sfxExplode(0, 0); const t = ctx.currentTime + 0.25, o = out(0);
  for (let i = 0; i < 5; i++) noise(o, t + i * 0.11, 0.07 + Math.random() * 0.05, 0.25, 'bandpass', 1800 + Math.random() * 2500, 0.6);
  noise(o, t + 0.6, 1.0, 0.18, 'highpass', 3000);
  tone(o, t + 0.1, 900, 120, 1.2, 0.12, 'sine');
}
export function sfxHit(head: boolean) {
  if (!ctx) return; const t = ctx.currentTime; const o = out(0);
  // impact "thwack" + confirm tick
  tone(o, t, 220, 70, 0.09, 0.45); noise(o, t, 0.06, 0.35, 'bandpass', 1600, 1.5);
  if (head) { tone(o, t, 1900, 1800, 0.14, 0.3, 'triangle'); tone(o, t + 0.05, 2700, 2600, 0.2, 0.22, 'sine'); }
  else tone(o, t + 0.01, 1250, 1100, 0.07, 0.28, 'triangle');
}
export function sfxKill() {
  if (!ctx) return; const t = ctx.currentTime; const o = out(0);
  tone(o, t, 660, 660, 0.09, 0.2, 'triangle'); tone(o, t + 0.08, 990, 990, 0.16, 0.2, 'triangle');
}
export function sfxHurt() {
  if (!ctx) return; const t = ctx.currentTime; const o = out(0, 0.1), h = heavy(0);
  tone(h, t, 120, 55, 0.2, 0.55); noise(o, t, 0.1, 0.3, 'lowpass', 500); clang(o, t, 260, 0.25, 0.1);
}
/** one heavy robot footfall: saturated sub stomp, foot contact, armour clank and a servo settling. side alternates */
function stomp(t: number, pan: number, k: number, far: number) {
  const o = out(pan, 0.08 + 0.2 * far), h = heavy(pan);
  const lp = ctx!.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6000 - 4800 * far; lp.connect(o);
  tone(h, t, 78, 36, 0.17, 0.5 * k);                                  // weight
  noise(lp, t, 0.05, 0.32 * k, 'lowpass', 900);                       // foot plate on the floor
  clang(lp, t + 0.004, 150 + Math.random() * 40, 0.16, 0.1 * k);      // armour rattles on impact
  noise(lp, t + 0.01, 0.03, 0.12 * k, 'bandpass', 2600 + Math.random() * 1200, 5); // joint tick
  servo(lp, t + 0.035, 300 + Math.random() * 60, 230, 0.11, 0.022 * k); // knee servo settles the load
  if (Math.random() < 0.3) hiss(lp, t + 0.05, 0.14, 0.04 * k);         // now and then a hydraulic bleed
}
let stepSide = 1;
export function sfxStep(k = 1) {
  if (!ctx) return; stepSide = -stepSide; stomp(ctx.currentTime, stepSide * 0.12, 0.3 * k, 0); // under the shots: heard and felt, never masking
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
    tone(o, t + 0.02, 1320, 1320, 0.55, 0.16, 'sine'); tone(o, t + 0.02, 1980, 1980, 0.4, 0.09, 'sine');
  }
  if (!vol.voice) return;
  if (ctx && voiceBuf && voiceBus) { const src = ctx.createBufferSource(); src.buffer = voiceBuf; src.connect(voiceBus); src.start(ctx.currentTime + 0.03); return; }
  try {
    const ss = window.speechSynthesis; if (!ss || vol.master <= 0) return;
    voicePick ??= pickVoice(); if (!voicePick) return;
    ss.cancel();
    const u = new SpeechSynthesisUtterance(voicePick.text); u.lang = voicePick.lang; if (voicePick.v) u.voice = voicePick.v;
    u.rate = voicePick.rate; u.pitch = voicePick.pitch; u.volume = Math.min(1, vol.master * 1.25); ss.speak(u);
  } catch { /* no speech support: sound effect only */ }
}

/** own death: heavy hit, falling drone and two slow heartbeats */
export function sfxDeath() {
  if (!ctx) return; const t = ctx.currentTime; const o = out(0);
  noise(o, t, 0.25, 0.6, 'lowpass', 400); tone(o, t, 70, 30, 0.6, 0.8);
  tone(o, t + 0.05, 220, 55, 1.6, 0.25, 'sawtooth');
  for (const k of [0.75, 1.45]) { tone(o, t + k, 60, 40, 0.12, 0.7); tone(o, t + k + 0.16, 55, 38, 0.12, 0.5); }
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
export function sfxScope(on: boolean) { if (!ctx) return; const t = ctx.currentTime, o = out(0.15); noise(o, t, 0.05, 0.25, 'bandpass', on ? 3200 : 2200, 4); tone(o, t, on ? 900 : 700, on ? 1300 : 500, 0.06, 0.05, 'triangle'); }
export function sfxUi(kind: 'click' | 'hover' | 'open' | 'close' = 'click') {
  if (!ctx) return; const t = ctx.currentTime, o = out(0);
  if (kind === 'hover') tone(o, t, 1500, 1500, 0.03, 0.04, 'sine');
  else if (kind === 'open') { tone(o, t, 500, 800, 0.1, 0.12, 'triangle'); tone(o, t + 0.06, 800, 1100, 0.1, 0.08, 'triangle'); }
  else if (kind === 'close') { tone(o, t, 900, 600, 0.1, 0.1, 'triangle'); }
  else { tone(o, t, 1100, 900, 0.05, 0.12, 'square'); noise(o, t, 0.02, 0.1, 'highpass', 4000); }
}
export function sfxRespawn() { if (!ctx) return; const t = ctx.currentTime, o = out(0); tone(o, t, 300, 600, 0.25, 0.12, 'sine'); tone(o, t + 0.08, 450, 900, 0.25, 0.1, 'sine'); noise(o, t, 0.3, 0.12, 'highpass', 3000); }
export function sfxReloadDone() { if (!ctx) return; const t = ctx.currentTime, o = out(0.2); noise(o, t, 0.05, 0.5, 'bandpass', 2600, 3); tone(o, t + 0.03, 1600, 1600, 0.05, 0.08, 'square'); }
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
export function sfxHeartbeat() { if (!ctx) return; const t = ctx.currentTime, o = out(0); tone(o, t, 65, 45, 0.11, 0.55); tone(o, t + 0.17, 60, 42, 0.11, 0.4); }
export function sfxStreak(n: number) { if (!ctx) return; const t = ctx.currentTime, o = out(0); for (let i = 0; i < Math.min(5, n); i++) tone(o, t + i * 0.07, 700 + i * 150, 700 + i * 150, 0.09, 0.12, 'triangle'); }
export function sfxWin() { if (!ctx) return; const t = ctx.currentTime, o = out(0); [523, 659, 784, 1047].forEach((f, i) => tone(o, t + i * 0.12, f, f, 0.35, 0.18, 'triangle')); }
export function sfxLose() { if (!ctx) return; const t = ctx.currentTime, o = out(0); [392, 330, 262].forEach((f, i) => tone(o, t + i * 0.18, f, f * 0.98, 0.45, 0.16, 'sawtooth')); }
export function sfxWhoosh() { if (!ctx) return; const t = ctx.currentTime, o = out(0); const s = ctx.createBufferSource(); s.buffer = noiseBuf; const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2; f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(3000, t + 0.4); const g = ctx.createGain(); g.gain.setValueAtTime(0.001, t); g.gain.exponentialRampToValueAtTime(0.45, t + 0.25); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5); s.connect(f).connect(g).connect(o); s.start(t); s.stop(t + 0.55); }
/** someone else's footstep, positioned */
/** someone else's footstep, positioned: the same heavy stomp, darker and quieter with distance (heard to 30 m) */
export function sfxStepAt(dist: number, pan: number) { if (!ctx || dist > 30) return; const f = dist / 30; stomp(ctx.currentTime, pan, (1 - f) * 0.32, f); }
export function sfxCountdown(final: boolean) { if (!ctx) return; const t = ctx.currentTime, o = out(0); tone(o, t, final ? 1320 : 880, final ? 1320 : 880, final ? 0.4 : 0.12, 0.15, 'square'); }
/** recovered a wreck: parts click into place, rising chime (positioned for others) */
export function sfxPickup(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime, o = out(pan); const v = dist === 0 ? 1 : Math.max(0.1, 1 - dist / 35);
  for (let i = 0; i < 3; i++) noise(o, t + i * 0.05, 0.04, 0.3 * v, 'bandpass', 2200 + i * 600, 4);
  [660, 880, 1320].forEach((f, i) => tone(o, t + 0.08 + i * 0.07, f, f, 0.16, 0.16 * v, 'triangle'));
}
/** grenade throw: pin click + whoosh */
export function sfxThrow() { if (!ctx) return; const t = ctx.currentTime, o = out(0.1); tone(o, t, 2400, 2200, 0.03, 0.12, 'square'); noise(o, t + 0.05, 0.22, 0.3, 'bandpass', 900, 1.2); }
/** grenade burst: wet foam blast (a fat whump + hiss), not a fireball */
export function sfxNadeBurst(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime + Math.min(0.15, dist / 340), o = out(pan * 0.7); const v = dist === 0 ? 1 : Math.max(0.12, 1 - dist / 60);
  tone(o, t, 140, 45, 0.4, 0.9 * v); noise(o, t, 0.5, 0.6 * v, 'lowpass', 900); noise(o, t + 0.05, 0.8, 0.3 * v, 'bandpass', 3200, 0.8); tone(o, t + 0.05, 600, 300, 0.25, 0.12 * v, 'triangle');
}
/** drone slams into a robot: impact clang + short blast */
export function sfxRam(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime, o = out(pan * 0.7); const v = dist === 0 ? 1 : Math.max(0.15, 1 - dist / 60);
  tone(o, t, 520, 180, 0.12, 0.5 * v, 'square'); noise(o, t, 0.08, 0.6 * v, 'highpass', 2500); sfxExplode(dist, pan);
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

// ---- drop-in deployment (carrier bay assembly, hatch, fall, touchdown) ----
// ---- drop-in deployment (carrier bay assembly, hatch, fall, touchdown) ----
export function sfxDeploy(c: 'clank' | 'power' | 'hatch' | 'drop' | 'retro' | 'spin' | 'land' | 'weld' | 'lights' | 'count' | 'check') {
  if (!ctx) return; const t = ctx.currentTime, o = out(0, 0.25);
  switch (c) {
    case 'clank': { clang(o, t, 300 + Math.random() * 200, 0.3, 0.14); noise(o, t, 0.06, 0.3, 'bandpass', 2600, 3); servo(o, t + 0.03, 260, 420, 0.14, 0.025); tone(heavy(0), t, 120, 70, 0.12, 0.3); break; }
    case 'power': tone(o, t, 180, 820, 0.3, 0.09, 'sawtooth'); tone(o, t + 0.05, 420, 1250, 0.22, 0.06, 'sine'); tone(heavy(0), t, 45, 60, 0.5, 0.35); break;
    case 'hatch': tone(o, t, 880, 880, 0.08, 0.08, 'square'); tone(o, t + 0.1, 660, 660, 0.08, 0.08, 'square'); hiss(o, t, 0.5, 0.2, 2500); servo(o, t + 0.05, 160, 110, 0.5, 0.04); clang(o, t + 0.5, 140, 0.5, 0.16); break;
    case 'drop': noise(o, t, 0.95, 0.4, 'bandpass', 700, 0.6); noise(o, t + 0.1, 0.8, 0.25, 'lowpass', 300); tone(heavy(0), t, 55, 40, 0.9, 0.25); break;
    case 'retro': noise(o, t, 0.25, 0.5, 'lowpass', 900); tone(heavy(0), t, 90, 45, 0.25, 0.5, 'sawtooth'); hiss(o, t, 0.22, 0.15, 2000); break;
    case 'weld': noise(o, t, 0.28, 0.22, 'highpass', 4200); noise(o, t, 0.08, 0.3, 'bandpass', 2200, 3); tone(o, t, 1800, 1400, 0.06, 0.04, 'square'); break;
    case 'lights': for (let i = 0; i < 4; i++) { noise(o, t + i * 0.09, 0.06, 0.18, 'bandpass', 900 + i * 250, 4); clang(o, t + i * 0.09, 700 + i * 120, 0.12, 0.04); } tone(o, t, 60, 60, 0.6, 0.08, 'sawtooth'); break;
    case 'count': tone(o, t, 990, 990, 0.12, 0.12, 'square'); break;
    case 'check': tone(o, t, 700, 1400, 0.12, 0.07, 'sine'); tone(o, t + 0.15, 900, 1800, 0.12, 0.06, 'sine'); break;
    case 'spin': servo(o, t, 140, 520, 0.4, 0.06); for (let i = 0; i < 5; i++) noise(o, t + i * 0.07, 0.025, 0.15, 'bandpass', 2400 + i * 300, 5); break;
    case 'land': { // touchdown: a massive saturated impact, the frame ringing, dust, pistons absorbing the load
      const h = heavy(0, 0.3), b = out(0, 0.45);
      tone(h, t, 64, 20, 0.75, 1.0); tone(b, t, 130, 40, 0.3, 0.55); noise(b, t, 0.5, 0.8, 'lowpass', 420);
      clang(b, t + 0.004, 82, 0.9, 0.26); clang(b, t + 0.012, 150, 0.5, 0.12); noise(b, t + 0.02, 0.18, 0.3, 'bandpass', 1800, 2);
      for (let i = 0; i < 5; i++) noise(b, t + 0.1 + i * 0.07 + Math.random() * 0.05, 0.05, 0.12, 'bandpass', 1500 + Math.random() * 2500, 3);
      hiss(b, t + 0.15, 0.6, 0.14, 2600); servo(b, t + 0.25, 380, 190, 0.45, 0.045);
      break; }
  }
}
/** robot assembly on a wreck: servo whine rising over 2s with welding crackle */
/** robot assembly on a wreck: a transformation run of servos rising and falling, plates locking in, welding crackle (2 s) */
export function sfxBuild(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime, o = out(pan * 0.7, 0.2), v = dist === 0 ? 1 : Math.max(0.1, 1 - dist / 40);
  for (let i = 0; i < 7; i++) { const at = t + i * 0.26 + Math.random() * 0.05, up = i % 2 === 0;
    servo(o, at, up ? 260 + i * 40 : 620, up ? 560 + i * 50 : 300, 0.2, 0.04 * v);
    clang(o, at + 0.2, 300 + Math.random() * 500, 0.14, 0.06 * v); noise(o, at + 0.2, 0.025, 0.25 * v, 'bandpass', 2400 + Math.random() * 1500, 5); }
  for (let i = 0; i < 8; i++) noise(o, t + i * 0.22 + Math.random() * 0.05, 0.05, 0.12 * v, 'highpass', 3500 + Math.random() * 2500);
}
/** assembly done: power-up chime + clunk */
/** assembly done: last plate slams shut, pressure release, power-up chime */
export function sfxBuilt(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime, o = out(pan * 0.7, 0.25), v = dist === 0 ? 1 : Math.max(0.1, 1 - dist / 40);
  tone(heavy(pan * 0.5), t, 100, 45, 0.25, 0.6 * v); clang(o, t, 180, 0.4, 0.14 * v); hiss(o, t + 0.04, 0.35, 0.1 * v, 2600);
  [523, 784, 1047].forEach((f, i) => tone(o, t + 0.12 + i * 0.07, f, f, 0.22, 0.12 * v, 'triangle'));
}
/** drone target lock: two rising beeps; unlock: one low beep */
export function sfxLock(on: boolean) { if (!ctx) return; const t = ctx.currentTime, o = out(0); if (on) { tone(o, t, 1400, 1400, 0.06, 0.14, 'square'); tone(o, t + 0.08, 2100, 2100, 0.1, 0.14, 'square'); } else tone(o, t, 700, 500, 0.12, 0.1, 'square'); }
/** my wreck recovery (+1 spare): parts clatter in, a deep lock-in thump and a bright rising confirm */
export function sfxSpareUp() {
  if (!ctx) return; const t = ctx.currentTime, o = out(0);
  for (let i = 0; i < 6; i++) noise(o, t + i * 0.035, 0.035, 0.35, 'bandpass', 1800 + Math.random() * 2400, 5);
  tone(o, t + 0.22, 160, 60, 0.22, 0.7); noise(o, t + 0.22, 0.1, 0.4, 'lowpass', 700);
  [784, 988, 1175, 1568].forEach((f, i) => tone(o, t + 0.3 + i * 0.06, f, f, 0.22, 0.16, 'triangle'));
  tone(o, t + 0.3, 392, 784, 0.4, 0.08, 'sawtooth');
}
