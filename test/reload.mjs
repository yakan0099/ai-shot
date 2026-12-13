import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e)));
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#play'); await p.waitForTimeout(11900) /* + drop-in at match start (10s) */;
await p.keyboard.press('r'); // nothing to reload when full
await p.mouse.move(640, 360); await p.mouse.down(); await p.waitForTimeout(400); await p.mouse.up();
await p.keyboard.down('r'); await p.waitForTimeout(100); await p.keyboard.up('r');
await p.waitForTimeout(700);
const mid = await p.evaluate(() => ({ shown: document.getElementById('rl').style.display, txt: document.getElementById('rltxt').textContent }));
await p.screenshot({ path: '/tmp/reload.png' });
await p.waitForTimeout(1100);
const end = await p.evaluate(() => ({ shown: document.getElementById('rl').style.display, done: document.getElementById('rldone').className, ammo: window.__aishot.net.pred.ammo }));
console.log({ mid, end, errs });
await b.close();
