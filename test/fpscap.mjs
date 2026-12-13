// Frame-rate cap regression test (part of the standard pre-push checks: node test/check.mjs).
// Fails if anything in the game holds the PC frame rate at 60 (a frame limiter, a skipped render, a timer-driven loop,
// or a display-rate estimate stuck at 60 Hz that tells the quality guard 60 fps is "perfect").
//  1. uncapped browser (no vsync, no frame-rate limit): a trivial WebGL page proves the machine can go far above 100 fps
//  2. the real game, small view + light graphics so the software GPU is not the limit: must run > 100 fps, draw exactly
//     one frame per requestAnimationFrame, and estimate the display at > 100 Hz (no "60 Hz" notice)
//  3. a simulated 60 Hz screen: the game must recognise it and tell the player the cap is the screen/browser
// usage: node test/fpscap.mjs [url]   (default: dist/standalone.html)   exit 0 = pass, 1 = fail, 2 = machine too slow to judge
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
const url = process.argv[2] ?? new URL('../dist/standalone.html', import.meta.url).href;
const exe = process.env.CHROME ?? ['/usr/bin/google-chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const MIN_FPS = 100;
const b = await chromium.launch({ executablePath: exe,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
const fails = [], errs = [];
const rate = (p, ms = 2500) => p.evaluate((ms) => new Promise(res => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(n * 1000 / (performance.now() - t0)); }; requestAnimationFrame(f); }), ms);

// 1. machine baseline
let base;
{
  const p = await b.newPage({ viewport: { width: 240, height: 135 } });
  await p.setContent('<canvas id=c width=64 height=36></canvas>');
  base = await p.evaluate(() => new Promise(res => { const g = document.getElementById('c').getContext('webgl2'); let n = 0; const t0 = performance.now(); const f = () => { n++; g.clearColor(n % 2, 0, 0, 1); g.clear(g.COLOR_BUFFER_BIT); if (performance.now() - t0 < 1500) requestAnimationFrame(f); else res(n * 1000 / (performance.now() - t0)); }; requestAnimationFrame(f); }));
  await p.close();
  console.log(`baseline uncapped WebGL page: ${base.toFixed(0)} fps`);
  if (base < MIN_FPS * 2) { console.log('SKIP: this machine/browser cannot run far above 100 fps uncapped; cannot judge'); await b.close(); process.exit(2); }
}

// 2. the game, uncapped
{
  const p = await b.newPage({ viewport: { width: 160, height: 90 } });
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(`${url}${url.includes('?') ? '&' : '?'}gfx=low&noshadow&map=0`);
  await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 });
  await p.click('#play');
  await p.waitForFunction(() => window.__aishot?.r, null, { timeout: 30000 });
  await p.waitForTimeout(12000); // past the match-start drop-in: normal play frames
  await p.evaluate(() => { const r = window.__aishot.r, f = r.render.bind(r); window.__draws = 0; r.render = (...a) => { window.__draws++; return f(...a); }; });
  let best = 0, drawn = 0, called = 0;
  for (let i = 0; i < 3 && best < MIN_FPS; i++) { // best of 3 windows: a busy CI core can steal one window
    const f0 = await p.evaluate(() => window.__draws);
    const t0 = Date.now(); const fps = await rate(p); const sec = (Date.now() - t0) / 1000;
    const f1 = await p.evaluate(() => window.__draws);
    if (fps > best) { best = fps; drawn = (f1 - f0) / sec; called = fps; }
  }
  const rf = await p.evaluate(() => window.__refresh());
  const stats = await p.textContent('#stats');
  console.log(`game: ${best.toFixed(0)} rAF/s, ${drawn.toFixed(0)} renders/s, display estimate ${rf.hz.toFixed(0)} Hz (${rf.n} samples) | ${stats}`);
  if (best < MIN_FPS) fails.push(`game runs ${best.toFixed(0)} fps uncapped (< ${MIN_FPS}): something limits the frame rate`);
  if (drawn < called * 0.8) fails.push(`only ${drawn.toFixed(0)} of ${called.toFixed(0)} frames/s are rendered: frames are being skipped`);
  if (rf.hz < MIN_FPS) fails.push(`display estimate ${rf.hz.toFixed(0)} Hz on an uncapped display: quality guard would accept 60 fps`);
  if (rf.capped) fails.push('"60 Hz screen" notice active on an uncapped display');
  await p.close();
}

// 3. simulated 60 Hz screen: requestAnimationFrame paced at 16.7 ms, timestamps on the 60 Hz grid
{
  const p = await b.newPage({ viewport: { width: 640, height: 360 } });
  p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window); let q = [], next = 0;
    const tick = (t) => { const now = performance.now(); if (now >= next) { const v = Math.floor(now / (1000 / 60)) * (1000 / 60); next = v + 1000 / 60; const run = q; q = []; for (const cb of run) cb(v); } raf(tick); };
    raf(tick);
    window.requestAnimationFrame = (cb) => { q.push(cb); return q.length; };
  });
  await p.goto(`${url}${url.includes('?') ? '&' : '?'}gfx=low&noshadow&map=0`);
  await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 });
  await p.waitForTimeout(3000);
  const rf = await p.evaluate(() => window.__refresh());
  const shown = await p.evaluate(() => getComputedStyle(document.getElementById('hzwarn')).display !== 'none');
  console.log(`60 Hz screen: estimate ${rf.hz.toFixed(0)} Hz, notice ${shown ? 'shown' : 'hidden'}`);
  if (Math.abs(rf.hz - 60) > 3) fails.push(`60 Hz screen measured as ${rf.hz.toFixed(0)} Hz`);
  if (!shown) fails.push('60 Hz screen: the menu does not tell the player the screen/browser is the limit');
  await p.close();
}
await b.close();
if (errs.length) fails.push('page errors: ' + errs.join(' | '));
console.log(fails.length ? 'FAIL\n - ' + fails.join('\n - ') : 'PASS: no 60 fps cap in the game');
process.exit(fails.length ? 1 : 0);
