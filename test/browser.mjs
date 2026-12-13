import { chromium, devices } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
async function run(label, ctxOpts, mode) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(mode === 'standalone' ? 'file:///root/ai-shot/dist/standalone.html' : 'http://localhost:8080/'); await page.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 });
  await page.selectOption('#ping', '80');
  await page.click('#play');
  await page.waitForFunction(() => window.__aishot && window.__aishot.net.connected && getComputedStyle(document.getElementById('matching')).display === 'none', null, { timeout: 15000 });
  await page.waitForTimeout(1500);
  // move + shoot a bit
  if (!ctxOpts.hasTouch) { await page.keyboard.down('KeyW'); await page.mouse.move(400, 300); await page.mouse.down(); await page.waitForTimeout(800); await page.mouse.up(); await page.keyboard.up('KeyW'); }
  else { await page.touchscreen.tap(ctxOpts.viewport.width - 70, ctxOpts.viewport.height - 130); }
  await page.waitForTimeout(6000);
  const ri = await page.evaluate(() => { const i = window.__aishot.r.renderer.info; return { calls: i.render.calls, tris: i.render.triangles }; }); console.log(label, 'render', JSON.stringify(ri));
  const info = await page.evaluate(() => { const a = window.__aishot; return { stats: document.getElementById('stats').textContent, id: a.net.id, players: a.net.latestPlayers.length, corr: a.net.stats.corrections, stall: a.net.stats.stallFrames, frames: a.net.stats.frames, pos: [a.net.pred.x.toFixed(1), a.net.pred.z.toFixed(1)], touch: document.body.classList.contains('touch') }; });
  await page.screenshot({ path: `${out}/shot-${label}.png` });
  console.log(label, JSON.stringify(info), 'errors:', errors.length ? errors : 'none');
  await ctx.close();
}
await run('pc-online', { viewport: { width: 1280, height: 720 } }, 'online');
await run('pc-standalone', { viewport: { width: 1280, height: 720 } }, 'standalone');
await run('mobile-online', { ...devices['Pixel 7'], viewport: { width: 915, height: 412 }, isMobile: true, hasTouch: true }, 'online');
await browser.close();
