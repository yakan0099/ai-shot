// Frame pacing: play a bot match, record every frame's interval and what happened in it (new shader programs,
// quality steps, map rebuilds, GC-sized heap drops). Reports p50/p99 and every hitch (> 2.5x median) with its cause.
// usage: node test/pacing.mjs [seconds=20] [extra query, e.g. "gfx=low"]
import { chromium } from 'playwright-core';
const secs = +(process.argv[2] ?? 20), q = process.argv[3] ?? 'gfx=low';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info'] });
const p = await b.newPage({ viewport: { width: 800, height: 450 } });
const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.addInitScript(() => { const raf = window.requestAnimationFrame.bind(window); window.__cb = 0; window.requestAnimationFrame = (f) => raf((t) => { const a = performance.now(); f(t); window.__cb += performance.now() - a; }); });
await p.goto(`file:///home/user/ai-shot/dist/standalone.html?noshadow&${q}`); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 });
await p.click('#play'); await p.waitForTimeout(10400);
await p.evaluate(() => {
  const { r } = window.__aishot; const info = r.renderer.info; const log = window.__pace = []; const ev = window.__ev = [];
  for (const k of ['setMap', 'disableShadows', 'cheapWorld', 'setPixelRatio']) { const f = r[k].bind(r); r[k] = (...a) => { ev.push(k + '(' + a.join(',') + ')'); return f(...a); }; }
  let l = performance.now(), progs = info.programs.length, heap = performance.memory?.usedJSHeapSize ?? 0;
  const f = () => { const n = performance.now(); const pr = info.programs.length, h = performance.memory?.usedJSHeapSize ?? 0;
    log.push({ js: window.__cb, dt: n - l, prog: pr - progs, gc: heap - h > 2e6, ev: ev.splice(0).join(' ') }); window.__cb = 0; l = n; progs = pr; heap = h; requestAnimationFrame(f); };
  requestAnimationFrame(f);
});
await p.mouse.move(400, 225);
for (let i = 0; i < secs; i++) { await p.keyboard.down(i % 2 ? 'a' : 'd'); await p.keyboard.down('w'); if (i % 3 === 0) await p.mouse.down(); await p.waitForTimeout(500); await p.mouse.up(); await p.mouse.move(400 + (i % 2 ? 120 : -120), 225, { steps: 10 }); await p.waitForTimeout(500); await p.keyboard.up(i % 2 ? 'a' : 'd'); await p.keyboard.up('w'); }
const r = await p.evaluate(() => {
  const L = window.__pace.slice(5), a = L.map(x => x.dt).sort((x, y) => x - y), qq = k => +a[Math.floor(a.length * k)].toFixed(1), med = qq(0.5);
  const hitch = L.filter(x => x.dt > med * 2.5).map(x => `${x.dt.toFixed(0)}ms js${x.js.toFixed(0)}${x.prog ? ' +' + x.prog + 'prog' : ''}${x.gc ? ' gc' : ''}${x.ev ? ' ' + x.ev : ''}`);
  const js = L.map(x => x.js).sort((x, y) => x - y); return { jsP50: +js[js.length >> 1].toFixed(1), jsP99: +js[Math.floor(js.length * 0.99)].toFixed(1), frames: L.length, p50: med, p90: qq(0.9), p99: qq(0.99), max: +a[a.length - 1].toFixed(0), hitches: hitch.length, list: hitch.slice(0, 25), stats: document.getElementById('stats').textContent };
});
console.log(JSON.stringify(r, null, 1)); if (errs.length) console.log('errors', errs);
await b.close();
