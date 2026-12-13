// Story intro (v2.0): flips one panel at a time (click / swipe / keys), loads images lazily (current + next only),
// skip works, the last page's 전쟁 시작 starts the game, the intro leaves nothing behind. PC + mobile landscape + portrait.
// usage: node test/intro.mjs [outDir]   (needs dist/server.mjs on :8080 for the online run)
import { chromium, devices } from 'playwright-core';
const out = process.argv[2] || '/tmp';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
let fail = 0;
const check = (label, ok, msg) => { if (!ok) { fail++; console.log(`✗ ${label}: ${msg}`); } };
async function run(label, ctxOpts, mode) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  const errors = [], imgs = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', r => { const m = r.url().match(/intro\/p(\d)\.webp/); if (m) imgs.push(+m[1]); });
  const base = mode === 'standalone' ? new URL('../dist/standalone.html', import.meta.url).href : 'http://localhost:8080/';
  const t0 = Date.now();
  await page.goto(base + '?intro=1');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('intro')).display === 'block', null, { timeout: 15000 });
  const shown = Date.now() - t0;
  await page.waitForTimeout(700);
  check(label, imgs.length <= 2 && imgs.includes(1), `first screen loaded panels ${imgs}`);
  const loaded1 = await page.$eval('#intro .ipg.on img', i => i.complete && i.naturalWidth > 0);
  check(label, loaded1, 'panel 1 image did not load');
  await page.screenshot({ path: `${out}/intro-${label}-1.png` });
  const W = ctxOpts.viewport.width, H = ctxOpts.viewport.height;
  const tap = async (x, y) => { if (ctxOpts.hasTouch) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y); await page.waitForTimeout(120); };
  const cur = () => page.$eval('#intro .ipg.on', e => +e.dataset.i);
  await tap(W * 0.8, H * 0.45); check(label, await cur() === 1, 'tap right did not go to page 2');
  await tap(W * 0.1, H * 0.45); check(label, await cur() === 0, 'tap left did not go back');
  // swipe left (pointer drag) = next
  await page.mouse.move(W * 0.7, H * 0.4); await page.mouse.down(); await page.mouse.move(W * 0.4, H * 0.42, { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(120);
  check(label, await cur() === 1, 'swipe did not go to page 2');
  if (!ctxOpts.hasTouch) { await page.keyboard.press('ArrowRight'); check(label, await cur() === 2, 'ArrowRight'); await page.keyboard.press('ArrowLeft'); check(label, await cur() === 1, 'ArrowLeft'); }
  for (let i = 0; i < 12; i++) await tap(W * 0.8, H * 0.35);
  check(label, await cur() === 8, `did not stop at the last page (${await cur()})`);
  check(label, imgs.length === new Set(imgs).size && imgs.length === 9, `each panel downloaded once (${imgs})`);
  await page.waitForTimeout(900);
  const go = await page.$eval('#intro .igo', b => { const r = b.getBoundingClientRect(); return { vis: r.width > 0 && r.bottom <= innerHeight && r.top >= 0, x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  check(label, go.vis, 'battle-start button off screen');
  const lastOk = await page.$eval('#intro .ipg.on img', i => i.complete && i.naturalWidth > 0);
  check(label, lastOk, 'last panel image did not load');
  await page.screenshot({ path: `${out}/intro-${label}-9.png` });
  await tap(go.x, go.y);
  await page.waitForFunction(() => window.__aishot && window.__aishot.net.connected && getComputedStyle(document.getElementById('matching')).display === 'none', null, { timeout: 20000 });
  await page.waitForTimeout(600);
  const after = await page.evaluate(() => ({ intro: getComputedStyle(document.getElementById('intro')).display, kids: document.getElementById('intro').childElementCount, seen: localStorage.getItem('aishot.introSeen'), menu: getComputedStyle(document.getElementById('menu')).display }));
  check(label, after.intro === 'none' && after.kids === 0 && after.seen === '1' && after.menu === 'none', 'intro not cleaned up / game not started ' + JSON.stringify(after));
  // skip on a fresh load
  await page.goto(base + '?intro=1'); await page.waitForFunction(() => getComputedStyle(document.getElementById('intro')).display === 'block');
  await page.click('#intro .iskip'); await page.waitForTimeout(450);
  const sk = await page.evaluate(() => ({ intro: getComputedStyle(document.getElementById('intro')).display, menu: getComputedStyle(document.getElementById('menu')).display }));
  check(label, sk.intro === 'none' && sk.menu !== 'none', 'skip ' + JSON.stringify(sk));
  // replay from the menu
  await page.click('#storybtn'); await page.waitForTimeout(200);
  check(label, await page.$eval('#intro', e => getComputedStyle(e).display === 'block'), 'story button did not replay');
  console.log(label, `intro shown ${shown}ms after navigation, panels requested in order ${imgs.join(',')}`, 'errors:', errors.length ? errors : 'none');
  if (errors.length) fail++;
  await ctx.close();
}
await run('pc', { viewport: { width: 1280, height: 720 } }, 'online');
await run('mobile-land', { ...devices['Pixel 7'], viewport: { width: 915, height: 412 }, isMobile: true, hasTouch: true }, 'standalone');
await run('mobile-portrait', { ...devices['Pixel 7'], isMobile: true, hasTouch: true }, 'standalone');
await browser.close();
if (fail) { console.log(`✗ intro: ${fail} problem(s)`); process.exit(1); }
console.log('✓ intro ok');
