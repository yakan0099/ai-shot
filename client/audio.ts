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
  } catch { ctx = null; }
}

function out(pan: number) {
  const p = ctx!.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); p.connect(sfxBus!); return p;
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
export function sfxShot(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime;
  const near = Math.max(0, 1 - dist / 60), vol = dist === 0 ? 1 : 0.15 + 0.55 * near;
  const o = out(pan * 0.8);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1000 + 8000 * near * near; lp.connect(o);
  noise(lp, t, 0.035, 0.75 * vol, 'bandpass', 2600, 1.2);    // valve snap
  tone(lp, t, 190, 55, 0.13, 1.0 * vol);                     // pneumatic thump
  noise(lp, t + 0.01, 0.2, 0.45 * vol, 'highpass', 3800);    // gas hiss
  tone(lp, t, 520, 260, 0.06, 0.18 * vol, 'triangle');       // capsule "thoonk"
  noise(lp, t + 0.03, 0.35, 0.08 * vol, 'lowpass', 800);     // tail
  if (dist === 0) tone(o, t + 0.02, 4200, 3900, 0.03, 0.04, 'square'); // mechanism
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
export function sfxExplode(dist = 0, pan = 0, confirm = false) {
  if (!ctx) return; const t = ctx.currentTime + Math.min(0.15, dist / 340), o = out(pan * 0.7); const v = dist === 0 ? 1 : Math.max(0.15, 1 - dist / 70);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 600 + 5000 * v * v; lp.connect(o);
  noise(lp, t, 0.06, 1.0 * v, 'highpass', 1800);      // crack
  tone(lp, t, 95, 28, 0.7, 1.0 * v);                   // boom
  noise(lp, t, 0.9, 0.8 * v, 'lowpass', 500);          // roar
  noise(lp, t + 0.12, 0.7, 0.25 * v, 'bandpass', 2500, 2); // debris rattle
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
  if (!ctx) return; const t = ctx.currentTime; const o = out(0);
  tone(o, t, 120, 60, 0.18, 0.5); noise(o, t, 0.1, 0.3, 'lowpass', 500);
}
export function sfxStep(vol = 0.12) {
  if (!ctx) return; const t = ctx.currentTime; noise(out((Math.random() - 0.5) * 0.3), t, 0.07, vol, 'bandpass', 380 + Math.random() * 120, 1.2);
}
export function sfxReload() {
  if (!ctx) return; const t = ctx.currentTime; const o = out(0.2);
  noise(o, t, 0.04, 0.35, 'bandpass', 2500, 3); noise(o, t + 0.55, 0.05, 0.4, 'bandpass', 1800, 3); noise(o, t + 1.35, 0.06, 0.45, 'bandpass', 3000, 3);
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
export function sfxJump() { if (!ctx) return; const t = ctx.currentTime, o = out(0); noise(o, t, 0.08, 0.25, 'bandpass', 600, 1.5); tone(o, t, 180, 120, 0.08, 0.12); }
export function sfxLand(hard: number) { if (!ctx) return; const t = ctx.currentTime, o = out(0); const v = 0.25 + 0.5 * Math.min(1, hard); noise(o, t, 0.12, v, 'lowpass', 500); tone(o, t, 90, 50, 0.12, v * 0.6); }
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
export function sfxImpact(dist: number, metal = false) {
  if (!ctx) return; const t = ctx.currentTime + Math.min(0.2, dist / 340), o = out(0); const v = 0.25 * Math.max(0.15, 1 - dist / 60);
  noise(o, t, 0.06, v, 'bandpass', metal ? 3500 : 1400, metal ? 6 : 1.5);
  if (metal) tone(o, t, 2400 + Math.random() * 800, 1800, 0.12, v * 0.3, 'sine');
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
export function sfxStepAt(dist: number, pan: number) { if (!ctx || dist > 25) return; const t = ctx.currentTime; noise(out(pan), t, 0.07, 0.12 * (1 - dist / 25), 'bandpass', 300 + Math.random() * 100, 1.2); }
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
export function sfxDeploy(c: 'clank' | 'power' | 'hatch' | 'drop' | 'retro' | 'spin' | 'land' | 'weld' | 'lights' | 'count' | 'check') {
  if (!ctx) return; const t = ctx.currentTime, o = out(0);
  switch (c) {
    case 'clank': noise(o, t, 0.09, 0.32, 'bandpass', 2600, 3); tone(o, t, 240, 170, 0.12, 0.14, 'square'); break;
    case 'power': tone(o, t, 180, 820, 0.3, 0.09, 'sawtooth'); tone(o, t + 0.05, 420, 1250, 0.22, 0.06, 'sine'); break;
    case 'hatch': tone(o, t, 880, 880, 0.08, 0.08, 'square'); tone(o, t + 0.1, 660, 660, 0.08, 0.08, 'square'); noise(o, t, 0.35, 0.22, 'highpass', 2500); break;
    case 'drop': noise(o, t, 0.95, 0.4, 'bandpass', 700, 0.6); noise(o, t + 0.1, 0.8, 0.25, 'lowpass', 300); break;
    case 'retro': noise(o, t, 0.22, 0.45, 'lowpass', 900); tone(o, t, 120, 60, 0.2, 0.2, 'sawtooth'); break;
    case 'weld': noise(o, t, 0.28, 0.22, 'highpass', 4200); noise(o, t, 0.08, 0.3, 'bandpass', 2200, 3); tone(o, t, 1800, 1400, 0.06, 0.04, 'square'); break;
    case 'lights': for (let i = 0; i < 4; i++) noise(o, t + i * 0.09, 0.06, 0.18, 'bandpass', 900 + i * 250, 4); tone(o, t, 60, 60, 0.6, 0.08, 'sawtooth'); break;
    case 'count': tone(o, t, 990, 990, 0.12, 0.12, 'square'); break;
    case 'check': tone(o, t, 700, 1400, 0.12, 0.07, 'sine'); tone(o, t + 0.15, 900, 1800, 0.12, 0.06, 'sine'); break;
    case 'spin': tone(o, t, 140, 480, 0.4, 0.14, 'sawtooth'); break;
    case 'land': noise(o, t, 0.4, 0.75, 'lowpass', 420); tone(o, t, 85, 32, 0.35, 0.45, 'sine'); noise(o, t + 0.02, 0.18, 0.25, 'bandpass', 1800, 2); break;
  }
}
/** robot assembly on a wreck: servo whine rising over 2s with welding crackle */
export function sfxBuild(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime, o = out(pan * 0.7), v = dist === 0 ? 1 : Math.max(0.1, 1 - dist / 40);
  tone(o, t, 220, 660, 1.9, 0.08 * v, 'sawtooth');
  for (let i = 0; i < 12; i++) noise(o, t + i * 0.16 + Math.random() * 0.05, 0.05, 0.18 * v, 'highpass', 3500 + Math.random() * 2500);
}
/** assembly done: power-up chime + clunk */
export function sfxBuilt(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime, o = out(pan * 0.7), v = dist === 0 ? 1 : Math.max(0.1, 1 - dist / 40);
  tone(o, t, 110, 70, 0.18, 0.5 * v); noise(o, t, 0.08, 0.3 * v, 'lowpass', 800);
  [523, 784, 1047].forEach((f, i) => tone(o, t + 0.08 + i * 0.07, f, f, 0.22, 0.12 * v, 'triangle'));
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
