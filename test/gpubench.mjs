// Render-cost benchmark at a fixed resolution: times renderer.render + gl.finish (CPU + GPU work per frame).
import { chromium } from 'playwright-core';
const url = process.argv[2] ?? 'http://localhost:8080/';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 960, height: 540 } });
p.on('pageerror', e => console.log('PAGEERROR', e.message));
await p.goto(url); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#play'); await p.waitForTimeout(14400) /* + drop-in at match start (10s) */;
const r = await p.evaluate(async () => {
  const a = window.__aishot, R = a.r, gl = R.renderer.getContext();
  R.setPixelRatio(1); R.resize(innerWidth, innerHeight);
  const eye = { x: 0, y: 1.6, z: 20 }, out = [], px = new Uint8Array(4);
  for (let i = 0; i < 80; i++) { const t = performance.now(); R.render(16, eye, 0.3 * Math.sin(i / 10), 0, true); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); if (i >= 20) out.push(performance.now() - t); }
  out.sort((x, y) => x - y);
  return { renderMs: out[out.length >> 1].toFixed(2), calls: R.renderer.info.render.calls };
});
console.log(process.argv[3] ?? '', JSON.stringify(r)); await b.close();
