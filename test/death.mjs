import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e)));
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#play'); await p.waitForTimeout(11900) /* + drop-in at match start (10s) */;
await p.keyboard.down('w');
let got = false; const t0 = Date.now();
while (!got && Date.now() - t0 > -1 && Date.now() - t0 < 90000) {
  await p.waitForTimeout(100);
  const d = await p.evaluate(() => document.getElementById('dead').className);
  if (d.includes('go')) {
    got = true; await p.keyboard.up('w');
    for (const [ms, f] of [[150, 'a'], [500, 'b'], [700, 'c']]) { await p.waitForTimeout(ms); await p.screenshot({ path: `/tmp/death-${f}.png` }); }
    console.log('gs', await p.evaluate(() => document.querySelector('canvas').style.getPropertyValue('--gs')));
    await p.waitForTimeout(1500);
    console.log('after respawn', await p.evaluate(() => ({ cls: document.querySelector('canvas').className, dead: document.getElementById('dead').className, alive: window.__aishot.net.self?.alive })));
  }
}
console.log({ got, secs: ((Date.now() - t0) / 1000).toFixed(0), errs });
await b.close();
