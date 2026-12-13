import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 960, height: 540 } });
await p.goto('file:///root/ai-shot/dist/standalone.html?noshadow&gfx=low'); await p.waitForFunction(() => window.__gfxReady, null, { timeout: 90000 }); await p.click('#setbtn'); await p.evaluate(() => document.getElementById('rangebtn').click()); await p.waitForTimeout(2000);
await p.evaluate(() => { const a = window.__aishot; window.__lat = []; const orig = a.r.localShot.bind(a.r);
  a.r.localShot = (...x) => { if (window.__down) { window.__lat.push(performance.now() - window.__down); window.__down = 0; } return orig(...x); };
  document.getElementById('c').addEventListener('mousedown', () => { window.__down = performance.now(); }, true); });
async function run(label) {
  await p.evaluate(() => { window.__lat = []; });
  for (let i = 0; i < 20; i++) { await p.mouse.move(480, 270); await p.mouse.down(); await p.waitForTimeout(60); await p.mouse.up(); await p.waitForTimeout(250 + Math.random() * 100); }
  const l = await p.evaluate(() => window.__lat.slice().sort((a, b) => a - b));
  console.log(label, 'n', l.length, 'median ms', l[l.length >> 1]?.toFixed(1), 'max', l[l.length - 1]?.toFixed(1));
}
await run('immediate fire');
await p.evaluate(() => { window.__aishot.input.onFirePress = null; });
await run('old (wait for frame/tick)');
await b.close();
