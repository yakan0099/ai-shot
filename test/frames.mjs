import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 960, height: 540 } });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.$eval('#ping', (e, v) => { e.value = v; }, '0'); await p.click('#play');
await p.waitForTimeout(14400) /* + drop-in at match start (10s) */;
await p.evaluate(() => { window.__ft = []; let l = performance.now(); const f = () => { const n = performance.now(); window.__ft.push(n - l); l = n; if (window.__ft.length < 100000) requestAnimationFrame(f); }; requestAnimationFrame(f);
  window.__lt = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt += e.duration; }).observe({ entryTypes: ['longtask'] }); });
// keep firing and moving to stress effects
await p.mouse.move(480, 270); await p.mouse.down(); await p.keyboard.down('d');
await p.waitForTimeout(10000);
const r = await p.evaluate(() => { const a = [...window.__ft].sort((x, y) => x - y); const q = (k) => a[Math.floor(a.length * k)].toFixed(1);
  return { frames: a.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), over50: a.filter(x => x > 50).length, longTaskMs: Math.round(window.__lt), heapMB: (performance.memory?.usedJSHeapSize / 1e6).toFixed(1), stats: document.getElementById('stats').textContent }; });
console.log(JSON.stringify(r));
await b.close();
