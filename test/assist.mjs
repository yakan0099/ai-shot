import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 960, height: 540 } });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#play'); await p.waitForTimeout(11900) /* + drop-in at match start (10s) */;
const errAngle = () => p.evaluate(() => { const a = window.__aishot, me = a.net.pred; let best = null;
  for (const r of a.net.remotes()) { if (!r.alive || r.team === a.net.myTeam) continue; const dx = r.x - me.x, dz = r.z - me.z; const want = Math.atan2(-dx, -dz); let d = want - a.input.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); if (!best || Math.abs(d) < Math.abs(best)) best = d; }
  return best === null ? null : best * 180 / Math.PI; });
let results = [];
for (let trial = 0; trial < 6; trial++) {
  // point 5 degrees off the nearest-in-angle enemy
  await p.evaluate(() => { const a = window.__aishot, me = a.net.pred; let best = null, bd = 1e9;
    for (const r of a.net.remotes()) { if (!r.alive || r.team === a.net.myTeam) continue; const d = Math.hypot(r.x - me.x, r.z - me.z); if (d < bd) { bd = d; best = r; } }
    if (best) { const dx = best.x - me.x, dz = best.z - me.z, dy = best.y + 1.1 - (me.y + 1.6); a.input.yaw = Math.atan2(-dx, -dz) + 5 * Math.PI / 180; a.input.pitch = Math.atan2(dy, Math.hypot(dx, dz)); } });
  const before = await errAngle();
  await p.mouse.move(480, 270); await p.mouse.down(); await p.waitForTimeout(250);
  const after = await errAngle(); await p.mouse.up(); await p.waitForTimeout(800);
  results.push([before?.toFixed(1), after?.toFixed(1)]);
}
console.log('angle error deg [before, after 250ms firing]:', JSON.stringify(results));
await b.close();
