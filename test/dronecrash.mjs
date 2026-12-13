// Downed drone crash: foam hit downs it, it falls, bursts on the ground with the grenade blast (visual + kill feed), no errors.
import { chromium } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const mobile = process.argv[3] === 'mobile';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(mobile ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow'); await p.evaluate(() => document.getElementById('rangebtn').click());
await p.waitForFunction(() => window.__aishot && window.__aishot.net.self?.alive && window.__aishot.net.remotes().length > 3, null, { timeout: 30000 });
await p.waitForTimeout(800);
await p.evaluate(() => { const a = window.__aishot; window.__k = []; window.__burst = []; const o = a.net.onEvent; a.net.onEvent = (e) => { if (e.type === 2) window.__k.push(e); o(e); };
  const nb = a.r.nadeBurst.bind(a.r); a.r.nadeBurst = (x, y, z) => { window.__burst.push([x, y, z]); nb(x, y, z); }; a.local.hook({ t: 'droneme' }); });
await p.waitForTimeout(700);
await p.evaluate(() => window.__aishot.local.hook({ t: 'foamme' }));
const t0 = Date.now(); let done = false;
for (let i = 0; i < 30 && !done; i++) { await p.waitForTimeout(150); done = await p.evaluate(() => window.__burst.length > 0); }
await p.waitForTimeout(120); await p.screenshot({ path: `${out}/dronecrash${mobile ? '-m' : ''}.png` });
const res = await p.evaluate(() => ({ kill: window.__k.map(e => e.c), burst: window.__burst.map(v => v.map(n => n.toFixed(1))), feed: document.getElementById('feed').innerText.split('\n')[0] }));
console.log(JSON.stringify({ secs: ((Date.now() - t0) / 1000).toFixed(1), ...res }), errs);
await b.close();
