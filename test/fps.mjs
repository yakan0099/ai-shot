// Frame-rate benchmark: uncapped frame rate (no vsync), measures frame interval and JS time per frame.
// usage: node test/fps.mjs [url] [label]   (server must be running for online mode)
import { chromium } from 'playwright-core';
const url = process.argv[2] ?? 'http://localhost:8080/';
const mobile = process.argv.includes('--mobile');
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
const ctx = await b.newContext(mobile ? { viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 720 } });
const p = await ctx.newPage();
await p.addInitScript(() => {
  // time every rAF callback (the game's frame()), excluding our own probe
  const raf = window.requestAnimationFrame.bind(window); window.__js = [];
  window.requestAnimationFrame = (cb) => raf((t) => { const s = performance.now(); cb(t); if (window.__measure) window.__js.push(performance.now() - s); });
});
p.on('pageerror', e => console.log('PAGEERROR', e.message));
await p.goto(url); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); if (await p.$('#ping')) await p.$eval('#ping', (e, v) => { e.value = v; }, '0').catch(() => {});
await p.click('#play');
await p.waitForTimeout(15400) /* + drop-in at match start (10s) */;
await p.evaluate(() => { window.__ft = []; let l = performance.now(); const f = () => { const n = performance.now(); window.__ft.push(n - l); l = n; requestAnimationFrame(f); }; requestAnimationFrame(f); window.__measure = true; });
if (!mobile) { await p.mouse.move(640, 360); await p.mouse.down(); await p.keyboard.down('d'); }
await p.waitForTimeout(8000);
const r = await p.evaluate(() => {
  window.__measure = false;
  const a = [...window.__ft].sort((x, y) => x - y), j = [...window.__js].sort((x, y) => x - y); const q = (arr, k) => arr[Math.floor(arr.length * k)].toFixed(2);
  const ri = window.__aishot.r.renderer.info.render;
  return { fps: (1000 * a.length / a.reduce((s, x) => s + x, 0)).toFixed(0), frameP50: q(a, 0.5), frameP95: q(a, 0.95), jsP50: q(j, 0.5), jsP95: q(j, 0.95), calls: ri.calls, tris: ri.triangles, stats: document.getElementById('stats').textContent };
});
console.log(process.argv[3] ?? '', JSON.stringify(r));
await b.close();
