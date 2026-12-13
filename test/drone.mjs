// Drone + foam grenade in a real local bot match (browser): throw a grenade, fly my drone, see enemy drones, no errors.
import { chromium } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const mobile = process.argv[3] === 'mobile';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(mobile ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#setbtn'); await p.evaluate(() => document.getElementById('online').click()); await p.waitForTimeout(11900) /* + drop-in at match start (10s) */;
const tag = mobile ? '-m' : '';
// 1. grenade: G (or the touch button) throws, my predicted grenade flies and bursts
await p.evaluate(() => { const a = window.__aishot; a.input.pitch = 0.25; window.__burst = 0; const o = a.net.onNadeBurst; a.net.onNadeBurst = (...x) => { window.__burst++; o(...x); }; });
if (mobile) { const bb = await p.locator('#nadebtn').boundingBox(); await p.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2); }
else { await p.keyboard.down('KeyG'); await p.waitForTimeout(80); await p.keyboard.up('KeyG'); }
await p.waitForTimeout(450);
await p.screenshot({ path: `${out}/nade-fly${tag}.png` });
await p.waitForTimeout(800);
await p.screenshot({ path: `${out}/nade-burst${tag}.png` });
const g = await p.evaluate(() => ({ nades: window.__aishot.net.pred.nades, bursts: window.__burst, hud: document.getElementById('nadeicons').children.length }));
console.log('grenade', JSON.stringify(g));
// 2. my drone
await p.evaluate(() => { window.__aishot.local.hook({ t: 'droneme' }); window.__aishot.local.hook({ t: 'spares', n: 0 }); });
await p.waitForTimeout(600);
const corr0 = await p.evaluate(() => window.__aishot.net.stats.corrections);
if (!mobile) { await p.keyboard.down('KeyW'); await p.keyboard.down('Space'); await p.waitForTimeout(900); await p.keyboard.up('Space'); await p.waitForTimeout(600); }
await p.screenshot({ path: `${out}/drone-me${tag}.png` });
const d = await p.evaluate(() => { const a = window.__aishot; return { drone: a.net.pred.drone, y: a.net.pred.y.toFixed(2), body: document.body.className, corr: a.net.stats.corrections, maxCorr: a.net.stats.maxCorrection.toFixed(3) }; });
console.log('drone', JSON.stringify(d), 'corrections while flying', d.corr - corr0);
if (!mobile) await p.keyboard.up('KeyW');
// 3. wait for enemy/ally drones (bots are capped to 0 spares) and look at one
let seen = null;
for (let i = 0; i < 80 && !seen; i++) { await p.waitForTimeout(500); seen = await p.evaluate(() => { const a = window.__aishot; const q = a.net.remotes().find(r => r.alive && r.drone); return q ? { x: q.x, y: q.y, z: q.z, mate: q.team === a.net.myTeam } : null; }); }
if (seen) {
  await p.evaluate((c) => { const a = window.__aishot, r = a.r; const orig = r.render.bind(r); r.render = (ms, eye, yaw, pitch, alive) => { const q = a.net.remotes().find(v => v.alive && v.drone) || c; const e = { x: q.x + 1.6, y: q.y + 0.9, z: q.z + 1.6 }; const lx = q.x - e.x, ly = q.y + 0.2 - e.y, lz = q.z - e.z; return orig(ms, e, Math.atan2(-lx, -lz), Math.atan2(ly, Math.hypot(lx, lz)), false); }; }, seen);
  await p.waitForTimeout(400); await p.screenshot({ path: `${out}/drone-other${tag}.png` });
}
await p.waitForTimeout(6000);
const feed = await p.evaluate(() => document.getElementById('feed').innerText.replace(/\n/g, ' | '));
console.log({ seenDrone: !!seen, feed, errs }); await b.close();
