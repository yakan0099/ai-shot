// Drop-in scene: plays at match start and on every respawn, inside the existing wait, and hands control back on the spawn frame.
// Checks: frames of each phase (screenshots), fps while it plays, control the same frame we land, no errors, PC + mobile.
import { chromium } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const mobile = process.argv[3] === 'mobile';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(mobile ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow');
const tag = mobile ? '-m' : '';
// watch every frame: when we become alive, is the scene already gone (control instant)? frame times while deploying
await p.evaluate(() => {
  const w = window; w.__log = { deployFrames: 0, deployMs: [], landLag: [], startSeen: 0, aliveWhileDeploy: 0 };
  let last = performance.now(), wasAlive = null;
  const tick = () => { const now = performance.now(), a = w.__aishot; if (a && a.net) {
      const dep = document.body.classList.contains('deploying'), alive = a.net.self ? a.net.self.alive : null;
      if (dep) { w.__log.deployFrames++; w.__log.deployMs.push(now - last); if (alive) w.__log.aliveWhileDeploy++; }
      if (dep && !w.__depOn) { w.__depOn = now; w.__log.startSeen++; }
      if (!dep && w.__depOn) { w.__log.landLag.push(now - w.__depOn); w.__depOn = 0; }
      wasAlive = alive; }
    last = now; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
});
const t0 = Date.now();
await p.click('#online');
// match start: drop-in
await p.waitForFunction(() => document.body.classList.contains('deploying'), null, { timeout: 5000 });
const shots = [150, 420, 700, 1000, 1300];
for (const ms of shots) { const dt = ms - (Date.now() - t0); if (dt > 0) await p.waitForTimeout(dt); await p.screenshot({ path: `${out}/deploy${tag}-${ms}.png` }); }
await p.waitForFunction(() => window.__aishot.net.self?.alive && !document.body.classList.contains('deploying'), null, { timeout: 5000 });
const st = await p.evaluate(() => { const a = window.__aishot; return { alive: a.net.self.alive, yaw: a.input.yaw.toFixed(3), x: a.net.pred.x, z: a.net.pred.z }; });
await p.screenshot({ path: `${out}/deploy${tag}-landed.png` });
// can move right away
if (!mobile) { await p.keyboard.down('KeyW'); await p.waitForTimeout(300); await p.keyboard.up('KeyW'); }
const moved = await p.evaluate(() => window.__aishot.net.pred.x);
// respawn after a death: death sequence, then the drop-in, total wait unchanged
await p.waitForTimeout(500);
await p.evaluate(() => { window.__killAt = performance.now(); window.__aishot.local.hook({ t: 'killme' }); });
await p.waitForFunction(() => document.body.classList.contains('deploying'), null, { timeout: 5000 });
const depStart = await p.evaluate(() => performance.now() - window.__killAt);
await p.waitForTimeout(700); await p.screenshot({ path: `${out}/respawn-fall${tag}.png` });
await p.waitForFunction(() => window.__aishot.net.self?.alive, null, { timeout: 5000 });
const back = await p.evaluate(() => performance.now() - window.__killAt);
// drone launch variant
await p.evaluate(() => { const a = window.__aishot; a.local.hook({ t: 'spares', n: 0 }); });
await p.waitForTimeout(300);
await p.evaluate(() => { const a = window.__aishot; /* no spares left: next life is a drone */ a.local.hook({ t: 'droneme' }); });
await p.waitForTimeout(300);
await p.evaluate(() => { window.__killAt = performance.now(); window.__aishot.local.hook({ t: 'killme' }); });
await p.waitForFunction(() => document.body.classList.contains('deploying'), null, { timeout: 5000 });
await p.waitForTimeout(450); await p.screenshot({ path: `${out}/drone-launch${tag}.png` });
await p.waitForFunction(() => window.__aishot.net.self?.alive, null, { timeout: 5000 });
const droneBack = await p.evaluate(() => ({ ms: performance.now() - window.__killAt, drone: window.__aishot.net.pred.drone }));
const log = await p.evaluate(() => { const l = window.__log, a = [...l.deployMs].sort((x, y) => x - y); return { frames: l.deployFrames, starts: l.startSeen, p50: a[a.length >> 1]?.toFixed(1), p95: a[Math.floor(a.length * 0.95)]?.toFixed(1), max: a[a.length - 1]?.toFixed(1), aliveWhileDeploy: l.aliveWhileDeploy, durations: l.landLag.map(x => x.toFixed(0)) }; });
console.log('landed', JSON.stringify(st), 'moved', (moved - st.x).toFixed(2));
console.log('respawn: drop-in starts', depStart.toFixed(0), 'ms after death, control back after', back.toFixed(0), 'ms');
console.log('drone', JSON.stringify(droneBack));
console.log('frames', JSON.stringify(log));
console.log('errors:', errs.length ? errs : 'none');
await b.close();
