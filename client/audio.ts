// Procedural sound effects (no asset downloads).
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;

export function initAudio() {
  if (ctx) { ctx.resume().catch(() => {}); return; }
  try {
    ctx = new AudioContext();
    master = ctx.createGain(); master.gain.value = 0.8;
    const comp = ctx.createDynamicsCompressor(); master.connect(comp).connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  } catch { ctx = null; }
}

function out(pan: number) {
  const p = ctx!.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); p.connect(master!); return p;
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

/** Gunshot. dist in meters (0 = own gun), pan -1..1 */
export function sfxShot(dist = 0, pan = 0) {
  if (!ctx) return; const t = ctx.currentTime;
  const near = Math.max(0, 1 - dist / 60), vol = dist === 0 ? 1 : 0.15 + 0.55 * near;
  const o = out(pan * 0.8);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1200 + 9000 * near * near; lp.connect(o);
  noise(lp, t, 0.05, 0.9 * vol, 'highpass', 1800);           // crack
  noise(lp, t, 0.22, 0.7 * vol, 'bandpass', 700, 0.8);       // body
  tone(lp, t, 150, 45, 0.16, 0.9 * vol);                     // thump
  noise(lp, t + 0.03, 0.5, 0.12 * vol, 'lowpass', 900);      // tail / echo
  if (dist === 0) tone(o, t + 0.02, 5200, 4800, 0.03, 0.05, 'square'); // mechanism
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

/** Headshot kill: heavy impact + bell + announcer voice "헤드샷!" (browser speech, Korean if available). */
let koVoice: SpeechSynthesisVoice | null | undefined;
export function sfxHeadshotKill() {
  if (ctx) {
    const t = ctx.currentTime; const o = out(0);
    tone(o, t, 90, 40, 0.35, 0.7); noise(o, t, 0.12, 0.5, 'lowpass', 900);
    tone(o, t + 0.02, 1320, 1320, 0.5, 0.18, 'sine'); tone(o, t + 0.02, 1980, 1980, 0.35, 0.1, 'sine');
  }
  try {
    const ss = window.speechSynthesis; if (!ss) return;
    if (koVoice === undefined) { const vs = ss.getVoices(); koVoice = vs.find(v => /^ko/i.test(v.lang)) ?? null; if (!vs.length) koVoice = undefined; }
    ss.cancel();
    const u = new SpeechSynthesisUtterance('헤드샷!'); u.lang = 'ko-KR'; if (koVoice) u.voice = koVoice;
    u.rate = 1.2; u.pitch = 0.6; u.volume = 1; ss.speak(u);
  } catch { /* no speech support: sound effect only */ }
}

/** own death: heavy hit, falling drone and two slow heartbeats */
export function sfxDeath() {
  if (!ctx) return; const t = ctx.currentTime; const o = out(0);
  noise(o, t, 0.25, 0.6, 'lowpass', 400); tone(o, t, 70, 30, 0.6, 0.8);
  tone(o, t + 0.05, 220, 55, 1.6, 0.25, 'sawtooth');
  for (const k of [0.75, 1.45]) { tone(o, t + k, 60, 40, 0.12, 0.7); tone(o, t + k + 0.16, 55, 38, 0.12, 0.5); }
}
