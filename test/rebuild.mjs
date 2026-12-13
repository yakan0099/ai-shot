// Drone -> robot assembly on a wreck: my own 2s build (HUD, camera rises, robot again) and a bot's build seen from outside.
import { chromium } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#setbtn'); await p.evaluate(() => document.getElementById('online').click());
await p.waitForFunction(() => window.__aishot && window.__aishot.net.self?.alive && !document.body.classList.contains('deploying'), null, { timeout: 30000 });
await p.waitForTimeout(600);
await p.evaluate(() => { window.__ev = []; const a = window.__aishot, o = a.net.onEvent; a.net.onEvent = (e) => { if (e.a === a.net.id && (e.type === 4 || e.type === 7)) window.__ev.push([e.type, e.c, Math.round(performance.now())]); o(e); }; a.local.hook({ t: 'buildme' }); });
await p.waitForTimeout(1100);
const mid = await p.evaluate(() => { const a = window.__aishot; return { build: a.net.pred.build, drone: a.net.pred.drone, body: document.body.className, pct: document.getElementById('buildpct').textContent }; });
await p.screenshot({ path: `${out}/rebuild-me.png` });
await p.waitForTimeout(1600);
const end = await p.evaluate(() => { const a = window.__aishot; return { build: a.net.pred.build, drone: a.net.pred.drone, body: document.body.className, ev: window.__ev, corr: a.net.stats.corrections, maxCorr: a.net.stats.maxCorrection }; });
console.log('me', JSON.stringify(mid), JSON.stringify(end));
// a bot building, seen from outside
await p.evaluate(() => window.__aishot.local.hook({ t: 'spares', n: 0 }));
let shots = 0;
for (let i = 0; i < 160 && shots < 2; i++) {
  await p.waitForTimeout(250);
  const q = await p.evaluate(() => { const a = window.__aishot; const v = a.net.remotes().find(r => r.alive && r.build > 0 && r.build < (window.__lastB ?? 999) - 40); if (v) window.__lastB = v.build; void (0); return v ? { x: v.x, y: v.y, z: v.z, build: v.build } : null; });
  if (!q) continue;
  await p.evaluate((c) => { const a = window.__aishot, r = a.r; if (!window.__o) { window.__o = r.render.bind(r); } r.render = (ms, eye, yaw, pitch, alive) => { const e = { x: c.x + 2.0, y: c.y + 1.4, z: c.z + 2.0 }; const lx = c.x - e.x, ly = c.y + 0.9 - e.y, lz = c.z - e.z; return window.__o(ms, e, Math.atan2(-lx, -lz), Math.atan2(ly, Math.hypot(lx, lz)), false); }; }, q);
  await p.waitForTimeout(150); await p.screenshot({ path: `${out}/rebuild-bot${shots}.png` }); console.log('bot build', q.build); shots++;
}
console.log({ shots, errs }); await b.close();
