// Wrecks + spare robots in a real local bot match: wrecks appear, get recovered, HUD shows spares; friend-or-foe badge on set robots.
import { chromium } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#setbtn'); await p.evaluate(() => document.getElementById('online').click()); await p.waitForTimeout(11900) /* + drop-in at match start (10s) */;
await p.evaluate(() => { window.__pk = 0; const a = window.__aishot; const o = a.net.onEvent; a.net.onEvent = (e) => { if (e.type === 4) window.__pk++; o(e); };
  const r = a.r; const orig = r.render.bind(r); r.render = (ms, eye, yaw, pitch, alive) => { const c = window.__cam; if (!c) return orig(ms, eye, yaw, pitch, alive); const e = { x: c.x + 2.2, y: c.y + 1.6, z: c.z + 2.2 }; const lx = c.x - e.x, ly = c.y + 0.6 - e.y, lz = c.z - e.z; return orig(ms, e, Math.atan2(-lx, -lz), Math.atan2(ly, Math.hypot(lx, lz)), false); }; });
let shotScrap = false, shotBadge = false;
for (let i = 0; i < 120 && !(shotScrap && shotBadge); i++) {
  await p.waitForTimeout(500);
  const st = await p.evaluate(() => { const a = window.__aishot; const fr = a.net.remotes().find(q => q.alive && (q.foam & 16)); return { scraps: a.net.scraps.length, s0: a.net.scraps[0], fr: fr ? { x: fr.x, y: fr.y, z: fr.z, mate: fr.team === a.net.myTeam } : null }; });
  if (!shotScrap && st.scraps && i > 16) { await p.evaluate((c) => { window.__cam = c; }, st.s0); await p.waitForTimeout(300); await p.screenshot({ path: `${out}/scrap.png` }); shotScrap = true; await p.evaluate(() => { window.__cam = null; }); }
  else if (!shotBadge && st.fr) { await p.evaluate((c) => { window.__cam = c; }, st.fr); await p.waitForTimeout(150); await p.screenshot({ path: `${out}/badge-${st.fr.mate ? 'mate' : 'enemy'}.png` }); shotBadge = true; await p.evaluate(() => { window.__cam = null; }); }
}
await p.waitForTimeout(8000);
const info = await p.evaluate(() => ({ pickups: window.__pk, scraps: window.__aishot.net.scraps.length, lives: document.getElementById('lives').innerText, score: document.getElementById('score').innerText.replace(/\n/g, ' '), feed: document.getElementById('feed').innerText.replace(/\n/g, ' | ') }));
console.log(JSON.stringify(info));
await p.screenshot({ path: `${out}/scrap-hud.png` });
console.log({ shotScrap, shotBadge, errs }); await b.close();
