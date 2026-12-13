// Other robots drop in too (user request): a teammate bot is lost, and we watch it fall from the sky onto its
// landing spot in third person. Checks: it falls (height goes down to the spot), it is never alive/targetable
// while falling, it lands where it then stands, frames of the fall, no errors. PC + mobile.
import { chromium } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const mobile = process.argv[3] === 'mobile';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(mobile ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 });
const tag = mobile ? '-m' : '';
await p.click('#setbtn'); await p.click('#online');
await p.waitForFunction(() => window.__aishot.net.self?.alive && !document.body.classList.contains('deploying'), null, { timeout: 20000 });
await p.waitForTimeout(500);
// record the fall of whichever remote is dropping in, every frame
await p.evaluate(() => {
  const w = window; w.__fall = { id: -1, ys: [], targetable: 0, land: null, gvis: 0 };
  const tick = () => { const a = w.__aishot;
    for (const q of a.net.remotes()) {
      if (q.fall && (w.__fall.id < 0 || w.__fall.id === q.id)) {
        w.__fall.id = q.id; w.__fall.ys.push(q.y); w.__fall.spot = [q.x, q.z];
        if (q.alive) w.__fall.targetable++;
        const v = a.r.players.get(q.id); if (v && v.g.visible) w.__fall.gvis++;
        // look at it (so the frames show it)
        const me = a.net.pred, dx = q.x - me.x, dz = q.z - me.z, dy = q.y + 1 - (me.y + 1.6);
        a.input.yaw = Math.atan2(-dx, -dz); a.input.pitch = Math.max(-1.2, Math.min(1.2, Math.atan2(dy, Math.hypot(dx, dz))));
      } else if (q.id === w.__fall.id && q.alive && !w.__fall.land) w.__fall.land = [q.x, q.y, q.z];
    }
    requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
});
await p.evaluate(() => window.__aishot.local.hook({ t: 'killmate' }));
await p.waitForFunction(() => window.__fall.ys.length > 0, null, { timeout: 15000 });
for (let i = 0; i < 4; i++) { await p.waitForTimeout(220); await p.screenshot({ path: `${out}/dropwatch${tag}-${i}.jpg`, quality: 70 }); }
await p.waitForFunction(() => !!window.__fall.land, null, { timeout: 5000 });
await p.waitForTimeout(150); await p.screenshot({ path: `${out}/dropwatch${tag}-landed.jpg`, quality: 70 });
const f = await p.evaluate(() => window.__fall);
const ys = f.ys, mono = ys.every((y, i) => i === 0 || y <= ys[i - 1] + 1e-6);
const landed = f.land && Math.hypot(f.land[0] - f.spot[0], f.land[2] - f.spot[1]) < 0.5; // a bot starts walking the moment it lands
console.log(JSON.stringify({ frames: ys.length, top: ys[0]?.toFixed(1), bottom: ys[ys.length - 1]?.toFixed(2), falling: mono, visibleFrames: f.gvis, targetableWhileFalling: f.targetable, landedOnSpot: landed, spot: f.spot, land: f.land?.map(v => v.toFixed(2)) }));
const ok = ys.length > 10 && mono && ys[0] > 20 && f.targetable === 0 && landed && f.gvis > 10 && !errs.length;
console.log('errors:', errs.length ? errs.slice(0, 5) : 'none', ok ? 'PASS' : 'FAIL');
await b.close(); process.exit(ok ? 0 : 1);
