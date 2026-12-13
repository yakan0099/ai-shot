import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 960, height: 540 } });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#play'); await p.waitForTimeout(11900) /* + drop-in at match start (10s) */;
let out = [];
for (let trial = 0; trial < 40 && out.length < 6; trial++) {
  await p.waitForTimeout(300);
  // try each enemy at 5deg offset; keep trials where the assist locks on
  const r = await p.evaluate(async () => { const a = window.__aishot, me = a.net.pred;
    for (const t of a.net.remotes()) { if (!t.alive || t.team === a.net.myTeam) continue;
      const dx = t.x - me.x, dz = t.z - me.z; const yaw0 = Math.atan2(-dx, -dz);
      const pitch0 = Math.atan2(t.y + 1.1 - (me.y + 1.6), Math.hypot(dx, dz));
      const res = a.assist.update(16, me, yaw0 + 0.087, pitch0, [t]);
      if (res) return { id: t.id, yaw0, pitch0 };
    } return null; });
  if (!r) continue;
  await p.evaluate((r) => { const a = window.__aishot; a.input.yaw = r.yaw0 + 0.087; a.input.pitch = r.pitch0; a.assist.reset(); }, r);
  await p.mouse.move(480, 270); await p.mouse.down(); await p.waitForTimeout(200);
  const after = await p.evaluate((r) => { const a = window.__aishot, me = a.net.pred, t = a.net.remotes().find(q => q.id === r.id); const d = Math.atan2(-(t.x - me.x), -(t.z - me.z)) - a.input.yaw; const dist = Math.hypot(t.x - me.x, t.z - me.z); const aimY = me.y + 1.6 + Math.tan(a.input.pitch) * dist; return { yawErrDeg: (Math.atan2(Math.sin(d), Math.cos(d)) * 180 / Math.PI).toFixed(2), aimHeightAboveFeet: (aimY - t.y).toFixed(2), dist: dist.toFixed(1) }; }, r);
  await p.mouse.up(); out.push(['5.0', after]);
}
console.log('locked trials [deg before, after 200ms]:', JSON.stringify(out));
await b.close();
