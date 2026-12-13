// Motion smoothness: hold W (constant run speed) and sample, every rendered frame, my camera position and the remote
// interpolation clock. Smooth = displacement per frame proportional to the frame time (speed error near 0).
import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 480, height: 270 } });
await p.goto('file:///home/user/ai-shot/dist/standalone.html?noshadow&gfx=low&map=0'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 });
await p.click('#play'); await p.waitForTimeout(10600);
await p.evaluate(() => { const { r } = window.__aishot; const cam = r.camera; const net = window.__aishot.net; const L = window.__mo = []; let l = document.timeline.currentTime, px = cam.position.x, pz = cam.position.z, rt = net.renderTick;
  const f = (n) => { L.push({ dt: n - l, d: Math.hypot(cam.position.x - px, cam.position.z - pz), drt: net.renderTick - rt }); l = n; px = cam.position.x; pz = cam.position.z; rt = net.renderTick; if (L.length < 4000) requestAnimationFrame(f); }; requestAnimationFrame(f); });
await p.keyboard.down('w'); await p.waitForTimeout(1800); await p.keyboard.up('w');
const r = await p.evaluate(() => { const L0 = window.__mo.filter(x => x.d > 0.01 && x.dt > 4), L = L0.slice(Math.floor(L0.length * 0.25), Math.floor(L0.length * 0.85)); const sp = L.map(x => x.d / x.dt * 1000).sort((a, b) => a - b), med = sp[sp.length >> 1];
  const err = L.map(x => Math.abs(x.d / x.dt * 1000 - med) / med).sort((a, b) => a - b);
  const rte = window.__mo.map(x => Math.abs(x.drt * 16.667 - x.dt) / x.dt).sort((a, b) => a - b);
  return { frames: L.length, runSpeed: +med.toFixed(2), speedErrP50: (100 * err[err.length >> 1]).toFixed(1) + '%', speedErrP95: (100 * err[Math.floor(err.length * 0.95)]).toFixed(1) + '%', remoteClockErrP95: (100 * rte[Math.floor(rte.length * 0.95)]).toFixed(1) + '%' }; });
console.log(JSON.stringify(r)); await b.close();
