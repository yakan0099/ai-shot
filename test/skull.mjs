import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e)));
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow'); await p.click('#play'); await p.waitForTimeout(1500);
await p.evaluate(() => { window.__said = []; const o = speechSynthesis.speak.bind(speechSynthesis); speechSynthesis.speak = (u) => { window.__said.push(u.text + '/' + u.lang); o(u); }; });
let shot = false;
for (let i = 0; i < 200 && !shot; i++) {
  await p.waitForTimeout(100);
  const st = await p.evaluate(() => ({ sk: document.getElementById('skull').className, w: document.querySelectorAll('.skw').length }));
  if (st.sk === 'show') { await p.waitForTimeout(250); await p.screenshot({ path: '/tmp/skull.png' }); shot = true; console.log('skull', st, await p.evaluate(() => window.__said), 'voice clip s', await p.evaluate(() => window.__voiceDur)); }
  await p.evaluate(() => { const a = window.__aishot; const me = a.net.pred; let best = null, bd = 1e9;
    for (const r of a.net.remotes()) { if (!r.alive || r.team === a.net.myTeam) continue; const d = Math.hypot(r.x - me.x, r.z - me.z); if (d < bd) { bd = d; best = r; } }
    if (best) { const dx = best.x - me.x, dz = best.z - me.z, dy = best.y + 1.63 - (me.y + 1.6); a.input.yaw = Math.atan2(-dx, -dz); a.input.pitch = Math.atan2(dy, Math.hypot(dx, dz)); a.input.mouseFire = true; } });
}
const feed = await p.evaluate(() => document.getElementById('feed').innerText);
console.log({ shot, errs, feed });
await b.close();
