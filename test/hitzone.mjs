import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#play'); await p.waitForTimeout(12900) /* + drop-in at match start (10s) */;
const aim = () => p.evaluate(() => { const a = window.__aishot, me = a.net.pred;
  const t = a.net.remotes().filter(r => r.alive && r.team !== a.net.myTeam).sort((x, y) => Math.hypot(x.x - me.x, x.z - me.z) - Math.hypot(y.x - me.x, y.z - me.z))[0];
  if (!t) return null; const dx = t.x - me.x, dz = t.z - me.z; a.input.yaw = Math.atan2(-dx, -dz); a.input.pitch = Math.atan2(t.y + 1.0 - me.y - 1.6, Math.hypot(dx, dz));
  const hz = document.getElementById('hz'); return { dist: Math.hypot(dx, dz).toFixed(1), hz: hz.style.width, disp: hz.style.display }; });
console.log('aim', await aim()); await p.waitForTimeout(150); console.log('ring', await aim(), await p.evaluate(() => { const a = window.__aishot, q = a.net.pred; return { fov: a.r.camera.fov, h: innerHeight }; }));
await p.screenshot({ path: '/tmp/hz0.png' });
await p.evaluate(() => { const a = window.__aishot, me = a.net.pred; a.r.localShot({ x: me.x, y: me.y + 1.6, z: me.z }, a.input.yaw + 0.02, a.input.pitch + 0.02); }); await p.evaluate(() => { const r = window.__aishot.r; for (const t of r.tracerPool) if (t.life > 0) { t.life = t.max = 3000; t.line.userData.alpha = t.line.userData.alpha ?? 0.85; t.life = t.max * 0.9; (window.__tr ||= []).push({ s: t.line.scale.toArray(), p: t.line.position.toArray(), o: t.line.material.opacity, v: t.line.visible }); } }); await p.waitForTimeout(300); console.log('tr', await p.evaluate(() => window.__tr));  await p.mouse.up(); await p.screenshot({ path: '/tmp/hz1.png' });
// look at a nearby wall: ring should be bigger
await p.evaluate(() => { const a = window.__aishot; a.input.pitch = -0.6; });
await p.waitForTimeout(150); console.log('floor ring', await p.evaluate(() => document.getElementById('hz').style.width));
console.log('errors', errs.length ? errs : 'none'); await b.close();
