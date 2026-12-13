import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e)));
await p.goto('file:///root/ai-shot/dist/standalone.html'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.$eval('#ping', (e, v) => { e.value = v; }, '40'); await p.click('#play'); await p.waitForTimeout(12400) /* + drop-in at match start (10s) */;
await p.evaluate(() => { window.__aishot.local.setScore([29, 29]); });
let shots = 0, sawSlow = false, t0 = 0;
for (let i = 0; i < 400; i++) {
  await p.waitForTimeout(100);
  const st = await p.evaluate(() => ({ kc: document.body.classList.contains('killcam'), slow: document.getElementById('kcslow').style.opacity === '1', banner: document.getElementById('banner').style.display, winner: window.__aishot.net.winner }));
  if (st.kc && !t0) { t0 = Date.now(); await p.screenshot({ path: '/tmp/kc-1.png' }); shots++; }
  if (st.kc && st.slow && !sawSlow) { sawSlow = true; await p.waitForTimeout(500); await p.screenshot({ path: '/tmp/kc-slow.png' }); }
  if (t0 && !st.kc) { console.log('killcam lasted', ((Date.now() - t0) / 1000).toFixed(1), 's; banner after:', st.banner, 'winner', st.winner); await p.screenshot({ path: '/tmp/kc-after.png' }); break; }
}
console.log({ started: !!t0, sawSlow, errs });
await b.close();
