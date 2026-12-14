// First/third person view (v2.1.0) + touch aim-assist cone.
// Checks: the drop-in landing is seen from behind the shoulder; after the short hold the camera goes to the chosen view
// (first person by default); V / 시점 button toggles; in third person the reticle sits exactly on the eye ray's impact
// (the real shot), scoping returns to the eye, the shot is still the eye ray; touch gets the wider assist cone. PC + mobile.
// usage: node test/view.mjs [outdir] [mobile]
import { chromium } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const mobile = process.argv[3] === 'mobile';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(mobile ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(new URL('../dist/standalone.html?noshadow&gfx=low', import.meta.url).href); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 });
await p.evaluate(() => { try { const s = JSON.parse(localStorage.getItem('aishot.settings') || '{}'); s.view = 'fp'; localStorage.setItem('aishot.settings', JSON.stringify(s)); } catch { /* */ } });
await p.reload(); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 });
const tag = mobile ? '-m' : '';
const fails = [];
const ok = (c, m) => { if (!c) fails.push(m); console.log(c ? '✓' : '✗', m); };
// watch the last drop-in frame: camera vs the robot's eye at the landing spot
await p.evaluate(() => {
  const w = window; w.__v = { last: null, after: [] };
  const tick = () => { const a = w.__aishot; if (a && a.net) {
      const c = a.r.camera.position;
      if (document.body.classList.contains('deploying') && a.dep.spot) { const s = a.dep.spot; w.__v.last = { d: Math.hypot(c.x - s.x, c.y - (s.y + 1.6), c.z - s.z), t: a.dep.time }; }
      else if (a.net.self?.alive && w.__v.last && w.__v.after.length < 200) { const pr = a.net.pred; w.__v.after.push({ t: performance.now(), tp: a.r.tp, d: Math.hypot(c.x - pr.x, c.y - pr.y - 1.6, c.z - pr.z) }); }
    }
    requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
});
await p.click('#setbtn'); await p.evaluate(() => document.getElementById('online').click());
await p.waitForFunction(() => document.body.classList.contains('deploying'), null, { timeout: 15000 });
await p.waitForFunction(() => window.__aishot.net.self?.alive && !document.body.classList.contains('deploying'), null, { timeout: 25000 });
await p.screenshot({ path: `${out}/view${tag}-landed.png` });
await p.waitForTimeout(1600);
const land = await p.evaluate(() => window.__v);
const eyeH = 1.6;
// the drop-in clock runs on frames; on a starved machine (a few fps) the server spawn can come before the last frames were drawn
if (land.last && land.last.t < 4.8) console.log(`- landing frame not reached (drop-in at ${land.last.t.toFixed(2)} s when the spawn came: machine too slow), not judged`);
else ok(land.last && land.last.d > 1.2 && land.last.d < 3.2, `landing seen from behind the shoulder (camera ${land.last?.d.toFixed(2)} m from the eye)`);
console.log(JSON.stringify(land.after.slice(0, 6).map(x => [x.tp, x.d.toFixed(2)])), land.after.filter(x => x.tp).length);
ok(land.after.length > 3 && land.after.slice(0, 3).some(x => x.tp), 'third person held right after touchdown');
const fin = land.after[land.after.length - 1];
ok(fin && !fin.tp && fin.d < 0.05, `then back to the chosen first-person view (camera ${fin?.d.toFixed(3)} m from the eye)`);
const asst = await p.evaluate(() => [window.__aishot.assist.acquireDeg, window.__aishot.assist.keepDeg]);
ok(mobile ? asst[0] === 14 && asst[1] === 19 : asst[0] === 7 && asst[1] === 11, `aim assist cone ${asst.join('/')}° (${mobile ? 'touch: wider' : 'PC: unchanged'})`);
// toggle to third person
const toggle = async () => { if (mobile) { const r = await p.$eval('#viewbtn', e => { const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }); await p.touchscreen.tap(r[0], r[1]); } else await p.keyboard.press('KeyV'); };
await toggle(); await p.waitForTimeout(700);
const tp = await p.evaluate(() => {
  const a = window.__aishot, pr = a.net.pred, c = a.r.camera.position, i = a.input;
  const o = [pr.x, pr.y + 1.6, pr.z], cp = Math.cos(i.pitch), d = [-Math.sin(i.yaw) * cp, Math.sin(i.pitch), -Math.cos(i.yaw) * cp];
  const t = window.__ray(o, d); const hit = a.r.project(o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t);
  const hz = document.getElementById('hz').getBoundingClientRect();
  return { tp: a.r.tp, view: JSON.parse(localStorage.getItem('aishot.settings')).view, d: Math.hypot(c.x - pr.x, c.y - pr.y - 1.6, c.z - pr.z), btn: document.getElementById('viewbtn').textContent,
    off: Math.hypot(hz.x + hz.width / 2 - hit.x, hz.y + hz.height / 2 - hit.y), self: a.r.players.has(a.net.id), wall: window.__ray([pr.x, pr.y + 1.6, pr.z], [(c.x - pr.x), (c.y - pr.y - 1.6), (c.z - pr.z)].map((v, _, arr) => v / Math.hypot(...arr))) };
});
await p.screenshot({ path: `${out}/view${tag}-third.png` });
ok(tp.tp && tp.view === 'tp' && tp.self, `toggle → third person (saved '${tp.view}', own robot drawn ${tp.self}, button '${tp.btn}')`);
ok(tp.d > 0.8 && tp.d < 2.9 && tp.wall >= tp.d - 0.01, `camera ${tp.d.toFixed(2)} m behind the eye, not inside a wall (free ${tp.wall.toFixed(2)} m)`);
ok(tp.off < 1.5, `reticle on the eye-ray impact point (off by ${tp.off.toFixed(2)} px)`);
// shoot in third person: a shot is still fired (eye ray), no errors
const shots0 = await p.evaluate(() => window.__aishot.net.pred.ammo);
if (mobile) { await p.touchscreen.tap(844 - 62, 390 - 98); } else { await p.mouse.move(640, 360); await p.mouse.down(); await p.waitForTimeout(120); await p.mouse.up(); }
await p.waitForTimeout(200);
const shots1 = await p.evaluate(() => window.__aishot.net.pred.ammo);
ok(shots1 < shots0, `fires in third person (ammo ${shots0} → ${shots1})`);
// scope: camera returns to the eye
await p.evaluate(() => { window.__aishot.input.scope = true; });
await p.waitForTimeout(500);
const sc = await p.evaluate(() => { const a = window.__aishot, pr = a.net.pred, c = a.r.camera.position; return { tp: a.r.tp, d: Math.hypot(c.x - pr.x, c.y - pr.y - 1.6, c.z - pr.z) }; });
ok(!sc.tp && sc.d < 0.1, `scoped → first person (camera ${sc.d.toFixed(3)} m from the eye)`);
await p.evaluate(() => { window.__aishot.input.scope = false; });
await p.waitForTimeout(500);
await toggle(); await p.waitForTimeout(700);
const back = await p.evaluate(() => { const a = window.__aishot, pr = a.net.pred, c = a.r.camera.position, hz = document.getElementById('hz').getBoundingClientRect();
  return { tp: a.r.tp, d: Math.hypot(c.x - pr.x, c.y - pr.y - 1.6, c.z - pr.z), self: a.r.players.has(a.net.id), center: Math.hypot(hz.x + hz.width / 2 - innerWidth / 2, hz.y + hz.height / 2 - innerHeight / 2) }; });
ok(!back.tp && back.d < 0.05 && !back.self && back.center < 1, `toggle again → first person (reticle centred, off ${back.center.toFixed(2)} px)`);
ok(errs.length === 0, `no page errors ${errs.length ? JSON.stringify(errs.slice(0, 3)) : ''}`);
await b.close();
console.log(fails.length ? `✗ ${fails.length} failed` : '✓ view ok');
process.exit(fails.length ? 1 : 0);
