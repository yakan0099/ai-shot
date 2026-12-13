// Grenade aim preview: hold Q shows the arc + blast area, release throws, and it bursts exactly where the preview said.
import { chromium } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const mobile = process.argv[3] === 'mobile';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(mobile ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#setbtn'); await p.evaluate(() => document.getElementById('online').click());
await p.waitForFunction(() => window.__aishot && window.__aishot.net.self?.alive && !document.body.classList.contains('deploying'), null, { timeout: 30000 });
await p.waitForTimeout(800);
await p.evaluate(() => { const a = window.__aishot; a.input.pitch = 0.2; { const q = a.net.pred; let best = 0, by = 0; for (let k = 0; k < 32; k++) { const y = k * Math.PI / 16, d = window.__ray([q.x, q.y + 1.6, q.z], [-Math.sin(y), 0, -Math.cos(y)]); if (d > best) { best = d; by = y; } } a.input.yaw = by; } window.__bursts = []; const o = a.net.onNadeBurst; a.net.onNadeBurst = (x, y, z, mine) => { if (mine) window.__bursts.push({ x, y, z }); o(x, y, z, mine); }; });
const tag = mobile ? '-m' : '';
const bb = mobile ? await p.locator('#nadebtn').boundingBox() : null;
if (mobile) { await p.touchscreen.tap; await p.evaluate(({ x, y }) => { const el = document.getElementById('nadebtn'); el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, pointerType: 'touch' })); }, { x: bb.x + 20, y: bb.y + 20 }); }
else await p.keyboard.down('KeyQ');
await p.waitForTimeout(700);
const pre = await p.evaluate(() => ({ end: window.__nadeAimEnd, aim: document.body.classList.contains('nadeaim'), nades: window.__aishot.net.pred.nades }));
await p.screenshot({ path: `${out}/nadeaim${tag}.png` });
if (mobile) await p.evaluate(() => document.getElementById('nadebtn').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' })));
else await p.keyboard.up('KeyQ');
await p.waitForTimeout(2200);
const post = await p.evaluate(() => ({ bursts: window.__bursts, nades: window.__aishot.net.pred.nades, aim: document.body.classList.contains('nadeaim') }));
const e = pre.end, bu = post.bursts[0];
const miss = e && bu ? Math.hypot(e.x - bu.x, e.y - bu.y, e.z - bu.z) : -1;
console.log(JSON.stringify({ previewShown: pre.aim, before: pre.nades, after: post.nades, bursts: post.bursts.length, previewVsBurst_m: miss.toFixed(3), aimOff: !post.aim }), errs);
await b.close();
