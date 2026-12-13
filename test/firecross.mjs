// Crosshair + hit-zone circle hide while the trigger is held and come back on release (PC mouse / mobile fire button).
import { chromium } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const mobile = process.argv[3] === 'mobile';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(mobile ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow'); await p.evaluate(() => document.getElementById('rangebtn').click());
await p.waitForFunction(() => window.__aishot && window.__aishot.net.self?.alive && !document.body.classList.contains('deploying'), null, { timeout: 40000 });
await p.waitForTimeout(600);
const vis = () => p.evaluate(() => ['cross', 'hz', 'cdot'].map(id => getComputedStyle(document.getElementById(id)).visibility).join('/'));
const fire = (down) => mobile ? p.evaluate((d) => { const f = document.getElementById('fire'); f.dispatchEvent(new PointerEvent(d ? 'pointerdown' : 'pointerup', { bubbles: true, pointerId: 7, pointerType: 'touch' })); }, down) : (down ? p.mouse.down() : p.mouse.up());
if (!mobile) await p.mouse.move(640, 360);
const before = await vis();
await fire(true); await p.waitForTimeout(250); const held = await vis(); const shots = await p.evaluate(() => window.__aishot.net.pred.ammo);
await p.screenshot({ path: `${out}/firecross${mobile ? '-m' : ''}.png` });
await fire(false); await p.waitForTimeout(150); const after = await vis();
console.log(JSON.stringify({ before, held, after, ammoWhileHeld: shots }), errs);
await b.close();
