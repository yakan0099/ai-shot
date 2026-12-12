import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow'); await p.click('#play'); await p.waitForTimeout(2500);
for (let i = 0; i < 30; i++) {
  const ok = await p.evaluate(() => { const a = window.__aishot, me = a.net.pred;
    const t = a.net.remotes().filter(r => r.alive).sort((x, y) => Math.hypot(x.x - me.x, x.z - me.z) - Math.hypot(y.x - me.x, y.z - me.z))[0];
    if (!t) return false; const dx = t.x - me.x, dz = t.z - me.z; a.input.yaw = Math.atan2(-dx, -dz); a.input.pitch = Math.atan2(t.y + 1.2 - me.y - 1.6, Math.hypot(dx, dz));
    a.input.scope = true; window.__tid = t.id; return true; });
  if (ok) break; await p.waitForTimeout(200);
}
await p.waitForTimeout(400);
await p.evaluate(() => { const a = window.__aishot; a.r.hitPuff(window.__tid, true, a.net.pred); });
await p.waitForTimeout(120); await p.screenshot({ path: '/tmp/blood1.png' });
await p.evaluate(() => { const a = window.__aishot; a.r.hitPuff(window.__tid, false, a.net.pred); });
await p.waitForTimeout(400); await p.screenshot({ path: '/tmp/blood2.png' });
await b.close();
