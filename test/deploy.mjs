// Drop-in scene: plays at match start and on every respawn, inside the existing wait, and hands control back on the spawn frame.
// Checks: frames of each phase (screenshots), fps while it plays, control the same frame we land, no errors, PC + mobile.
import { chromium } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const mobile = process.argv[3] === 'mobile';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(mobile ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 });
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
await p.click('#setbtn'); await p.evaluate(() => document.getElementById('online').click());
// match start: drop-in (no choice)
await p.waitForFunction(() => document.body.classList.contains('deploying'), null, { timeout: 5000 });
await p.waitForTimeout(4000); await p.screenshot({ path: `${out}/deploy${tag}-assembly.png` });
const hud = await p.evaluate(() => [document.getElementById('cinecap').textContent, document.getElementById('cinesub').textContent]);
await p.waitForFunction(() => window.__aishot.net.self?.alive && !document.body.classList.contains('deploying'), null, { timeout: 15000 });
const startMs = Date.now() - t0;
const st = await p.evaluate(() => { const a = window.__aishot; return { alive: a.net.self.alive, yaw: a.input.yaw.toFixed(3), x: a.net.pred.x, z: a.net.pred.z }; });
await p.screenshot({ path: `${out}/deploy${tag}-landed.png` });
if (!mobile) { await p.keyboard.down('KeyW'); await p.waitForTimeout(300); await p.keyboard.up('KeyW'); }
const moved = await p.evaluate(() => window.__aishot.net.pred.x);
// a loss: 3s choice (robot by default), then the 10s drop-in
await p.waitForTimeout(300);
await p.evaluate(() => { window.__killAt = performance.now(); window.__aishot.local.hook({ t: 'killme' }); });
await p.waitForFunction(() => getComputedStyle(document.getElementById('choice')).display !== 'none', null, { timeout: 5000 });
await p.waitForTimeout(600); await p.screenshot({ path: `${out}/choice${tag}.png` });
const choiceUi = await p.evaluate(() => ({ robotOn: document.getElementById('chrobot').classList.contains('on'), sub: document.getElementById('chrobotsub').textContent }));
await p.waitForFunction(() => document.body.classList.contains('deploying'), null, { timeout: 6000 });
const depStart = await p.evaluate(() => performance.now() - window.__killAt);
await p.waitForFunction(() => window.__aishot.net.self?.alive, null, { timeout: 15000 });
const back = await p.evaluate(() => ({ ms: performance.now() - window.__killAt, drone: window.__aishot.net.pred.drone }));
// pick the drone (key 2 or tap): 3s choice + 4s launch, spare kept
await p.waitForTimeout(300);
const lives0 = await p.evaluate(() => window.__aishot.net.scores.get(window.__aishot.net.id).lives);
await p.evaluate(() => { window.__killAt = performance.now(); window.__aishot.local.hook({ t: 'killme' }); });
await p.waitForFunction(() => getComputedStyle(document.getElementById('choice')).display !== 'none', null, { timeout: 5000 });
if (mobile) { const bb = await p.locator('#chdrone').boundingBox(); await p.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2); } else await p.keyboard.press('Digit2');
await p.waitForTimeout(300);
const picked = await p.evaluate(() => document.getElementById('chdrone').classList.contains('on'));
await p.waitForFunction(() => document.body.classList.contains('deploying'), null, { timeout: 6000 });
await p.waitForTimeout(1000); await p.screenshot({ path: `${out}/drone-launch${tag}.png` });
await p.waitForFunction(() => window.__aishot.net.self?.alive, null, { timeout: 10000 });
const droneBack = await p.evaluate(() => ({ ms: performance.now() - window.__killAt, drone: window.__aishot.net.pred.drone, lives: window.__aishot.net.scores.get(window.__aishot.net.id).lives }));
// the drone pick is remembered: next loss has the drone preselected (server + localStorage), and so does a fresh match
await p.waitForTimeout(300);
await p.evaluate(() => window.__aishot.local.hook({ t: 'killme' }));
await p.waitForFunction(() => getComputedStyle(document.getElementById('choice')).display !== 'none', null, { timeout: 5000 });
await p.waitForTimeout(400);
const remembered = await p.evaluate(() => ({ ui: document.getElementById('chdrone').classList.contains('on'), server: window.__aishot.net.self.asDrone, stored: localStorage.getItem('aishot.pickDrone') }));
console.log('remembered pick', JSON.stringify(remembered));
const log = await p.evaluate(() => { const l = window.__log, a = [...l.deployMs].sort((x, y) => x - y); return { frames: l.deployFrames, starts: l.startSeen, p50: a[a.length >> 1]?.toFixed(1), p95: a[Math.floor(a.length * 0.95)]?.toFixed(1), max: a[a.length - 1]?.toFixed(1), aliveWhileDeploy: l.aliveWhileDeploy, durations: l.landLag.map(x => x.toFixed(0)) }; });
console.log('start drop-in', startMs, 'ms, hud', JSON.stringify(hud), 'landed', JSON.stringify(st), 'moved', (moved - st.x).toFixed(2));
console.log('robot respawn: choice', JSON.stringify(choiceUi), 'drop-in starts', depStart.toFixed(0), 'ms after the loss, control back after', back.ms.toFixed(0), 'ms drone=', back.drone);
console.log('drone pick', picked, JSON.stringify(droneBack), 'spares before', lives0);
console.log('frames', JSON.stringify(log));
console.log('errors:', errs.length ? errs : 'none');
await b.close();
