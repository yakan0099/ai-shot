import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
for (const q of ['', '?noshadow']) {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  await p.goto('http://localhost:8080/' + q); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#play'); await p.waitForTimeout(15400) /* + drop-in at match start (10s) */;
  const r = await p.evaluate(() => { const a = window.__aishot; return { stats: document.getElementById('stats').textContent, calls: a.r.renderer.info.render.calls, tris: a.r.renderer.info.render.triangles }; });
  console.log(q || 'shadows', JSON.stringify(r)); await p.close();
}
await b.close();
