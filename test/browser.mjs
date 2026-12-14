import { chromium, devices } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
async function run(label, ctxOpts, mode) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(mode === 'standalone' ? new URL('../dist/standalone.html', import.meta.url).href : 'http://localhost:8080/'); await page.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 });
  await page.$eval('#ping', (e, v) => { e.value = v; }, '80');
  await page.click('#play');
  await page.waitForFunction(() => window.__aishot && window.__aishot.net.connected && getComputedStyle(document.getElementById('matching')).display === 'none', null, { timeout: 15000 });
  await page.waitForTimeout(1500);
  // move + shoot a bit
  if (!ctxOpts.hasTouch) { await page.keyboard.down('KeyW'); await page.mouse.move(400, 300); await page.mouse.down(); await page.waitForTimeout(800); await page.mouse.up(); await page.keyboard.up('KeyW'); }
  else { await page.touchscreen.tap(ctxOpts.viewport.width - 70, ctxOpts.viewport.height - 130); }
  await page.waitForTimeout(6000);
  const ri = await page.evaluate(() => { const i = window.__aishot.r.renderer.info; return { calls: i.render.calls, tris: i.render.triangles }; }); console.log(label, 'render', JSON.stringify(ri));
  const info = await page.evaluate(() => { const a = window.__aishot; return { stats: document.getElementById('stats').textContent, id: a.net.id, players: a.net.latestPlayers.length, corr: a.net.stats.corrections, stall: a.net.stats.stallFrames, frames: a.net.stats.frames, pos: [a.net.pred.x.toFixed(1), a.net.pred.z.toFixed(1)], touch: document.body.classList.contains('touch') }; });
  if (ctxOpts.hasTouch) { // the movement half must reach the touch layer everywhere (no HUD panel may swallow a thumb)
    const blocked = await page.evaluate(() => { const bad = []; const W = innerWidth, H = innerHeight; const ok = new Set(['touch', 'fire', 'jump', 'reload', 'scopebtn', 'viewbtn', 'nadebtn', 'boardbtn', 'menubtn', 'orienth']);
      for (let x = 4; x < W * 0.4; x += 12) for (let y = 4; y < H; y += 12) { const el = document.elementFromPoint(x, y); if (!el) continue; const c = el.closest('[id]'); if (!c || !ok.has(c.id)) bad.push(`${x},${y}:${c?.id ?? el.tagName}`); }
      // controls must not overlap each other
      const ids = ['fire', 'jump', 'reload', 'scopebtn', 'viewbtn', 'nadebtn', 'boardbtn']; const rs = ids.map(i => document.getElementById(i).getBoundingClientRect()); const ov = [];
      for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) { const a = rs[i], b = rs[j]; if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) ov.push(ids[i] + '/' + ids[j]); }
      const off = ids.filter((i, k) => rs[k].top < 0 || rs[k].left < 0 || rs[k].bottom > H || rs[k].right > W);
      return { blocked: bad.slice(0, 8), nBlocked: bad.length, overlap: ov, offscreen: off }; });
    console.log(label, 'touch-zone', JSON.stringify(blocked));
    if (blocked.nBlocked || blocked.overlap.length || blocked.offscreen.length) errors.push('touch layout: ' + JSON.stringify(blocked));
  }
  await page.screenshot({ path: `${out}/shot-${label}.png` });
  console.log(label, JSON.stringify(info), 'errors:', errors.length ? errors : 'none');
  if (errors.length) process.exitCode = 1;
  await ctx.close();
}
await run('pc-online', { viewport: { width: 1280, height: 720 } }, 'online');
await run('pc-standalone', { viewport: { width: 1280, height: 720 } }, 'standalone');
await run('mobile-online', { ...devices['Pixel 7'], viewport: { width: 915, height: 412 }, isMobile: true, hasTouch: true }, 'online');
await run('mobile-portrait', { ...devices['Pixel 7'], isMobile: true, hasTouch: true }, 'standalone');
await run('iphone-landscape', { ...devices['iPhone 13 landscape'] }, 'standalone');
await browser.close();
