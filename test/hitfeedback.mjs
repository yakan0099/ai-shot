// Hit feedback latency: time from the trigger press to the hit marker (and the headshot banner) on screen, at a
// simulated network delay, plus the worst frame around the first hit (a first-use stall feels like lag on the hit).
// usage: node test/hitfeedback.mjs [ping preset, default 80] [shots, default 12]
import { chromium } from 'playwright-core';
const ping = process.argv[2] ?? '80', want = Number(process.argv[3] ?? 12);
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 960, height: 540 } });
const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(new URL('../dist/standalone.html', import.meta.url).href);
await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 });
await p.$eval('#ping', (e, v) => { e.value = v; }, ping);
await p.click('#play');
await p.waitForFunction(() => window.__aishot && window.__aishot.net.connected && getComputedStyle(document.getElementById('matching')).display === 'none', null, { timeout: 20000 });
await p.waitForTimeout(6500); // match-start drop-in
await p.evaluate(() => {
  const w = window; w.__marks = []; w.__frames = [];
  const obs = (id) => new MutationObserver(() => { const el = document.getElementById(id); if (el.className.includes('show')) w.__marks.push({ id, cls: el.className, t: performance.now() }); })
    .observe(document.getElementById(id), { attributes: true, attributeFilter: ['class'] });
  obs('hitmark'); obs('skull');
  // the press as the page receives it (capture phase, before the game's own handler): what the game can control
  addEventListener('mousedown', () => { w.__shotAt = performance.now(); }, true);
  { const inp = w.__aishot.input, f0 = inp.onFirePress; w.__pressMs = []; inp.onFirePress = () => { const t = performance.now(); f0(); w.__pressMs.push(+(performance.now() - t).toFixed(1)); }; }
  { const r = w.__aishot.r; w.__renderMs = []; const rr = r.renderer.render.bind(r.renderer); r.renderer.render = (a, b) => { const t = performance.now(); rr(a, b); const d = performance.now() - t; if (performance.now() - w.__shotAt < 400) w.__renderMs.push(+d.toFixed(0)); }; }
  let last = performance.now(); const f = (t) => { w.__frames.push([t, t - last]); last = t; if (w.__frames.length > 4000) w.__frames.shift(); requestAnimationFrame(f); }; requestAnimationFrame(f);
});
const res = [];
for (let tries = 0; tries < 400 && res.length < want; tries++) {
  // aim exactly at the head of the nearest enemy in plain sight (as drawn now), then press the trigger
  const aimed = await p.evaluate(() => {
    const a = window.__aishot, me = a.net.pred, ey = me.y + 1.6; let best = null, bd = 1e9;
    for (const r of a.net.remotes()) {
      if (!r.alive || r.fall || r.drone || r.team === a.net.myTeam || (r.foam & 24)) continue; // fresh robots only: a clean freeze-by-headshot
      const dx = r.x - me.x, dy = r.y + 1.63 - ey, dz = r.z - me.z, d = Math.hypot(dx, dy, dz);
      if (d > 30 || window.__ray([me.x, ey, me.z], [dx / d, dy / d, dz / d], d) < d - 0.3) continue;
      if (d < bd) { bd = d; best = r; }
    }
    if (!best) return false;
    const dx = best.x - me.x, dz = best.z - me.z, dy = best.y + 1.63 - ey; a.input.yaw = Math.atan2(-dx, -dz); a.input.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    window.__marksBefore = window.__marks.length; return true;
  });
  if (!aimed) { await p.keyboard.down('KeyW'); await p.waitForTimeout(250); await p.keyboard.up('KeyW'); continue; }
  await p.mouse.down(); await p.mouse.up();
  await p.waitForTimeout(700);
  const r = await p.evaluate(() => { const m = window.__marks.slice(window.__marksBefore); const hm = m.find(q => q.id === 'hitmark'), sk = m.find(q => q.id === 'skull');
    const fr = window.__frames.filter(f => f[0] > window.__shotAt && f[0] < window.__shotAt + 400).map(f => f[1]);
    return { hit: hm ? +(hm.t - window.__shotAt).toFixed(1) : null, skull: sk ? +(sk.t - window.__shotAt).toFixed(1) : null, worstFrame: +Math.max(0, ...fr).toFixed(1) }; });
  if (r.hit !== null) res.push(r);
  await p.waitForTimeout(500);
}
const info = await p.evaluate(() => {
  const a = window.__aishot, fr = window.__frames.map(f => f[1]).slice(5).sort((x, y) => x - y);
  return { rtt: Math.round(a.net.rtt), pressMs: window.__pressMs, renderMsAfterShots: window.__renderMs, pred: window.__hitPred?.stats ?? null, log: (window.__hitLog ?? []).slice(-6), frameP50: +fr[Math.floor(fr.length / 2)].toFixed(1), frameMax: +fr[fr.length - 1].toFixed(1) };
});
const hits = res.map(r => r.hit).sort((x, y) => x - y), sk = res.map(r => r.skull).filter(x => x !== null).sort((x, y) => x - y);
console.log(JSON.stringify({ ping, shots: res.length, hitMarkMs: { p50: hits[Math.floor(hits.length / 2)], max: hits[hits.length - 1] }, worstFrameAfterHit: res.map(r => r.worstFrame), headshotBannerMs: sk.length ? { n: sk.length, p50: sk[Math.floor(sk.length / 2)], max: sk[sk.length - 1] } : null, ...info, errs }));
await b.close();
// the marker must come from the press itself, not from the round trip (slow software-GL machines: a few ms of tick work)
if (errs.length || res.length < Math.min(3, want) || !(hits[Math.floor(hits.length / 2)] < 40)) { console.log('✗ hit feedback is late or missing'); process.exit(1); }
