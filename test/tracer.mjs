import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.text().slice(0, 200)); });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#play'); await p.waitForTimeout(11900) /* + drop-in at match start (10s) */;
await p.evaluate(() => { const a = window.__aishot; a.input.yaw += Math.PI; a.input.pitch = 0.02; a.input.mouseFire = true; });
for (let i = 0; i < 4; i++) { await p.waitForTimeout(260); await p.screenshot({ path: `/tmp/tr${i}.png` }); }
console.log({ errs: errs.slice(0, 5) }); await b.close();
