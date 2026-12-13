// Drone lock-on (shooting range, targets don't shoot back): lock with fire, hold only W, the drone homes in and rams.
import { chromium } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const mobile = process.argv[3] === 'mobile';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(mobile ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#setbtn'); await p.evaluate(() => document.getElementById('rangebtn').click());
await p.waitForFunction(() => window.__aishot && window.__aishot.net.self?.alive && window.__aishot.net.remotes().length > 3, null, { timeout: 30000 });
await p.waitForTimeout(800);
await p.evaluate(() => { const a = window.__aishot; window.__ram = []; const o = a.net.onEvent; a.net.onEvent = (e) => { if (e.type === 5 && e.a === a.net.id) window.__ram.push(e); o(e); }; a.local.hook({ t: 'droneme' }); });
await p.waitForTimeout(700);
// face roughly toward the 14m target (off by ~15 degrees on purpose), then lock with the fire input
const tgt = await p.evaluate(() => { const a = window.__aishot, me = a.net.pred; const list = a.net.remotes().filter(q => q.alive).map(q => ({ q, d: Math.hypot(q.x - me.x, q.z - me.z) })).sort((x, y) => x.d - y.d); const t = list[1].q; a.input.yaw = Math.atan2(-(t.x - me.x), -(t.z - me.z)) + 0.26; a.input.pitch = -0.1; return { id: t.id, d: list[1].d.toFixed(1) }; });
await p.waitForTimeout(200);
await p.screenshot({ path: `${out}/lock-cand${mobile ? '-m' : ''}.png` });
if (mobile) await p.evaluate(() => { const f = document.getElementById('fire'); f.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7, pointerType: 'touch' })); f.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7, pointerType: 'touch' })); }); // (the range panel covers the button on a phone)
else await p.mouse.click(640, 360);
await p.waitForTimeout(250);
const locked = await p.evaluate(() => getComputedStyle(document.getElementById('lockmark')).display !== 'none');
await p.screenshot({ path: `${out}/lock-on${mobile ? '-m' : ''}.png` });
await p.evaluate(() => { window.__aishot.input.keys.add('KeyW'); window.__aishot.input.joyY = -1; });
let t0 = Date.now(), rammed = false;
for (let i = 0; i < 40 && !rammed; i++) { await p.waitForTimeout(250); rammed = await p.evaluate(() => window.__ram.length > 0); if (process.env.DBG) console.log(await p.evaluate(() => { const a = window.__aishot, q = a.net.pred; return [q.x.toFixed(1), q.y.toFixed(1), q.z.toFixed(1), a.input.yaw.toFixed(2), a.input.pitch.toFixed(2), document.body.className]; })); }
const res = await p.evaluate(() => ({ ram: window.__ram, corr: window.__aishot.net.stats.corrections }));
console.log(JSON.stringify({ target: tgt, locked, rammed, secs: ((Date.now() - t0) / 1000).toFixed(1), ram: res.ram, corr: res.corr }), errs);
await b.close();
