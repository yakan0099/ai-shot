import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e)));
await p.goto('file:///root/ai-shot/dist/standalone.html'); await p.selectOption('#ping', '0'); await p.click('#play'); await p.waitForTimeout(1500);
await p.evaluate(() => { const a = window.__aishot; window.__c = []; a.net.onCorrection = (i) => window.__c.push({ err: +i.err.toFixed(3), ack: i.ack, atAck: i.atAck, self: i.self, pend: i.pending }); });
await p.keyboard.down('w');
let gotHit = false, gotDmg = false;
for (let i = 0; i < 120 && !(gotHit && gotDmg); i++) {
  await p.waitForTimeout(150);
  const st = await p.evaluate(() => ({ arcs: document.querySelectorAll('.arc').length, nums: document.querySelectorAll('.dnum').length }));
  if (st.arcs && !gotHit) { gotHit = true; await p.screenshot({ path: '/tmp/fx-hurt.png' }); }
  if (st.nums && !gotDmg) { gotDmg = true; await p.waitForTimeout(60); console.log('probe', JSON.stringify(await p.evaluate(() => { const a = window.__aishot, me = a.net.pred; let best = null, bd = 1e9; for (const r of a.net.remotes()) { if (r.team === a.net.myTeam) continue; const d = Math.hypot(r.x - me.x, r.z - me.z); if (d < bd) { bd = d; best = r; } } const pos = a.r.playerPos(best.id); const head = a.r.project(pos.x, pos.y + 1.81, pos.z); const rc = document.querySelector('.dnum').getBoundingClientRect(); return { numBottom: Math.round(rc.bottom), headTopY: Math.round(head.y), dist: bd.toFixed(1) }; }))); await p.screenshot({ path: '/tmp/fx-dmg.png' }); }
  // aim at nearest enemy and shoot to trigger damage numbers
  await p.evaluate(() => { const a = window.__aishot; const me = a.net.pred; let best = null, bd = 1e9;
    for (const r of a.net.remotes()) { if (!r.alive || r.team === a.net.myTeam) continue; const d = Math.hypot(r.x - me.x, r.z - me.z); if (d < bd) { bd = d; best = r; } }
    if (best) { const dx = best.x - me.x, dz = best.z - me.z, dy = best.y + 1.0 - (me.y + 1.6); a.input.yaw = Math.atan2(-dx, -dz); a.input.pitch = Math.atan2(dy, Math.hypot(dx, dz)); a.input.mouseFire = true; } });
}
console.log({ gotHit, gotDmg, errs }); console.log(JSON.stringify(await p.evaluate(() => window.__c.slice(0, 2))));
await b.close();
