// Drone wreck lock: aim near a wreck, lock it with fire, hold only W -> the drone flies onto it and the robot rebuild starts.
import { chromium } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const mobile = process.argv[3] === 'mobile';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(mobile ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#setbtn'); await p.evaluate(() => document.getElementById('rangebtn').click());
await p.waitForFunction(() => window.__aishot && window.__aishot.net.self?.alive && window.__aishot.net.remotes().length > 3, null, { timeout: 30000 });
await p.waitForTimeout(800);
await p.evaluate(() => { const a = window.__aishot; window.__pick = []; const o = a.net.onEvent; a.net.onEvent = (e) => { if (e.type === 4 && e.a === a.net.id) window.__pick.push(e); o(e); }; a.local.hook({ t: 'droneme' }); });
await p.waitForTimeout(700);
// wreck 14m away, 40 degrees off the targets' direction; then face it ~12 degrees off and look slightly up
await p.evaluate(() => { const a = window.__aishot, me = a.net.pred; let y = 0, bs = -1;
  for (let k = 0; k < 24; k++) { const yy = k * Math.PI / 12, dx = -Math.sin(yy), dz = -Math.cos(yy); if (window.__ray([me.x, 0.3, me.z], [dx, 0, dz], 16) < 15.5 || window.__ray([me.x, me.y + 0.2, me.z], [dx, -0.2, dz], 16) < 15) continue;
    let mn = 9; for (const q of a.net.remotes()) { let d = Math.atan2(-(q.x - me.x), -(q.z - me.z)) - yy; d = Math.abs(Math.atan2(Math.sin(d), Math.cos(d))); mn = Math.min(mn, d); } if (mn > bs) { bs = mn; y = yy; } }
  window.__wy = y; a.local.hook({ t: 'scrapat', dx: -Math.sin(y) * 14, dz: -Math.cos(y) * 14 }); });
await p.waitForTimeout(400);
await p.evaluate(() => { const a = window.__aishot; a.input.yaw = window.__wy - 0.2; a.input.pitch = -0.05; });
await p.waitForTimeout(200);
if (process.env.DBG) console.log(await p.evaluate(() => { const a = window.__aishot, me = a.net.pred; return { me: [me.x, me.y, me.z].map(v => v.toFixed(1)), yaw: a.input.yaw.toFixed(2), scraps: a.net.scraps, rem: a.net.remotes().map(q => [q.id, q.x.toFixed(0), q.z.toFixed(0)]) }; }));
const cand = await p.evaluate(() => { const e = document.getElementById('lockcand'); return getComputedStyle(e).display !== 'none' && e.classList.contains('scrap'); });
if (mobile) await p.evaluate(() => { const f = document.getElementById('fire'); f.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7, pointerType: 'touch' })); f.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7, pointerType: 'touch' })); });
else await p.mouse.click(640, 360);
await p.waitForTimeout(250);
const lock = await p.evaluate(() => { const e = document.getElementById('lockmark'); return { shown: getComputedStyle(e).display !== 'none', scrap: e.classList.contains('scrap'), text: document.getElementById('lockname').innerText }; });
await p.screenshot({ path: `${out}/scraplock${mobile ? '-m' : ''}.png` });
await p.evaluate(() => { window.__aishot.input.keys.add('KeyW'); window.__aishot.input.joyY = -1; });
const t0 = Date.now(); let built = false;
for (let i = 0; i < 40 && !built; i++) { await p.waitForTimeout(250); built = await p.evaluate(() => window.__pick.some(e => e.c === 1) && window.__aishot.net.pred.build > 0); if (process.env.DBG) console.log(await p.evaluate(() => { const a = window.__aishot, q = a.net.pred; return [q.x.toFixed(1), q.y.toFixed(1), q.z.toFixed(1), a.input.yaw.toFixed(2), a.input.pitch.toFixed(2)]; })); }
const secs = ((Date.now() - t0) / 1000).toFixed(1);
await p.waitForTimeout(300); await p.screenshot({ path: `${out}/scraplock-build${mobile ? '-m' : ''}.png` });
const res = await p.evaluate(() => ({ body: document.body.className, lockGone: getComputedStyle(document.getElementById('lockmark')).display === 'none', corr: window.__aishot.net.stats.corrections }));
console.log(JSON.stringify({ cand, lock, built, secs, ...res }), errs);
await b.close();
