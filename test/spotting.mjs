// Team spotting in a bot match: enemies an ally sees but I can't are drawn as red silhouettes through walls; no errors.
import { chromium } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const mobile = process.argv[3] === 'mobile';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(mobile ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow'); await p.evaluate(() => document.getElementById('online').click());
await p.waitForFunction(() => window.__aishot && window.__aishot.net.self?.alive && !document.body.classList.contains('deploying'), null, { timeout: 40000 });
const probe = () => p.evaluate(() => { const a = window.__aishot, rem = a.net.remotes().filter(q => q.team !== a.net.myTeam);
  let xr = 0; for (const v of a.r.players.values()) if (v.xr && (v.xr.g.visible || v.xr.dx?.visible)) xr++;
  return { enemies: rem.length, seen: rem.filter(q => q.seen && q.alive).length, xr }; });
let best = null; const t0 = Date.now(); const samples = [];
while (Date.now() - t0 < 30000) { await p.waitForTimeout(500); const r = await probe(); samples.push(r.seen); if (r.xr > 0 && !best) { best = r; await p.screenshot({ path: `${out}/spotting${mobile ? '-m' : ''}.png` }); break; } }
const stats = await p.evaluate(() => document.getElementById('stats').innerText);
console.log(JSON.stringify({ found: best, seenSamples: samples.join(','), stats }), errs);
await b.close();
