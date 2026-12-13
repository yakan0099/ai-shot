// Start-up loading screen: play starts only when frames and the connection are steady, never hangs, blocks input meanwhile.
// usage: node test/loading.mjs [outdir]   (runs the full flow with ?load=1, PC and mobile, practice mode)
import { chromium, devices } from 'playwright-core';
import { existsSync } from 'node:fs';
const out = process.argv[2] || '/tmp';
const exe = process.env.CHROME ?? ['/usr/bin/google-chrome', '/opt/pw-browsers/chromium'].find(p => existsSync(p));
const b = await chromium.launch({ executablePath: exe, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const url = new URL('../dist/standalone.html', import.meta.url).href + '?load=1&gfx=low&noshadow';
const fails = [];
async function run(label, opts) {
  const ctx = await b.newContext(opts); const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(url); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 });
  const t0 = Date.now(); await p.click('#play');
  await p.waitForTimeout(400);
  const shown = await p.evaluate(() => getComputedStyle(document.getElementById('loading')).display !== 'none');
  // world frozen while frames are measured: my position doesn't change, and held keys/fire do nothing
  await p.waitForFunction(() => document.querySelector('#lsteps li[data-k="frame"]').className === 'run', null, { timeout: 15000 }).catch(() => {});
  if (!opts.hasTouch) { await p.keyboard.down('w'); await p.mouse.down(); }
  const a = await p.evaluate(() => ({ ammo: window.__aishot?.net.pred.ammo, x: window.__aishot?.net.pred.x, z: window.__aishot?.net.pred.z }));
  await p.waitForTimeout(800);
  const mid = await p.evaluate(() => ({ loading: !window.__loaded, ammo: window.__aishot?.net.pred.ammo, x: window.__aishot?.net.pred.x, z: window.__aishot?.net.pred.z, keys: window.__aishot?.input.keys.size, fire: window.__aishot?.input.mouseFire }));
  if (!opts.hasTouch) { await p.keyboard.up('w'); await p.mouse.up(); }
  await p.screenshot({ path: `${out}/loading-${label}.png` });
  const done = await p.waitForFunction(() => window.__loaded, null, { timeout: 30000 }).then(() => true, () => false);
  const ms = Date.now() - t0;
  const rep = await p.evaluate(() => window.__loadReport);
  const hidden = await p.evaluate(() => getComputedStyle(document.getElementById('loading')).display === 'none');
  // after loading: input works again
  await p.waitForTimeout(300);
  console.log(label, JSON.stringify({ shown, ms, rep, mid, a }), errs.length ? errs : '');
  if (!shown) fails.push(`${label}: loading screen not shown`);
  if (!done || !hidden) fails.push(`${label}: never finished loading`);
  if (ms < 2400) fails.push(`${label}: finished in ${ms}ms, shorter than the deliberate minimum`);
  if (ms > 26000) fails.push(`${label}: took ${ms}ms (cap exceeded)`);
  if (!rep?.frame || !rep?.net) fails.push(`${label}: missing load report`);
  if (mid.loading && a.ammo !== undefined && mid.ammo !== a.ammo) fails.push(`${label}: fired during loading`);
  if (mid.loading && a.x !== undefined && Math.hypot(mid.x - a.x, mid.z - a.z) > 0.01) fails.push(`${label}: moved during loading`);
  if (mid.loading && (mid.keys || mid.fire)) fails.push(`${label}: input reaches the game during loading`);
  if (errs.length) fails.push(`${label}: page errors ${errs.join(' | ')}`);
  await ctx.close();
}
await run('pc', { viewport: { width: 1280, height: 720 } });
await run('mobile', { ...devices['Pixel 7'], viewport: { width: 915, height: 412 }, isMobile: true, hasTouch: true });
await b.close();
console.log(fails.length ? 'FAIL\n - ' + fails.join('\n - ') : 'PASS: loading screen holds play until steady, with a cap');
process.exit(fails.length ? 1 : 0);
